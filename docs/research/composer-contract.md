# 输入框侧官方契约（composer / 粘贴 / 引用 chip / 插入）

> 调研对象：已安装 DSH 客户端包，只读核对。
> 安装根：`/Users/hanxu/.nvm/versions/node/v26.5.0/lib/node_modules/@deepseek-ai/dsh`
> 包目录：`…/@deepseek-ai/dsh/node_modules/@deepseek-ai`（下文简写 **$G**）
> **版本：`@deepseek-ai/dsh 0.2.2-rc.1`**（`/Users/hanxu/.nvm/versions/node/v26.5.0/lib/node_modules/@deepseek-ai/dsh/package.json`；注意任务里写的 `$G/../dsh/package.json` 解析到 `node_modules/dsh`，不存在，正确路径是 `@deepseek-ai/dsh/package.json`）
> 相关包版本：`dsh-client-ui-conversation` / `dsh-client-ui-input-trigger` / `dsh-client-ui-skill` / `dsh-client-ui-reference` / `dsh-api-session-controller` / `dsh-client-ui-renderer` / `dsh-client-modules` 全部 = **0.2.2-rc.1**。
> 标 `【未确认】` 的条目表示“无法从已安装源码静态确认”，末尾汇总。

---

## 0. 一句话结论

| 能力 | 官方扩展点 | 可行性 |
| --- | --- | --- |
| 拦截输入框粘贴 | Lexical 根元素（`[data-composer-input]`）上的 bubble 阶段 `paste` 监听 → `PASTE_COMMAND`；handler **不检查** `defaultPrevented` | 可行，但必须 `document` capture 阶段 `stopImmediatePropagation`（只 `preventDefault` 无效） |
| 插入“行数 chip” | `ctx.conversation.input.for(sessionScopeCtx).insertReference(ref, span)`；span 由 slot 标准 props 的 `inputActions.captureInsertion()` 得到 | 可行，`insertReference` 返回 boolean，失败需重取 span |
| 让 chip 可点/可序列化 | `ctx.inputTriggers.registerSource({ trigger:'@', name, candidates, onPick, codec, openReference })` | 可行；`codec` 只需 `serialize`，`openReference` 按 `source === name` 路由 |
| 拿到 inputActions | `conversation.composer.dock`（kind=list / scope=session）自动注入标准 props | 可行；`register` 必须在已声明后，故用 `ctx.slots.inject` |

---

## 1. `InputActions`（会话作用域 props，不是服务）

文件：`$G/dsh-client-ui-conversation/lib/types/client/contract/input.d.ts:233-263`

```ts
/**
 * The public input action face provided to every session-scope slot
 * component: stable-identity callbacks, mirroring the
 * useStore+actions convention. Command-style handles (arbitrate/space/
 * paste/…) stay InputBar-private and never ride this face.
 */
export interface InputActions {
    insertQuote(text: string): boolean;
    /** @returns a revision-guarded copy of the current editor selection. */
    captureInsertion(): TokenSpan;                 // ← 行 243（注释 242）
    insertText(text: string, span: TokenSpan): boolean;
    setDraft(text: string): void;
    persistDraft(): void;
    addAttachments(ids: readonly DraftAttachmentId[]): boolean;
    removeAttachment(id: DraftAttachmentId): void;
    pruneAttachments(ids: readonly DraftAttachmentId[]): void;
    submit(): void;
}
```

要点（逐条）：
1. **没有 `insertReference`**（设计稿这一点是对的）：类注释明确写 “Command-style handles (arbitrate/space/**paste**/…) stay InputBar-private and never ride this face”(input.d.ts:235-238)。
2. `captureInsertion(): TokenSpan` = `{...caretSpan(), draftRev: this.rev}`（client.js:15370-15373）。`caretSpan()` = 当前 Lexical 选区映射到 **detect 坐标**；无选区时退化为**文档末尾的折叠 span**（client.js:15092-15099）。
3. `insertText(text, span): boolean` 实现（client.js:15374-15378）：
   ```js
   insertText: (text, span) => {
       if (frozen(this.snapshot.phase) || this.disposed) return false;
       if (span.draftRev !== this.rev) return false;
       return this.draftEditor.insertAsyncText(span, text);
   }
   ```
   即：**阶段冻结或 revision 不匹配 → false**；否则按 detect span 替换（draftEditor.insertAsyncText 15119-15126 → $replaceDetectSpanWithText 14863-14869，span 映射失败返回 false）。
4. `setDraft(text: string)` 类型上只收 string，但运行时被路由到 `SessionInputShell.setDraft`，而后者接受 `DraftInput = string | DraftSnapshot`（draft-editor.d.ts:49；client.js:15452-15463 → resolveDraftInput 4438-4449）。**改“整段重写草稿并保留 chip”必须传结构化 DraftSnapshot（需要类型断言）**。
5. 冻结期定义：`frozen(phase) = phase === 'adjudicating' | 'submitting' | 'sending'`（client.js:15328-15330）。

---

## 2. 服务类型与解析路径

### 2.1 `ctx.conversation` / `ctx.uiConversation`

`$G/dsh-client-ui-conversation/lib/types/client/index.d.ts:50-57`

```ts
declare module '@deepseek-ai/cordis' {
    interface Context {
        /** Scope-addressed Conversation actions and per-Session input registry. */
        conversation: import('./service.ts').IConversation;
        /** Target-neutral Conversation registries and per-Session assembly. */
        uiConversation: import('./conversation/assembly.ts').UiConversation;
    }
}
```

- `IConversation`（service.d.ts:26-57）关键成员：
  ```ts
  readonly input: SessionInputResolver;   // 行 28
  readonly blocks: ComposerBlocks;        // 行 33
  send(text: string): Promise<void>;
  updateQueue(itemId: MessageId, action: QueueAction): Promise<void>;
  cancel(): Promise<void>;
  loadOlder(): Promise<void>;
  ```
- 实现类 `:66 class ConversationController extends Service implements IConversation`，服务名在 client.js:4718 `super(ctx, "conversation")`。
- `UiConversation`（conversation/assembly.d.ts:39-111）是**根服务**：`events/views/groups/userText/interactions` 注册表 + `binding(source)`。与输入框 chip 无关（`userText` 属聊天记录侧）。

### 2.2 `ctx.sessions`（`ISessions`）

`$G/dsh-api-session-controller/lib/types/client/index.d.ts:29` → `sessions: ISessions`。
`…/lib/types/client/contract/sessions.d.ts:43-160`，关键签名：

```ts
/** Borrow an already-retained Agent-scoped Context without extending its lifetime. */
scope(id: SessionId): AgentContext | undefined;      // 行 136-140
scopeOf(ctx: Context): SessionId | undefined;        // 行 147
sessionOf(ctx: Context): SessionFace | undefined;    // 行 153
binding(id: SessionId): SessionBinding | undefined;  // 行 159
```

实现 `…/sessions/service.js:365-367`：`scope(id){ return this.scopes.get(id)?.ctx; }`。
`AgentContext = Omit<Context,'remote'> & {…}`（`…/client/scope.d.ts:6`）。
**`scope()` 可以返回 undefined**（未 retained 的会话代）。

### 2.3 `conversation.input.for(actx)` → `SessionInput`

`contract/input.d.ts:171-217`

```ts
/** Per-session input facade owned by the conversation wiring layer. */
export interface SessionInput extends InputTarget {   // InputTarget 见 164-169
    insertQuote(text: string): boolean;
    setDraft(text: string): void;
    addAttachments(ids: readonly DraftAttachmentId[]): boolean;
    removeAttachment(id: DraftAttachmentId): boolean;
    pruneAttachments(ids: readonly DraftAttachmentId[]): void;
    submit(mode?: InputSubmitMode, source?: 'click' | 'enter'): void;
    notify(level: 'info' | 'error', text: string): void;
    focus(): void;
    readonly state: SnapshotStore<InputState>;
}
export interface InputTarget {
    beginCommand(claim: CommandClaim, span: TokenSpan): boolean;
    /** Replace the trigger span with one reference chip (span-CAS'd). */
    insertReference(ref: ReferenceInsert, span: TokenSpan): boolean;   // 行 168
}
export interface SessionInputResolver {
    for(actx: Context): SessionInput;   // 行 208
    requestDraftInitialization(binding: SessionBinding, options: DraftInitializationOptions): DraftInitializationResult;
}
```

实现 `$G/dsh-client-ui-conversation/lib/client.js:16127-16133`：

```js
for(actx) {
    const sessions = this.sessions();
    const session = sessions.sessionOf(actx);
    const binding = session === void 0 ? void 0 : sessions.binding(session.sessionId);
    if (binding === void 0 || binding.session !== session)
        throw new Error("conversation.input.for requires a retained Session scope");
    return this.shellFor(binding);
}
```

**坑**：`for()` 在非 retained 会话作用域下**抛错**（不是返回 undefined）。因此
`conversation.input.for(ctx.sessions.scope(id))` 必须先判空并整体 try/catch；官方同类写法见
`$G/dsh-client-ui-commands/lib/client.js:1468`：`binding.ctx.get("conversation")?.input.for(binding.ctx).focus()`，
`$G/dsh-experimental-client-ui-forge/lib/client.js:11471`：`ctx.sessions.scope(sessionId)?.get("conversation")`。
官方自身的严格取法（含错误文案）见 client.js:22533-22538 `scopedConversation()`。

### 2.4 `insertReference` 的守卫与返回

`client.js:15735-15741`：

```js
insertReference(ref, span) {
    const phase = this.core.state.phase;
    if (phase !== "plain" && phase !== "claimed") return false;   // 命令/发送中拒绝
    if (span.draftRev !== this.rev) return false;                // revision CAS
    const tail = this.projection.detectText.slice(span.end, span.end + 1);
    return this.draftEditor.insertReference(span, ref, tail);
}
```

`client.js:15134-15140`（真正写节点，**会补一个尾随空格**）：

```js
insertReference(span, ref, tail) {
    let applied = false;
    this.applyEdit(() => {
        applied = $replaceDetectSpanWithNodes(span,
            tail === " " ? [$createReferenceChipNode(ref)] : [$createReferenceChipNode(ref), Go(" ")]);
    });
    return applied;
}
```

- span 映射失败 → `$replaceDetectSpanWithNodes` 返回 **false**（`selectSpan` 在 14845 判越界返回 null；14877-14882），不抛错。
- 返回 **boolean**；false 有三种来源：phase 非 plain/claimed、draftRev 过期、span 越界/映射失败。

---

## 3. 引用相关结构（ReferenceInsert / TokenSpan / Occurrence / 持久化）

文件：`…/contract/draft-editor.d.ts`

```ts
export interface TokenSpan { readonly start: number; readonly end: number; readonly draftRev: number; }  // 6-10
export interface ReferenceInsert {                                                                       // 12-18
    readonly source: string;
    readonly ref: string;
    readonly label: string;
    readonly appearance?: 'session' | 'file' | 'folder';
    readonly clipboardText: string;
}
export type DraftReference = Omit<Occurrence, 'occurrenceId'>;                                     // 20
export interface DraftSnapshot {                                                                   // 42-47
    readonly text: string;
    readonly references: readonly DraftReference[];
    readonly command?: DraftCommand;
    readonly quotes?: readonly DraftQuote[];
}
export interface Occurrence {                                                                      // 113-132
    readonly occurrenceId: number;
    readonly source: string;
    readonly ref: string;
    readonly offset: number;          // clipboard-text 坐标
    readonly length: number;
    readonly label: string;           // 插入时缓存
    readonly appearance?: ReferenceInsert['appearance'];  // 插入时缓存
    readonly clipboardText: string;
    readonly invalid?: boolean;       // owner 解析失败标记
}
```

`InputState.occurrences`（input.d.ts:294-295）就是 `readonly Occurrence[]`，`InputState.draft` 是 “Clipboard-text projection of the editor document (chips expanded to their clipboard form)”（input.d.ts:274-275）。**重建 DraftSnapshot 时可从 `useInput()` 直接拿 `draft + occurrences`。**

持久化 schema（`client.js:4390-4432`，zod）：
```js
const referenceSchema = zod.z.object({
  source: zod.z.string(), ref: zod.z.string(),
  offset: zod.z.number().int().nonnegative(),
  length: zod.z.number().int().positive(),     // 必须 > 0
  label: zod.z.string(),
  appearance: zod.z.enum(["session","file","folder"]).optional(),
  clipboardText: zod.z.string(),
  invalid: zod.z.boolean().optional()
});
// refine(4415-4431): 每个 reference 必须
//   length === clipboardText.length
//   draft.text.slice(offset, offset+length) === clipboardText
//   有序、互不重叠、位于 leading command token 之后
```
持久化读取 `parseStoredDraft`（4455-4469）失败 → 返回 undefined → 上层 `parseStoredDraft(stored.draft) ?? empty`（**4550**）→ **整份草稿变空**。
恢复路径 `restoreDraft`（15262-15311）按持久化字段重建 chip 节点（含 label/appearance/clipboardText/invalid），**不做 roster 校验、不重新计算 invalid**。

	extbf{结论}：`ref = 原文`、`clipboardText = 原文`、`label = "N 行"` 的方案，持久化/恢复天然自洽（schema 要求 clipboardText 与草稿文本切片完全一致，chip 的 clipboard 投影本来就来自 `clipboardText`）。

---

## 4. `inputTriggers` 服务：registerSource / codec / openReference

### 4.1 服务面

`$G/dsh-client-ui-input-trigger/lib/types/client/contract.d.ts:10-24`

```ts
export interface InputTriggerServiceContract {
    /** Register one trigger source; duplicate trigger/name pairs throw. */
    registerSource(src: InputTriggerSource): () => void;     // 行 17
    /** @param actx - session-scoped Client context. */
    sessionOf(actx: ClientContext): InputTriggerController;  // 行 23
}
```
`Context.inputTriggers` 声明：`…/lib/types/client/index.d.ts:15`。实测取法：`ctx.get("inputTriggers")`（ui-skill client.js:553）或 `ctx.inputTriggers`（inject 声明后）。

### 4.2 `InputTriggerSource` 全字段

`…/lib/types/types.d.ts:139-216`（节选原文）

```ts
export interface InputTriggerSource {
    readonly trigger: TriggerChar;                 // '/' | '@'  （行 140；TriggerChar=25）
    readonly name: string;                         // 同 trigger 下唯一，重名抛错（141-142）
    readonly order?: number;                       // 菜单组顺序，lower = higher（143-144）
    readonly showGroupTitle?: boolean;             // 默认 true（145-146）
    candidates(session: ClientSessionContext, req: CandidateRequest): Promise<readonly InputTriggerCandidate[]>;
    header?(session: ClientSessionContext, req: HeaderRequest): readonly InputTriggerCrumb[] | undefined;
    onPick(pick: InputTriggerPick): PickOutcome;   // 行 161
    matchSpace?(session, token): PickOutcome;
    matchEnter?(session, line, signal, envelope): Promise<PickOutcome>;
    matchClaim?(session, token, signal): Promise<CommandClaim | undefined>;
    warm?(session: ClientSessionContext): void;
    lexicon?(session: ClientSessionContext): readonly string[] | undefined;
    subscribeLexicon?(session, listener): () => void;
    openReference?(session: ClientSessionContext,
                   reference: Pick<ReferenceInsert, 'ref' | 'appearance'>): boolean;   // 行 207-213
    readonly codec?: ReferenceCodec;               // 行 214-215
}
export interface ReferenceCodec {                  // 122-127
    /** Clipboard / persistence projection of one reference (e.g. `/name`). */
    clipboardText(ref: string): string;
    /** Model serialization of one reference; failure blocks the send — never a silent downgrade. */
    serialize(ref: string, signal: AbortSignal): Promise<string>;
}
export interface ClientSessionContext { readonly sessionId: SessionId; }   // 21-23
```

`codec` 是**可选**的，注释写明 “required for sources producing insert outcomes”（215）。`PickOutcome`（conversation input.d.ts:53-60）：
`{claim} | {insert: ReferenceInsert} | {text, continue?} | 'handled' | undefined`。

### 4.3 registerSource 实现（重复注册抛错）

`$G/dsh-client-ui-input-trigger/lib/client.js:1556-1571`

```js
registerSource(src) {
    const { live } = this;
    if (live.sources.some((s) => s.trigger === src.trigger && s.name === src.name))
        throw new Error(`slash source "${src.trigger}${src.name}" is already registered`);
    live.sources.push(src);
    … // 通知已存在的 session controller（late registration warm）
    return () => { …; live.sources.splice(at, 1); … };   // disposer
}
```
roster 排序（1593-1596）：`sources: (trigger) => live.sources.filter(s => s.trigger === trigger).sort((a,b)=>(a.order??0)-(b.order??0))`。
服务名 `super(ctx, "inputTriggers")`（client.js:1544）。

### 4.4 `codec.serialize` 的调用时机与抛错后果

调用链：提交时 `sinkSerialized`（conversation client.js:15907-15928）→ `serializeDraftPrompt`（5231-5265）逐个 occurrence：

```js
return Promise.all(draft.references.map(async (reference) => ({
    offset: reference.offset, length: reference.length,
    token: { kind: "text", text: await serializeReference(reference.source, reference.ref) }
}))).then(build);
```

`serializeReference`（input-trigger client.js:1249-1253，**设计稿 :1249-1252 完全对得上**）：

```js
serializeReference(source, ref, signal) {
    const owner = this.deps.roster.all().find((s) => s.name === source);
    if (owner?.codec === void 0)
        return Promise.reject(new Error(`slash: no serializer for reference source "${source}"`));
    return owner.codec.serialize(ref, signal);
}
```

- **路由键是 `owner.name === chip.source`**（不是 trigger）。
- `serialize` 抛错/reject → `sinkSerialized` 的 `prompt.then(send, error => this.failSink(attempt, error))`（15925-15927）→
  `onSinkSettled` 置 `phase='plain'`、**不产生 commit-draft**（**草稿保留**）、并把 `message` 作为 error notice（machine 5451-5466）。即“缺失 codec 会阻塞发送”成立，但不会静默降级成 clipboardText。
- `serialize` 是**逐 occurrence 调用**，且替换的是 `draft.text` 中该 occurrence 的 `[offset, offset+length)` 片段（5232-5254）；**序列化文本长度不必等于 clipboardText 长度**。首尾空白会被 trim（5251-5253）。
- **`codec.clipboardText` 在 0.2.2-rc.1 里没有任何调用点**（全仓 `grep -rn 'codec.clipboardText' --include='*.js'` 仅命中 ui-reference 自己的声明）。真正的剪贴板/持久化投影来自 `ReferenceInsert.clipboardText`（chip 节点 `getTextContent()`，见 §6）。

### 4.5 `openReference` 的调用点与签名

实现（input-trigger client.js:1260-1268）：

```js
openReference(source, reference) {
    if (this.disposed) return false;
    const session = this.project();       // ← ClientSessionContext = { sessionId }
    for (const owner of this.deps.roster.all())
        if ((source === void 0
                ? reference.ref.startsWith(owner.trigger) && owner.lexicon?.(session)?.includes(reference.ref.slice(1))
                : owner.name === source)
            && owner.openReference?.(session, reference)) {
            this.dismiss();
            return true;
        }
    return false;
}
```

- **session 参数 = 控制器自己的 `ClientSessionContext` 投影（只有 `sessionId`）**，不是 Cordis ctx、不是 Session 对象（types.d.ts:6-9, 21-23）。拿不到别的就走自己 root ctx 里的服务。
- chip 路径按 **`owner.name === chip.source`** 匹配（所以 `source:'paste'` 必须注册 `name:'paste'` 的 source）。
- `reference` 只有 `{ref, appearance?}`；**appearance 来自 chip 节点的插入时缓存**（conversation client.js:14371 `node.getAppearance()`）。
- 成功 → `this.dismiss()`（关菜单）并返回 true；false = 不接管，交给编辑器默认手势。

chip 首击的触发条件（conversation client.js:14363-14379）：

```js
function registerReferenceActivation(editor, open) {
    return editor.registerCommand(Ke$2 /* CLICK_COMMAND */, (event) => {
        if (event.target === null || event.button !== 0 || event.detail > 1) return false;
        const selection = Kr();
        if (ur(selection) && !selection.isCollapsed()) return false;
        const node = Zs(event.target);
        if ($isReferenceChipNode(node)) {
            if (node.isInvalid()) return false;
            const appearance = node.getAppearance();
            return open(node.getSource(), { ref: node.getReference(),
                ...appearance === void 0 ? {} : { appearance } });
        }
        return node instanceof TextRefNode && open(void 0, { ref: node.getTextContent() });
    }, 1);
}
```
README 原文印证（`$G/dsh-client-ui-conversation/README.md:129`）：
“The first click delegates preview opening to the registered reference source immediately, including the first click of a double-click sequence. Subsequent clicks retain native text selection; an existing noncollapsed selection suppresses pointer preview activation.”

---

## 5. 粘贴拦截可行性（逐条核实）

### 5.1 监听装在哪个元素、什么阶段

Lexical 在 **root element** 上注册 DOM 事件；`paste` 走通用表 `In`：

`$G/dsh-client-ui-conversation/lib/client.js:6714-6716`
```js
return t.addEventListener(e, n, o), t.removeEventListener.bind(t, e, n, o);   // 6714 addEventListener 包装
const Pn = Object.freeze({}), In = [ … ["paste", Pn], … ];                     // 6716 / 6783
```
`lib/client.js:10745-10764`（设计稿引用的行号**完全准确**）：
```js
for (let n = 0; n < In.length; n++) {
    const [o, i] = In[n], s = … {
        if (so(t)) return;
        io(t);
        const n = e.isEditable();
        switch (o) {
            case "paste": return n && Nl(e, Je$2, t);   // 10755 dispatchCommand(PASTE_COMMAND, event)
            …
        }
    };
    r.push(Fn(t, o, s));                                // 10764  attach 到 root element
}
```
- `Fn(t, o, s)` → `t.addEventListener("paste", s, Object.freeze({}))`：**bubble 阶段，无 capture**。
- `so(t)` = `t._lexicalHandled === true`（7289-7296，一个内部去重标记），**与 `defaultPrevented` 无关**；`s` 里也**没有任何 `defaultPrevented` 检查**。
  → `preventDefault()` 单独**不能**阻止 composer 的 PASTE_COMMAND handler。
- 全仓 `grep -rn 'addEventListener("paste"' --include='client.js'` **零命中**（唯一 paste 监听就是上面的 Fn 调用），即没有第二个监听者。

### 5.2 composer 的 PASTE_COMMAND handler 原文

`lib/client.js:21230-21252`（设计稿行号准确）：
```js
editor.registerCommand(Je$2, (event) => {              // priority 4 = CRITICAL
    const clipboardData = event.clipboardData ?? null;
    if (clipboardData === null) return false;
    const files = [];
    const directories = new Set();
    for (const item of clipboardData.items) {
        if (item.kind !== "file") continue;
        const file = item.getAsFile();
        if (file === null) continue;
        files.push(file);
        if (typeof item.webkitGetAsEntry === "function" && item.webkitGetAsEntry()?.isDirectory === true)
            directories.add(file);
    }
    if (files.length > 0) handlers.intakeFiles(files, directories.size === 0 ? void 0 : directories);
    const text = clipboardData.getData("text/plain");
    if (text === "") {
        if (files.length === 0) return false;
        event.preventDefault();
        return true;
    }
    event.preventDefault();
    handlers.pasteText(text);
    return true;
}, 4);
```
- **官方取文件的方式**：`clipboardData.items` 里 `item.kind === 'file'` → `item.getAsFile()`；目录用 `item.webkitGetAsEntry()?.isDirectory`；然后 `handlers.intakeFiles(files, directories)`。
- **官方取文本**：`clipboardData.getData('text/plain')`（忽略 html）。
- `handlers.pasteText` 最终走 `keyboard.paste(text)`（21372-21375，busy/locked 直接丢弃）→
  `SessionInputShell.paste`（15603-15605）→ `DraftEditorRuntime.paste`（15072-15085：剥掉占位符、按选区插入、`PASTE_TAG` 作为独立 undo 边界）。

### 5.3 `[data-composer-input]` 的真实来源

`lib/client.js:20961-20983`（`ComposerContentEditable`）：
```js
return jsx("div", {
    ref, contentEditable: editor !== null && editable, suppressContentEditableWarning: true,
    role: "textbox", "aria-multiline": "true",
    "data-composer-input": true,       // 行 20980
    ...rest
});
```
该 div 就是 `editor.setRootElement(el)` 的 Lexical 根（20963-20970），所以：
- paste 事件 target = 这个 contenteditable（或其内部节点），`event.target.closest('[data-composer-input]')` 可判定；
- 其它相关 data 属性（供测试选择器参考）：`data-composer-chip`（chip host span，14026，值为 source 名）、`data-composer-dock`（22218）、`data-composer-card`（22018）、`data-composer-overlay`（21956）、`data-composer-placeholder`（21044）。

### 5.4 document capture 阶段接管是否成立

静态推理（有据）：
1. 监听在 `[data-composer-input]` 上、bubble 阶段 → `document` 的 capture 监听**先执行**；
2. 在 capture 里 `stopImmediatePropagation()` → 事件**到不了 target 阶段**，Lexical 的 paste 监听不会跑，PASTE_COMMAND 不会派发；
3. `preventDefault()` → 浏览器默认粘贴动作不执行；
4. 官方 handler 不检查 `defaultPrevented`，所以第 3 步单独无效，**必须**第 2 步。

`【未确认】` 以上是静态结构推论，需在真实 Electron/Chromium 里实测（含 Lexical 在 paste 事件派发期间做 `discrete` update 的行为）。

### 5.5 ⚠ 关键顺序缺陷（设计稿第 3/4 步需要改）

`stopImmediatePropagation` **不可撤销**：一旦调用，Lexical 的 handler 就永远不会跑；若此时插入也失败，天然回退路径已被掐断。
因此**正确顺序是“先插入，成功后才抑制事件”**：

```ts
onPasteCapture(e: ClipboardEvent) {              // document, { capture: true }
  const el = (e.target as Element | null)?.closest('[data-composer-input]');
  if (!el) return;                               // 不在输入框
  if (e.clipboardData === null) return;
  // 含文件 → 放行官方 intake
  for (const item of e.clipboardData.items) if (item.kind === 'file') return;
  const text = e.clipboardData.getData('text/plain');
  if (countLines(text) < 2) return;
  if (useInputPhase() !== 'plain') return;

  // 1) 先插入（此时还没 preventDefault / stopImmediatePropagation）
  const ok = insertChip(text);                   // captureInsertion → conversation.input.for(scope).insertReference
  // 2) 插入成功才接管事件
  if (ok) { e.preventDefault(); e.stopImmediatePropagation(); }
  // 3) 失败则什么都不做 → Lexical 的 PASTE_COMMAND 正常执行，内容不丢
}
```
注意：`preventDefault()` 在事件派发结束前调用都有效，插入之后再调用没问题。

---

## 6. 槽位契约（`ctx.slots`）

### 6.1 `register(options, component)` 的运行时校验（真实实现）

`@deepseek-ai/dsh-client-ui-slots` **没有以 npm 包形式安装**，其 `SlotCore.register` 只在 Web 前端基线 bundle 里。反编译原文（`$G/dsh-web-frontend/dist/assets/index-BgUyXZcc.js`，`indexOf('is not declared (a parent entry')` 附近）：

```js
register(e, t) {
  const r = this.records.get(e.name);
  if (!r?.spec) throw new Error(`slot "${e.name}" is not declared (a parent entry's children table must declare it)`);
  const i = r.spec, n = e.priority ?? 0,
        s = f => `at priority ${n}… — register at a different priority to shadow it (lowest renders)`;
  switch (i.kind) {
    case "single": { const f = r.entries.find(h => (h.options.priority ?? 0) === n);
        if (f) throw new Error(`single slot "${e.name}" already has a registration ${s(f)}`); break }
    case "keyed":  { if (e.key === void 0) throw new Error(`keyed slot "${e.name}" requires options.key`);
        const f = r.entries.find(h => h.options.key === e.key && (h.options.priority ?? 0) === n);
        if (f) throw new Error(`keyed slot "${e.name}" already has an entry for key "${e.key}" ${s(f)}`); break }
    case "list":   { if (e.id === void 0) throw new Error(`list slot "${e.name}" requires options.id`);
        const f = r.entries.find(h => h.options.id === e.id && (h.options.priority ?? 0) === n);
        if (f) throw new Error(`list slot "${e.name}" already has an entry with id "${e.id}" ${s(f)}`); break }
    case "chain":  if (e.select === void 0) throw new Error(`chain slot "${e.name}" requires options.select`); break;
  }
  if (e.children) for (const f of Object.keys(e.children)) { const h = this.records.get(f);
      if (h?.spec) throw new Error(`slot "${f}" is already declared (by ${h.declaredBy ?? "an unknown entry"})`) }
  …
  const l = { component: t, options: {
      ...e.key !== void 0 ? { key: e.key } : {},      ...e.id !== void 0 ? { id: e.id } : {},
      ...e.order !== void 0 ? { order: e.order } : {}, ...e.label !== void 0 ? { label: e.label } : {},
      ...e.priority !== void 0 ? { priority: e.priority } : {} },
    ...e.select !== void 0 ? { select: e.select } : {}, ...e.inject !== void 0 ? { inject: e.inject } : {},
    ...e.children !== void 0 ? { children: e.children } : {}, ...e.store !== void 0 ? { store: e.store } : {},
    ...e.locale !== void 0 ? { locale: e.locale } : {}, ...e.registrant !== void 0 ? { registrant: e.registrant } : {} };
  …
  u.sort(i.kind === "list"
      ? (f, h) => (f.options.priority ?? 0) - (h.options.priority ?? 0) || (f.options.order ?? 0) - (h.options.order ?? 0)
      : (f, h) => (f.options.priority ?? 0) - (h.options.priority ?? 0));
  …
}
```

要点：
- **必须已声明**，否则抛 `slot "…" is not declared` → 因此第三方注册必须包在 `ctx.slots.inject(slotKey, () => ctx.slots.register(...))` 里（声明可能晚到）。
- **kind=list 用 `id`（必填），kind=keyed 用 `key`（必填），kind=single 无 cell key，kind=chain 用 `select`。** 同 kind 同 priority 下 id/key 冲突会抛错；priority 越小越优先（“lowest renders”）。
- `order` 只在 list 内、同 priority 内排序。
- 通用字段：`name`（slot key，必需）、`priority`、`order`、`label`、`locale`、`inject`、`children`、`store`、`select`、`registrant`。
- `StoredEntry.options` 形状另见 `$G/dsh-cordis-client-runner/lib/client.js:2454`：`{key?, id?, order?, label?, priority?}`。

### 6.2 `conversation.composer.dock`

类型（`$G/dsh-client-ui-conversation/lib/types/client/contract/slots.d.ts:343-350`）：
```ts
/**
 * Ambient entries below the composer card; fixed overlays must portal to the document body
 * because the docked composer contains them.
 */
'conversation.composer.dock': {
    kind: 'list';
    scope: 'session';
};
```
声明方（官方文档目录 `dsh-cordis-client-runner/lib/client.js:3306-3362`）：`declaredBy: "an entry in 'conversation.composer.bar' (client-ui-conversation), so it exists while that entry is mounted"`，
`occupants: ["client-ui-chat ActivityPill id 'activity'", "client-ui-chat UsagePill id 'usage'"]`，
`registerOptions`: **`id`(required, string) / `order`(optional, number) / `label`(optional, string|(()=>string))**。
官方渲染点：`lib/client.js:22216-22223`
```js
jsxs("div", { className: InputBar_module_css_default.dock, "data-composer-dock": true,
  children: [variant === "composer" && input !== void 0 && sessionId !== void 0
      ? renderSlot("conversation.composer.dock", {}) : null,
    activity ? null : jsx(ContextMeter, …)] })
```

### 6.3 session 标准 props 是否自动注入：**是**

类型：`contract/slots.d.ts:481-496`
```ts
interface SessionStandardProps {
    useConversation: UseConversation;        // SnapshotSelectorHook<ConversationSnapshot>
    useInput: SnapshotSelectorHook<InputState>;
    inputActions: InputActions;
}
interface SessionMaybeStandardProps {
    useConversation: MaybeSnapshotSelectorHook<ConversationSnapshot>;
    useInput: MaybeSnapshotSelectorHook<InputState>;
    inputActions: InputActions | undefined;
}
```
官方目录给出的 `conversation.composer.dock` 完整 `standardProps` 列表（`dsh-cordis-client-runner/lib/client.js:3333-3353`）原文：

```
useRemoteAccess, useResource, useContextMenu, useWorkspaces, usePanelInfo, useSessions,
useSessionStatus, useSessionRetainInfo, useSessionAccess, useWorkspaceAccess, useChat,
useConversation, useInput: SnapshotSelectorHook<InputState>, inputActions: InputActions,
useSession: SessionSnapshotSelector, sessionId: SessionId, useProjection, useAccess, useTrajectory
```

即：**`useInput` / `inputActions` / `useConversation` / `sessionId` 全部自动注入**，无需自己查服务。`useInput` 拿到的 `InputState.phase` 就是设计稿要的“输入阶段判断”（`plain|adjudicating|claimed|submitting|sending`，input.d.ts:286）。

### 6.4 官方注册样例（可直接照抄）

list（session scope）——`$G/dsh-client-ui-goal/lib/client.js:700-705`：
```js
ctx.slots.inject("conversation.input.dock", () => ctx.slots.register({
    name: "conversation.input.dock",
    id: "goal",
    order: 10,
    locale: NS,
    inject: (sessionId) => { … }        // 入参是 scope key（session id）
}, GoalBar));
```
另一例（`$G/dsh-client-ui-chat/lib/client.js:15561-15576`）：
```js
ctx.slots.inject("conversation.composer.dock", function* () {
    yield ctx.slots.register({ name: "conversation.composer.dock", id: "activity", order: 0, locale: NS, inject: statPillInject }, ActivityPill);
    yield ctx.slots.register({ name: "conversation.composer.dock", id: "usage",    order: 1, locale: NS, inject: statPillInject }, UsagePill);
});
```
keyed 样例（`$G/dsh-client-ui-skill/lib/client.js:544-552`）：`{ name, key:'skill', priority:100, inject: (sessionId) => ({...}) }`。
`slots.inject` 语义（`$G/dsh-client-ui-renderer/lib/types/client/registry.d.ts:96-111`）：声明已存在则同步执行回调；否则在声明提交后执行；返回 disposer，随调用方 fiber 卸载。

### 6.5 渲染 null 的组件

- React 语义允许组件返回 `null`；slot 层只做 `React.createElement(component, props)`，不强制输出；官方仓储里没有“entry 必须渲染内容”的校验（register 校验见 §6.1，无此检查）。
- dock 容器 `div[data-composer-dock]` **由官方始终渲染**（22216），所以“注册一个只做副作用、渲染 null 的组件”不会新增官方容器。
- `【未确认】`：ui-slots 是否给每个 list entry 包一层 wrapper DOM（若有，null 仍会留下空 wrapper，可能吃掉 `.uV2eYG_dock{gap:12px}` 的间距）。需在 DevTools 里实测。dock 的 CSS：`._7yHdaG_dock{…}` / `.uV2eYG_dock{justify-content:center;align-items:center;gap:12px;max-width:100%;padding-top:4px;display:flex}`。

---

## 7. chip 的显示行为（官方 ReferenceChip，未开放定制）

组件：`$G/dsh-client-ui-conversation/lib/client.js:13926-13943`
```js
function ReferenceChip({ label, appearance, invalid }) {
    return jsxs("span", {
        className: clsx(composer_editor_module_css_default.reference,
                        ReferenceChip_module_css_default.chip,
                        appearance === "file" && !invalid && composer_editor_module_css_default.openable,
                        invalid && ReferenceChip_module_css_default.invalid),
        title: label,
        children: [
            appearance === void 0
                ? jsx("span", { className: ReferenceChip_module_css_default.marker, "aria-hidden": true, children: "@" })
                : jsx(ReferenceIconRegular, { kind: appearance, size: 14, className: ReferenceChip_module_css_default.icon }),
            jsx("span", { className: ReferenceChip_module_css_default.label, children: label })
        ]
    });
}
```
CSS（`client.js:13882`，原文）：
```css
.yAWgPa_chip{max-width:240px;color:var(--dsw-alias-state-business-primary);user-select:none;align-items:baseline;gap:3px;display:inline-flex}
.yAWgPa_marker{flex:none;font-weight:500}
.yAWgPa_icon{flex:none;align-self:center}
.yAWgPa_label{text-overflow:ellipsis;white-space:nowrap;overflow:hidden}
.yAWgPa_invalid{color:var(--dsw-alias-state-error-primary);opacity:.7;text-decoration:line-through}
```
另 `.q44v1G_openable{cursor:pointer}`、`@media (hover:hover){.q44v1G_reference:hover{background:…tertiary}}`（`client.js:13900`）。

逐条结论：
1. **label 展示**：label 即 chip 文本，同时是 `title` 属性；`max-width:240px` + nowrap + ellipsis。
2. **appearance 省略** → 显示字面 **“@”** 前缀（13930-13933）。`appearance` 只有 `'session'|'file'|'folder'` 三个合法值（draft-editor.d.ts:16；schema enum 4396-4400）。
3. **只有 `appearance === 'file'` 才有 `cursor:pointer`**（13928）。若希望 chip 看起来可点，应传 `appearance:'file'`（换来的图标是文件图标）。
4. `【未确认】` 非法 appearance（类型外的值）：插入路径不做运行时校验，`ReferenceIconRegular kind={非法值}` 的渲染结果无法静态确认；**但持久化会因 zod enum 校验失败导致整份草稿被丢弃**（§3），实际必须避免。
5. `invalid` 位：`setInvalid()` 在 0.2.2-rc.1 **没有任何调用点**（只有定义 14056、构造 14004、restore 15302 从持久化恢复），所以正常运行期 chip 不会变 invalid；invalid 时点击 `return false`（14370）不打开预览。
6. **剪贴板/持久化投影 = `ReferenceInsert.clipboardText`**，不是 codec：
   `getTextContent(){ return this.__clipboardText; }`（14048-14051）；
   布局投影用 `kid.getTextContent()` 作为 clipboard 片段（14620-14638 `pushLeaf("chip", kid, "￼", kid.getTextContent())`）；
   原生复制 `COPY_COMMAND → M$1 → r.setData("text/plain", o.getTextContent())`（13562-13569，注册点 13630-13631）。
   → **复制 chip 得到完整原文**（拼接后即 `clipboardText`）。
7. **chip host DOM**：`createDOM` 设置 `data-composer-chip="<source>"` + `contenteditable="false"` + `isInline:true`（14024-14037）；`isKeyboardSelectable()=false`（14045-14047）。
8. **连续插入两个 chip**：每次成功编辑都会 `rev += 1`（15435-15442 + projectionContentChanged 15332-15344），所以**复用同一个 span 的第二次 insert 会因 `span.draftRev !== rev` 返回 false**；必须每插一个都重新 `captureInsertion()`。另外每次插入都会补一个尾随空格（§2.4），位置为 chip 之后的普通文本。
9. **span 失效**（选区变、文档被改、rev 过期）：`insertReference` 返回 false，不抛错；重新 `captureInsertion()` 可拿到新 span/新 `draftRev`（15370-15373）。
10. **（重要）尾随空格会影响“一字不差”**：粘贴到空草稿时，prompt 尾部空格会被 `trimEnd`（5253），影响可忽略；但**在正文中间粘贴时，会在原文与后文之间插入一个空格**（`insertReference` 的 tail 规则）。若要严格一字不差，需要在设计里接受这个分隔符，或粘贴后自行删掉它（但会再改 rev）。
11. **编辑后原地更新 chip**（设计 §44“保存后整段重写草稿”）：走 `SessionInput.setDraft(DraftSnapshot)`（运行时支持结构化，见 §1 第 4 点）。用 `useInput()` 的 `draft + occurrences` 重建：把该 chip 的 `ref/clipboardText` 换成新文本、`label` 换成新行数、`length` 与 `text` 同步；其余 occurrence 原样保留。**schema 只在读取持久化时校验**，setDraft 路径不校验，但 restoreDraft 按 offset 切片（15287-15304），所以必须自洽。保存后光标会到草稿末尾（`root.selectEnd()` 15306）。

---

## 8. 降级路径

1. `inputActions.insertText(text, span)` 语义：见 §1 第 3 点。返回 false 的两类原因：**阶段冻结**（adjudicating/submitting/sending）与 **`span.draftRev` 过期**；span 越界同样 false。
2. **span 失效后可以重新 captureInsertion 再重试**：`captureInsertion()` 每次都读当前选区 + 当前 `this.rev`（15370-15373），无副作用。
3. `insertText` 的实现会**剥掉占位符字符**：`insertAsyncText` → `text.replace(REFERENCE_PLACEHOLDER_RE, "")`（15119-15126），正则为 `/[\uE100-\uE11D\uFFFC]/gu`（14891）。→ 若粘贴文本含 U+FFFC 或 U+E100–U+E11D，回退路径会**丢字符**；chip 路径（`insertReference`）不做该清洗，但同样无法在编辑器里安全表示这些字符。【已知内容保真边界】
4. 推荐的降级链（每步都重新取 span）：
   ```
   span1 = captureInsertion()
   if insertReference(ref, span1) -> 成功
   span2 = captureInsertion(); if insertText(text, span2) -> 成功（丢 chip，内容在）
   span3 = captureInsertion(); if insertText(text, span3) -> 再试一次
   否则：不抑制事件（让官方 paste 跑）——这也是为什么必须“先插入后抑制”（§5.5）
   ```
5. 另有官方 paste 通道但**不在插件可达面**：`ComposerKeyboard.paste(text)`（draft-editor.d.ts:76-77）明确写 “Handed to the composer-bar entry through its own inject — package-internal, never across a plugin boundary”（draft-editor.d.ts:55-61）。`InputActions` 里没有 paste。

---

## 9. 依赖 / external：能否 `require('@deepseek-ai/dsh-client-ui-primitives')`

事实清单（不含建议）：

1. **npm 层面不存在**：全局 `node_modules/@deepseek-ai` 下**没有** `dsh-client-ui-primitives`、也没有 `dsh-client-ui-slots`（`find` 全树 0 命中；`~/.dsh` 亦无）。
2. **运行时存在**：Web 前端在 boot 时把 11 个模块作为 **staticModules（platform seed）** 注入 ModuleLoader：
   `$G/dsh-web-frontend/dist/assets/index-BgUyXZcc.js` 内 `function YZ(){return{…}}`：
   ```js
   { react, "react/jsx-runtime", "react-dom", "react-dom/client",
     "@deepseek-ai/cordis", zod, "@tanstack/react-virtual",
     "@deepseek-ai/dsh-client-store",
     "@deepseek-ai/dsh-client-ui-slots",
     "@deepseek-ai/dsh-client-ui-primitives",
     "@deepseek-ai/dsh-client-ui-dockkit" }
   ```
   正好 **11 项**（与设计稿“11 项基线模块 external”一致）。boot 处：`r.create({ boot, staticModules: YZ(), … })`。
3. **require 解析语义**（`$G/dsh-client-modules/lib/client.js:834-843`）：
   ```js
   const require = (spec) => {
     edges.add(spec);
     if (this.seed.has(spec)) return this.seed.get(spec);   // ← seed 命中即返回（primitives/slots 走这里）
     const id = stripClientSuffix(spec);
     const record = this.loadCache.get(id); if (record !== void 0) return record.exports;
     if (this.factories.has(id)) return this.materialize(id).exports;
     throw new Error(`client-modules: require("${spec}") missed the module table …`);
   };
   ```
   `this.seed = new Map(Object.entries(options.staticModules))`（682）。bundle 工厂签名 `window.__ModuleLoader__.load({ id, factory(require) {…} })`（register 704-716；参考实现见 regeneratetitle-dsh `scripts/build-client.mjs`）。
4. **所以**：客户端插件**可以在运行时 require 这两个模块**，但**必须保持 external**（打进 bundle 会出现第二份 React context/样式），且**没有 npm 包可做类型解析**——需要自己写 ambient `.d.ts` seam（参考 `regeneratetitle-dsh/src/client/primitives.d.ts` 的做法）。
5. 参考实现已按此工作：`regeneratetitle-dsh/scripts/build-client.mjs` 的 `external` 含 `'@deepseek-ai/dsh-client-ui-primitives'`，注释写明 “is a baseline module in the page's static module table (the shell seeds it)”。
6. `ctx.slots` 不是 seed 模块，而是 `dsh-client-ui-renderer` 提供的服务：`super(ctx,"slots")`（`$G/dsh-client-ui-renderer/lib/client.js:1348`）；`Context.slots: SlotRegistry`（`…/client/index.d.ts:25-31`）。所以用 `slots` 要 `inject: ['slots']`。

---

## 10. design.md「官方扩展点」表格逐行核对（版本 0.2.2-rc.1）

| # | design.md 断言 | 核对结果 | 备注 |
| --- | --- | --- | --- |
| 1 | paste 是 Lexical 根元素 DOM 监听 → PASTE_COMMAND；document capture 可接管；handler 不检查 defaultPrevented；引 `client.js:10745-10764, 21230-21252` | ✅ 行号**逐字命中** | 见 §5；需补“先插入后抑制”的顺序修正 |
| 2 | `sessions.scope(sessionId)` → `conversation.input.for(actx).insertReference(ref, span)`；引 `input.d.ts:168, 206-217` | ✅ 168=`InputTarget.insertReference`；206-217=`SessionInputResolver` | 缺 `scope()` 可能 undefined / `for()` 抛错的处理 |
| 3 | 标准 props `inputActions.captureInsertion()` → `{start,end,draftRev}`；引 `slots.d.ts:481-496`、`input.d.ts:242` | ✅ `SessionStandardProps` 481-488（+session-maybe 489-496）；captureInsertion 在 **243**（242 是注释行） | 行号 off-by-one，内容正确 |
| 4 | `inputTriggers.registerSource({trigger:'@',name,candidates,onPick,codec,openReference})`；引 `types.d.ts:139-216`、`client/contract.d.ts:11-24` | ✅ 完全命中 | `trigger` 只能是 `'/'｜'@'`；会占用 @ 菜单一组 |
| 5 | `codec.serialize(ref)` 按 source.name 路由；缺失阻塞发送；引 `client.js:1249-1252` | ✅ 命中 | 补充：`codec.clipboardText` 在本版本**无调用点** |
| 6 | `openReference(session,{ref,appearance})`；引 `types.d.ts:207-213`、`conversation README:129` | ✅ 命中（README 129 正是首击描述） | session 参数是 `{sessionId}` 投影 |
| 7 | `uiConversation.userText.register(rule)` + keyed slot 渲染器；引 `ui-skill client.js:431, 544-552`、`user-text.d.ts:34-58` | ✅ 命中（431=register 调用；544-552=keyed 注册；34-50=UserTextRule，51-58=Evaluator） | 属聊天记录侧任务（task-2） |

**判定：表格 7 行在 0.2.2-rc.1 上全部成立**，仅第 3 行行号差 1。

### 与实现方案不一致 / 需要修正的点（标红清单）

1. 🔴 **§4 降级方向错**：先 `preventDefault+stopImmediatePropagation` 再尝试插入，失败后**无法**恢复默认粘贴。必须“先插入、成功才抑制事件”（§5.5）。
2. 🔴 **§41/§3 未处理 `scope()===undefined` 与 `for()` 抛错**：“conversation.input.for requires a retained Session scope”（client.js:16131）。
3. 🟠 **§5 归因错**：草稿持久化/复制投影靠 `ReferenceInsert.clipboardText`（chip `getTextContent()`），不靠 `codec.clipboardText`（该成员本版本无调用点）。结论仍成立。
4. 🟠 **§41 未提 appearance**：省略 → chip 显示 “@” 前缀且**没有 pointer 光标**；要可点需 `appearance:'file'`（§7）。
5. 🟠 **§3 未提尾随空格**：`insertReference` 会补空格（正文中间粘贴会在原文与后文间多一个空格）。
6. 🟠 **§42 回退用 `insertText` 会剥掉 U+FFFC / U+E100–E11D**（14891/15121）。
7. 🟡 **§44 “整段重写草稿”**：`setDraft` 类型签名只收 string；运行时支持 `DraftSnapshot`（15452-15456 → resolveDraftInput），需类型断言，并保证 offset/clipboardText/length 自洽（否则 chip 位置错乱，schema 只在读取时校验）。
8. 🟡 **§34 “拿到 inputActions”**：确认可行（标准 props 自动注入），但 registration 必须走 `ctx.slots.inject('conversation.composer.dock', …)`，直接 register 会抛 “is not declared”。

---

## 11. 未确认 / 必须实测清单

1. `【未确认】` document capture 阶段 `stopImmediatePropagation` 在真实 Electron/Chromium 中确实阻断 composer paste（静态结构成立；需跑一次）。
2. `【未确认】` 在 paste 事件派发期间执行 Lexical `discrete` update（insertReference 内部 `editor.update(..., {discrete:true})`）是否引发选区/滚动副作用。
3. `【未确认】` ui-slots 是否给 list entry 包 wrapper DOM；渲染 null 的 dock entry 是否引入可见间距（`.uV2eYG_dock{gap:12px}`）。
4. `【未确认】` `ReferenceIconRegular` 收到类型外 `appearance` 值时的渲染（**禁止写入持久化**：schema enum 失败 = 整份草稿丢）。
5. `【未确认】` 注册 `trigger:'@'` 的空 source（`candidates: async () => []`）在真实菜单里的表现：官方在“全部 ready 且空”时自动关闭菜单（input-trigger client.js:878/916/928），且 ready+空组渲染 `null`（1764）；建议同时设 `showGroupTitle:false`（ui-reference 同款，client.js:433）。
6. `【未确认】` 巨型粘贴文本（数十万字符）下 `InputState.draft`/trigger track 的性能（`track` 每次编辑都扫 draft）。
7. `【未确认】` `chips 数量 > 1` 时 `useInput().occurrences` 与 `draft` 是否在一次 commit 内自洽（用于编辑重写草稿）——按实现应自洽（同一次 `$projectComposer` 产出，14736-14783）。

---

## 12. 可直接落地的调用序列（契约版）

```ts
// ---- 注册 @ 引用源（chip 的 owner / 序列化 / 首击预览）----
const dispose = ctx.inputTriggers.registerSource({
  trigger: '@',
  name: 'paste',                       // 必须等于 chip.source；同 (trigger,name) 重复会抛错
  order: 100,
  showGroupTitle: false,
  candidates: async () => [],          // 不提供候选（全部空则菜单自动关闭）
  onPick: () => undefined,
  codec: {
    clipboardText: (ref) => ref,       // 本版本无调用点，保留以满足类型
    serialize: async (ref) => ref,     // 提交时逐 occurrence 调用；throw/reject → 发送失败但草稿保留
  },
  openReference(session /* {sessionId} */, { ref, appearance }) {
    openPreviewPopover(session.sessionId, { ref, appearance });   // 自己渲染弹层
    return true;                        // false = 不接管（编辑器默认手势）
  },
});
ctx.effect(() => dispose, 'pasteboot: @ source');

// ---- 在 dock slot 里拿 inputActions，并拦截粘贴 ----
ctx.slots.inject('conversation.composer.dock', () =>
  ctx.slots.register({ name: 'conversation.composer.dock', id: 'pasteboot', order: 50 }, PastebootDock));

function PastebootDock({ inputActions, useInput, sessionId }) {
  const phase = useInput((s) => s.phase);       // 'plain' | 'adjudicating' | 'claimed' | 'submitting' | 'sending'
  // mount-only: document.addEventListener('paste', handler, { capture: true })
  // handler 顺序：判 data-composer-input → 判 files → 判行数 → 判 phase
  //              → 先插入（成功才 preventDefault+stopImmediatePropagation）
  return null;
}

// ---- 插入 ----
function insertChip(sessionId: string, inputActions: InputActions, text: string): boolean {
  const span = inputActions.captureInsertion();               // { start, end, draftRev }
  const scope = ctx.sessions.scope(sessionId);                // AgentContext | undefined
  if (scope === undefined) return false;
  let conversation; try { conversation = scope.get('conversation'); } catch { return false; }
  if (conversation === undefined) return false;
  let input; try { input = conversation.input.for(scope); } catch { return false; }   // 可能抛错
  return input.insertReference({
    source: 'paste', ref: text, label: `${lineCount(text)} 行`,
    appearance: 'file',            // 省略则显示 "@" 且无 pointer 光标
    clipboardText: text,           // ← 复制/持久化投影的真实来源
  }, span) === true;
}
```

---

## 13. 证据文件索引（全部 0.2.2-rc.1）

| 主题 | 路径 | 关键行 |
| --- | --- | --- |
| InputActions / SessionInput / InputState | `$G/dsh-client-ui-conversation/lib/types/client/contract/input.d.ts` | 164-217, 233-263, 273-298 |
| TokenSpan / ReferenceInsert / DraftSnapshot / Occurrence | `…/contract/draft-editor.d.ts` | 6-18, 42-49, 113-132 |
| session 标准 props / composer.dock | `…/contract/slots.d.ts` | 343-350, 481-496 |
| 服务声明 conversation/uiConversation | `…/client/index.d.ts` | 50-57 |
| IConversation | `…/client/service.d.ts` | 26-57（input:28） |
| UiConversation | `…/client/conversation/assembly.d.ts` | 39-111 |
| Lexical 根监听 / paste handler / data 属性 | `…/lib/client.js` | 6714-6716, 10745-10764, 20961-20983, 21230-21252 |
| chip 组件/节点/复制 | 同上 | 13882, 13926-14088, 14363-14379, 14620-14638, 13562-13569 |
| insertReference / insertText / captureInsertion | 同上 | 15119-15140, 15370-15378, 15735-15774 |
| 持久化 schema / restore | 同上 | 4390-4469, 4550, 15262-15311 |
| InputHub.for | 同上 | 16127-16133 |
| 序列化与失败 | 同上 | 5231-5265, 15907-15928, 5451-5466 |
| inputTriggers 类型 | `$G/dsh-client-ui-input-trigger/lib/types/types.d.ts` | 21-23, 122-127, 139-216 |
| inputTriggers 服务契约 | `…/lib/types/client/contract.d.ts` | 10-24 |
| registerSource / serializeReference / openReference | `…/lib/client.js` | 1249-1268, 1556-1571, 1594-1596, 1764 |
| 空组自动关闭 | `…/lib/client.js` | 878, 916, 928 |
| SlotCore.register 实现 | `$G/dsh-web-frontend/dist/assets/index-BgUyXZcc.js` | `indexOf('is not declared (a parent entry')` |
| 11 项 staticModules | 同上 | `function YZ()`（约 offset 947117） |
| ModuleLoader require | `$G/dsh-client-modules/lib/client.js` | 682, 704-716, 834-843 |
| slot 目录（registerOptions/standardProps） | `$G/dsh-cordis-client-runner/lib/client.js` | 2454, 3306-3362, 4527-4578 |
| SlotRegistry（register/inject） | `$G/dsh-client-ui-renderer/lib/types/client/registry.d.ts` | 85, 96-111 |
| ISessions.scope | `$G/dsh-api-session-controller/lib/types/client/contract/sessions.d.ts` | 43-160（scope:136-140） |
| 官方 chip 插入样例 | `$G/dsh-client-ui-reference/lib/client.js` | 455-502 |
| 官方 dock 注册样例 | `$G/dsh-client-ui-goal/lib/client.js` / `dsh-client-ui-chat/lib/client.js` | 700-705 / 15561-15576 |
| 第三方既有实现参考 | `zoteroplugin-dsh/src/client/context-chip-source.ts` | 135-322 |
