# 聊天记录侧契约（user-text 规则 + keyed 渲染器）

> 调研对象：本机已安装 DSH **0.2.2-rc.1** 客户端包（只读）。
> 证据口径：**文件:行号 + 原文**。凡从 npm 发布包读取的，均在条目里标注来源；
> 无法静态确认的写在「未确认」一节，不做推断性断言。
>
> 路径缩写：
> - `G = /Users/hanxu/.nvm/versions/node/v26.5.0/lib/node_modules/@deepseek-ai/dsh/node_modules/@deepseek-ai`
> - `CG = $G/dsh-client-ui-conversation`，`CH = $G/dsh-client-ui-chat`，`SK = $G/dsh-client-ui-skill`
> - `RD = $G/dsh-client-ui-renderer`
> - `SLOTS/npm`、`PRIM/npm`：本机 **没有** 安装成独立 node_modules 的
>   `@deepseek-ai/dsh-client-ui-slots` 与 `@deepseek-ai/dsh-client-ui-primitives`
>   （它们是 web 前端的 devDependency，被编进 shell bundle
>   `$G/dsh-web-frontend/dist/assets/index-BgUyXZcc.js`，该 bundle 里可见
>   `ReferenceChip:rA` 符号与 dsh-client-ui-slots 字符串）。
>   本文引用它们时，取自 npm 发布包 **0.2.2-rc.1**（与已安装包同版本，
>   经 jsDelivr 下载到 /tmp/pb-research 后逐行核对）。

> **后续变更（2026-11-16）**：气泡折叠已改为「发送瞬间捕获的粘贴组成记录」驱动（记录存本机 localStorage，按发送文本指纹查询）。本文中「转录没有粘贴标记、气泡侧只能按行数启发式」以及「规则 `from === 0` 才返回、`from > 0` 必须 undefined」等结论只对旧实现成立；现行方案见 `docs/design.md`「聊天记录方案」与 `docs/implementation-notes.md` §3，决策见 `docs/adr/0002-recorded-paste-composition.md`。

---

## 1. UserTextRegistry / 文档引擎契约

### 1.1 注册 API（类型原文）

`CG/lib/types/client/conversation/user-text-registry.d.ts:5-25`：

~~~
export declare class UserTextRegistry extends ConversationDefinitionRegistry<UserTextRule> {
    register(rule: UserTextRule): () => void;
    createEvaluator(): UserTextEvaluator;
    getSnapshot(): number;
    protected refresh(): void;
}
~~~

语义（同文件注释 8-23）：
- 「Register a uniquely named rule; invalid IDs, duplicate IDs and non-finite order throw before publication.」
  → **非空 id、非保留 id、唯一 id、有限 order** 四个前置校验。
- 「@returns idempotent disposer; removal synchronously publishes a new revision.」
- evaluator：「reads current rules at each call and never subscribes」。

实现 `CG/lib/client.js:3940-3945`：

~~~
register(rule) {
    if (rule.id.length === 0) throw new Error("user-text rule ID must not be empty");
    if (rule.id === "text") throw new Error("user-text rule \"text\" is reserved for original text");
    if (!Number.isFinite(rule.order)) throw new Error("user-text rule \"" + rule.id + "\" order must be finite");
    return this.registerDefinition(rule.id, rule, "user-text rule \"" + rule.id + "\" is already registered", ...);
}
~~~

- 重复 id 抛 `user-text rule "<id>" is already registered`（由
  `ConversationDefinitionRegistry.registerDefinition` 抛，`CG/lib/client.js:3322-3323`）。
- **生命周期**：`registerDefinition` 用 `this.ctx.effect(...)` 登记
  （`CG/lib/client.js:3324-3332`），返回的 disposer 就是 effect 的 dispose。
  注意 `this.ctx` 是 **ui-conversation 插件自己的 fiber**（`UiConversation` 构造函数
  `new UserTextRegistry(ctx)`，`CG/lib/client.js:4096-4103`），**不是**注册方 fiber。
  → 官方包（skill `SK/lib/client.js:431`、reference `$G/dsh-client-ui-reference/lib/client.js:408-409`）
  直接丢弃了 disposer；**本插件必须自己 `ctx.effect(() => uiConversation.userText.register(rule))`**
  把 disposer 挂到自己的 fiber 上，否则「设置 → 插件 停用」后规则仍残留
  （引用范例：`$G/dsh-message-quotes/lib/client.js:169`）。原文：

~~~
ctx.effect(() => ctx.uiConversation.userText.register(quoteRule), "message-quotes: UserText rule")
~~~

- `createEvaluator()`（`CG/lib/client.js:3950-3953`）：每个调用方拿一个独立
  `UserTextDocument` 缓存；工厂注入面 `createUserTextEvaluator: () => uiConversation.userText.createEvaluator()`
  （`CG/lib/client.js:22570`），`UserText` 里 `useMemo(createUserTextEvaluator, [createUserTextEvaluator])`
  （`CG/lib/client.js:4245`）→ **每个 UserText 组件实例一个 document 缓存**。

### 1.2 rule / match 契约（类型原文）

`CG/lib/types/client/contract/user-text.d.ts:33-50`：

~~~
export interface UserTextRule<out Id extends string = string> {
    readonly id: Id;
    /** Finite ascending priority; equal values use stable ID ordering, never plugin load order. */
    readonly order: number;
    match(this: void, text: string, from: number, context: UserTextTransformContext):
        (UserTextNode & { readonly id: Id }) | UserTextNode<'text'> | undefined;
}
~~~

节点形状 `user-text.d.ts:15-23`：

~~~
export type UserTextNode<K extends UserTextId = UserTextId> = {
    [Id in K]: { readonly id: Id; readonly start: number; readonly end: number; readonly data: JsonPayload<UserTextDataMap[Id]>; };
}[K];
~~~

`data` 必须是 **纯 JSON**（`JsonPayload` 递归映射，函数被映射成 never），
且会被深比较（`CG/lib/client.js:3918-3928` 的 `equalNode`/`equalJson`）——
所以 data 里不要放会变的对象引用。

**match 返回值的硬约束**（不是建议，违反就整条消息降级）：
`CG/lib/client.js:3866-3871`：

~~~
function validateCandidate(text, ruleId, from, node) {
    if (!Number.isInteger(node.start) || !Number.isInteger(node.end) || node.start < from ||
        node.end <= node.start || node.end > text.length)
        throw new Error("invalid candidate range [" + node.start + ", " + node.end + "); expected a nonempty range from " + from + " to " + text.length);
    if (node.id === "text") {
        if (node.data.text !== text.slice(node.start, node.end)) throw new Error("text candidate must preserve its original substring");
    } else if (node.id !== ruleId) throw new Error("candidate must use rule ID \"" + ruleId + "\" or text");
}
~~~

即：UTF-16 整数下标、`start >= from`、`end > start`、`end <= text.length`、
业务节点 id 必须等于自身 rule.id（或 'text'，且 data.text 必须精确等于原文切片）。

建议值：`from` 是当前游标（0 或前一个命中节点的 end）。**覆盖全文的规则必须在
`from !== 0` 时返回 undefined**，否则第二次调用会因 `start(0) < from` 抛错（见 §10 坑 1）。

### 1.3 裁决：order / 同 start（这是 order 值真正的意义）

排序 `CG/lib/client.js:3961-3965`：

~~~
refresh() {
    this.rules = [...this.definitions.values()].sort((a, b) =>
        a.order - b.order || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    this.revision++;
    super.refresh();
}
~~~

→ 同 order 时按 **id 字典序**，与插件加载顺序无关（类型注释
`user-text.d.ts:36`「equal values use stable ID ordering, never plugin load order」）。
同 order 不报错（zotero 插件就用 order 10 与官方 session 规则并列，
`zoteroplugin-dsh/src/client/context-card.tsx:636-643`）。

赢家选择 `CG/lib/client.js:3797-3813`：

~~~
while (true) {
    let winner;
    for (const traversal of traversals) {         // traversals 按 1.3 排序
        const node = nextCandidate(traversal, input, cursor);
        if (node !== void 0 && (winner === void 0 || node.start < winner.start)) winner = node;
    }
    if (winner === void 0) { /* 剩余文本收尾 */ return nodes; }
    if (cursor < winner.start) nodes.push(textNode(...));
    nodes.push(winner);
    cursor = winner.end;
}
~~~

**关键**：比较只用 `start`，order 只决定「同 start 时谁先被遍历到」。
start 更小的候选**无条件**赢（与 order 大小无关）。

### 1.4 抛错处理（规则抛错 → 整条消息降级为纯文本）

- 包装：`CG/lib/client.js:3722-3729`

~~~
var UserTextTransformError = class extends Error {
    ruleId;
    constructor(ruleId, cause) {
        super("user-text rule \"" + ruleId + "\" failed to evaluate", { cause });
        this.ruleId = ruleId; this.name = "UserTextTransformError";
    }
};
~~~

- 调用处 catch 后**缓存错误**并抛出（`CG/lib/client.js:3849-3864`）：
  try 内 `withFacts(...)` → `matcher.definition.match(...)` → 非 undefined 则
  `validateCandidate(...)`；catch 记 `error = new UserTextTransformError(...)`；
  下一次访问同一条查询直接 `throw traversal.head.error`（错误被缓存；
  同文本重复渲染会重复报错）。
- `reconcile` 在 finally 里合并查询缓存，但异常向上冒泡，`evaluate` 不发布部分结果
  （`user-text.d.ts:51-57` 注释），UI 层 `UserText` catch（`CG/lib/client.js:4246-4263`）：

~~~
try { nodes = evaluate({ text, facts }); } catch (cause) { error = cause; }
...
const content = useMemo(() => nodes === void 0
    ? jsx(UserTextRun, { text })                     // ← 整段原文，所有 chip 消失
    : jsx(Fragment, { children: nodes.map(...) }), ...)
useEffect(() => { if (failed) reportTransformFailure(error); }, [...])
~~~

  注入的 `reportTransformFailure` 只做
  `console.error("[ui-conversation] user-text transformation failed:", error)`
  （`CG/lib/client.js:22571-22573`）。
→ **规则内绝不抛错**：一旦抛，该消息（且只有该消息）所有 chip 消失、原文裸露，
  控制台每帧刷错误。

### 1.5 缓存与失效条件（性能相关的全部事实）

`CG/lib/client.js:3745-3788`（`UserTextDocument.evaluate/prepare`）：

~~~
evaluate(input, rules) {
    if (this.evaluating) throw new Error("user-text document evaluation cannot be reentrant");
    ...
    const { changed, matchers } = this.prepare(input, rules);
    if (!changed && this.complete) return this.output;   // ← 热路径直接返回缓存
    this.complete = false;
    this.output = alignNodes(this.reconcile(input, matchers), this.output, this.initial);
    this.complete = true; return this.output;
}
prepare(input, rules) {
    let changed = this.rules !== rules;                  // (1) 规则数组引用变化
    if (this.text !== input.text) {                       // (2) 文本变化 → 清空所有查询
        changed = true; this.text = input.text; this.matchers.clear();
        this.initial = ...; this.output = this.initial;
    }
    for (const definition of rules) {
        let matcher = this.matchers.get(definition.id);
        if (matcher === void 0 || matcher.definition !== definition || factsChanged(matcher.reads, input)) {
            matcher = { definition, queries: [], reads: new Map() };  // (3) 规则对象换新 / 读过的 Facts 变了
            this.matchers.set(definition.id, matcher); changed = true;
        }
        ...
    }
    for (const id of this.matchers.keys()) if (!ids.has(id)) this.matchers.delete(id);  // (4) 规则被移除
    this.rules = rules;
}
~~~

- Facts 失效是**按实际读过的字段**比较（`Object.is`，`CG/lib/client.js:3819-3822`）：
  没调用 `context.read(k)` 的字段变化不会失效。
- 查询缓存以 `from` 为 key 的数组（`traversal.added` → `mergeQueries`，
  `CG/lib/client.js:3815, 3872-3889`）；文本变化时整体清空，
  所以**缓存只服务于同一文本的重复渲染**。
- 规则注册/注销 → registry `refresh()` 生成**新数组** → 所有挂载中的文档 `changed=true`
  重算一次（这也是「插件装上后历史消息立即生效、无需刷新」的机制：
  `UserText` 用 `useUserTextRevision((revision) => revision)` 订阅 revision，
  `CG/lib/client.js:4244`）。
- `alignNodes`（`3898-3914`）尽量复用旧节点对象，`equalElements` 相同返回同一数组，
  React 侧可据此跳过重渲染。
- 失败查询的重试条件：`user-text.d.ts:51-57`「failed queries retry when their offset,
  definition, original text, or read Facts change」。
- 组件粒度：每个 UserText 组件一个 document；**会话切换会 remount**
  （renderer 里 strict session 槽按 Session generation 加 key，见 §3.5/§5），
  滚动分页卸载后再挂载 = 新缓存、整条重算一次。

### 1.6 Facts：collapseWhitespace / trimWhitespace

Facts 类型（`CG/lib/types/client/index.d.ts:12-18`）：

~~~
export interface UserTextFacts {
    readonly collapseWhitespace: boolean;
    readonly trimWhitespace: boolean;
}
~~~

调用方传的是 `Readonly<Partial<UserTextFacts>>`（`user-text.d.ts:11-14`），**缺省即关闭**。
两条官方规则只读不写：

- `text.trim-whitespace`，order **1000**（`CG/lib/client.js:4372-4386`）：
  `if (!context.read("trimWhitespace")) return void 0;` 只在 `from === 0` 时吃开头空白，
  否则吃结尾空白 run；返回 `{ id: "text", data: { text: 原切片, display: "" } }`
  → **只产生/替换 text 节点，不会改写业务节点内部**。
- `text.collapse-whitespace`，order **1010**（`CG/lib/client.js:4358-4370`）：
  把一段空白 run 的 `display` 换成 `" "`（源文本与坐标不变）。
- 语义边界（`CG/lib/types/client/index.d.ts:15-17` 注释）：
  「Remove display whitespace **only at the document's outer edges, without crossing business nodes**」。
- 因此：**整段被一个业务节点覆盖时，首尾空白保留在该业务节点 span 内、不会被 trim**
  ——因为游标直接跳过该节点，trim 规则只会被以 `from >= 该节点 end` 或更早的 `from` 调用；
  同向证明见 §2（order 100 < 1000 时 start 0 平手我赢）。
- 聊天记录（durable 用户气泡）**不传这两个 flag**（见 §5：`EMPTY_TEXT_FACTS = {}`），
  所以气泡里的换行/空白完全原样保留；只有 QueueDock 预览传
  `{collapseWhitespace:true, trimWhitespace:true}`（`CG/lib/client.js:19538-19541`）。
- 空白规则读的 Facts 不是「谁渲染」决定的，是 Factory 调用方传的；
  我们的规则**不需要读任何 Facts**（不读 → 任何 facts 变化都不会使我的查询失效）。

---

## 2. 现有规则清单与 order=100 评估

已安装包里所有 `userText.register`（grep 全包 client.js）：

| rule id | order | 文件:行 | 作用域/形态 |
| --- | --- | --- | --- |
| `quote` | **-10** | `$G/dsh-message-quotes/lib/client.js:94-97` | Markdown blockquote 行区间 → quote 节点 |
| `secret` | **0** | `$G/dsh-client-ui-secret-mask/lib/client.js:644-650` | 凭据扫描（任意位置），渲染 **** |
| `session` | **10** | `CG/lib/client.js:4309-4343` | `@[label](dsh-session:…)` wire 形式或 Facts.sessionLabels 裸 label |
| `skill` | **20** | `SK/lib/client.js:288-309` | `(?<!\S)\/([\w-]+)(?!\S)` 且 Facts.skillNames 命中 |
| `command` | **20** | `$G/dsh-client-ui-goal/lib/client.js:499-505` | Facts.commands 里确认过的 /cmd 起始 token |
| `file` | **30** | `$G/dsh-client-ui-reference/lib/client.js:97-107` | `@path` / `@"path"` |
| `folder` | **30** | `$G/dsh-client-ui-reference/lib/client.js:109-120` | 尾斜杠目录 |
| `text.trim-whitespace` | **1000** | `CG/lib/client.js:4372` | 见 §1.6 |
| `text.collapse-whitespace` | **1010** | `CG/lib/client.js:4358` | 见 §1.6 |

**design.md 建议 order=100 的裁决结论**：

1. **不会与任何现有 order 冲突**；同 order 也合法（同 order 只是按 id 排序），
   100 目前无人使用，且唯一 key 的 keyed 渲染器与 key 绑定而不是 order，所以注册不会抛错。
2. **它确实落在「引用类规则（<=30）之后、空白规则（1000/1010）之前」**，
   因此 start=0 平手时：先被 quote/secret/session/skill/command/file/folder 抢走，
   我拿不到 0 起点；而空白规则抢不到。
3. **但「防吞引用」这条理由只对 offset 0 成立**：赢家只看 `start`，
   一条多行消息即使第一个引用在 offset 30，我的 `start=0` 候选**照样赢**、整段折叠、
   引用 chip 不显示（这正是 design.md C5 接受的行为）。
4. **order=100 的真实副作用**：若消息**恰好以**某条官方规则可命中的 token 开头
   （典型：`> ` 引用块开头、`@[x](dsh-session:…)` 开头、`/skill` 开头、`@path` 开头），
   那条规则拿 0 起点，我的规则随后被以 `from>0` 调用，**不能折叠**（除非违反 §1.2 约束）。
   想要「任何多行都折叠」必须把 order 放到 **< -10**（如 -20），代价是吃掉
   quote 展示与 secret 遮蔽（展开时明文泄露凭据）。
   → 结论：**100 安全可行，接受「以引用/引用块开头的多行消息不折叠」这一边角**；
   该边界写进验证清单。

---

## 3. keyed 渲染器 `conversation.user.text.node` 契约

### 3.1 Factory / Slot 声明（官方口径）

`CG/lib/types/client/contract/slots.d.ts:182-219`（对 `@deepseek-ai/dsh-client-ui-slots` 的
declaration merge）：

~~~
'conversation.user.text': {
    scope: 'session';
    props: UserTextInput;
    inject: UserTextInjected;
    children: {
        'conversation.user.text.node': { kind: 'keyed'; scope: 'session'; inline: true; };
    };
};
...
'conversation.user.text.node': {
    kind: 'keyed';
    scope: 'session';
    inline: true;
    owner: UserTextNodeOwnerProps;                       // { raw: string; interactive: boolean }
    keyProps: { [Id in UserTextId]: { node: UserTextNode<Id> } };
};
~~~

`UserTextInput` / owner props（同文件 154-176）：

~~~
export interface UserTextInput extends UserTextDocumentInput {
    readonly interactive?: boolean;   // Enable renderer-owned reference actions
    readonly ellipsis?: boolean;      // CSS single-line overflow ellipsis without shortening source text
}
export interface UserTextNodeOwnerProps { readonly raw: string; readonly interactive: boolean; }
export type UserTextNodeProps<Id extends UserTextId = UserTextId> = PropsRuntime<'conversation.user.text.node', Id>;
~~~

**`inline: true` 的运行期含义**（`RD/lib/client.js:1117-1131`）：
outlet 锚点是 `<span data-slot=... style="display:contents">`，`SlotErrorBoundary`
的 crash face 也是同一 `Anchor`（`631-645`）；非 inline 才是 `<div>`。

### 3.2 register / inject（运行期服务）

`RD/lib/types/client/registry.d.ts:68-111`：

~~~
readonly register: SlotCore['register'];
inject(key: keyof SlotMap & string, callback: () => SlotInjectionEffect): () => void;
// SlotInjectionEffect = (() => void) | Iterable<() => void, void, void>
~~~

- `register` 是**原型方法**（注释 78-84）：cordis service proxy 把 `this.ctx` 绑成
  **调用方 ctx**，所以注册生命周期归调用方 fiber（插件卸载自动摘除渲染器）。
- `inject`：声明还不存在时等待；声明出现时同步跑回调；声明塌陷时执行 dispose
  （注释 96-110）。**必须用 inject 包住 register**：`conversation.user.text.node`
  由 factory `conversation.user.text` 的 children 声明，早于官方 factory 注册就
  `register` 会抛 `slot "conversation.user.text.node" is not declared ...`
  （`SLOTS/npm lib/index.js:163-166`）。
- keyed 同 `key` + 同 `priority` 再注册会抛（`SLOTS/npm lib/index.js:175-179`）；
  **不同 key 之间无冲突**，`priority` 只是同 key 的遮蔽位（官方一律 `priority: 100`）。

### 3.3 key 与 rule id 的对应（唯一且强制）

`CG/lib/client.js:4264-4273`（`UserText` 渲染体）：

~~~
const raw = text.slice(node.start, node.end);
return jsx(react.Fragment, { children: renderSlot("conversation.user.text.node",
    { node, raw, interactive }, {
        entryKey: node.id,                                  // ← 用节点 id 选 keyed 条目
        fallback: jsx(UserTextRun, { text: node.id === "text" ? node.data.display ?? raw : raw })
    }) }, node.id + ":" + node.start);
~~~

- 所以**渲染器注册的 `key` 必须 === 规则返回的 `node.id`**
  （本插件建议 id/key 都用 `paste-fold`）。
- 找不到 keyed 条目时用 `fallback`：未匹配到我们的渲染器 → 原样显示 `raw`（纯文本）。
  渲染器注册成功但崩溃 → `SlotErrorBoundary` 捕获并 `reportEntryError`，
  keyed 属「shadowing kind」会 **abdicate**（`RD/lib/client.js:1136-1141、631-646`），
  之后该 cell 的 fallback 生效（即退回纯文本），**直到插件重载**（abdication 是全局、per-entry）。
- 渲染器名次选择：`host.entriesOfSlot(slotKey).find((e) => e.options.key === opts?.entryKey)`
  （`RD/lib/client.js:1178-1181`）。

### 3.4 渲染器收到的**完整 props**

由 `RD/lib/client.js:736-767`（`standardKit`）+ `773-817`（`ContextualEntry/renderEntry`）+
`SLOTS/npm lib/types/index.d.ts:226`（`PropsRuntime`）确定，合并顺序为
`kit(standard+renderFactorySlot) → inject face → slot 级 inject → ownerProps`，
**ownerProps 最后覆盖**。对 `conversation.user.text.node`（session scope，未声明 locale）：

~~~
type Props = {
  // ownerProps（renderSlot 站点传入）
  raw: string; interactive: boolean;
  // keyProps（node.id 选中）
  node: UserTextNode<'paste-fold'>;                 // { id, start, end, data }
  // 我们自己声明在 register options.inject 的业务面，参数是 sessionId
  ...inject(sessionId): 自定义字段（如 t / 回调）
  // PropsRenderFactories（永远有）
  renderFactorySlot: RenderFactorySlot;
  // ScopeStandardProps = SessionStandardProps & GlobalStandardProps（declaration merge）
  useSession, sessionId, useProjection, useAccess,          // $G/dsh-client-ui-session/lib/types/client/index.d.ts:80-88
  useConversation, useInput, inputActions,                   // CG/lib/types/client/contract/slots.d.ts:481-488
  useSessions, useSessionStatus, useSessionRetainInfo, useSessionAccess,  // ui-session index.d.ts:72-79
  useWorkspaces, useWorkspaceAccess,                         // $G/dsh-client-ui-workspace/lib/types/client/index.d.ts:10-16
  usePanelInfo,                                              // $G/dsh-client-ui-layout/lib/types/client/index.d.ts:29-33
  useContextMenu,                                            // $G/dsh-client-ui-context-menu/lib/types/client/index.d.ts:14-17
  useRemoteAccess, useResource,                              // remote-access / resources 的 merge
  // 没有 locale 声明 => 没有 t；没有 children 声明 => 没有 renderSlot/renderSlotChain
}
~~~

`inject` 的参数矩阵（`SLOTS/npm lib/types/index.d.ts:487`）：
session scope → `[sessionId]`（有 store 时追加 `actions`）。官方 file 渲染器就是这样拿
`sessionId` 的（`$G/dsh-client-ui-reference/lib/client.js:410-424`）。

### 3.5 locale 是否必需（design.md 待实测点 1）→ **不必需，声明才有 t**

- 只有 `register({ locale: NS })` 时框架才注入 `t`，且必须有已安装 locale face，
  否则 render 时抛 `SlotAssemblyError`
  （`RD/lib/client.js:742-746`；`SLOTS/npm lib/types/index.d.ts:608-614`）。
- 不声明 ⇒ props 里**没有** `t`；官方 `text`/`session` 两条内建 keyed 条目就没声明 locale
  （`CG/lib/client.js:22576-22587`），/skill 的 `skill` 条目也没声明（`SK/lib/client.js:544-552`）。
- 若要 i18n：两种已验证写法
  1) 声明 `locale: NS` + `ctx.locale.register(NS, {zh,en,…})`（官方 file/reference 写法，
     `$G/dsh-client-ui-reference/lib/client.js:410-424`），props 拿 `t`；
  2) 不声明 locale，apply 闭包里 `const t = ctx.locale.bind(NS)` 再通过 `inject` 或模块闭包传
     （zotero 范例：`src/client/context-card.tsx:442-446, 654`）。

### 3.6 官方注册原文（可直接照抄，/skill 版）

`SK/lib/client.js:544-552`：

~~~
ctx.slots.inject("conversation.user.text.node", () => ctx.slots.register({
    name: "conversation.user.text.node",
    key: "skill",
    priority: 100,
    inject: (sessionId) => ({ openSkill: (name) => {
        if (sessions.scope(sessionId) === void 0) return;
        source.openReference({ sessionId }, { ref: "/" + name });
    } })
}, SkillReference));
~~~

多条目 + generator 写法（`$G/dsh-client-ui-reference/lib/client.js:408-430`）：

~~~
ctx.slots.inject("conversation.user.text.node", function* () {
    yield ctx.slots.register({ name: "conversation.user.text.node", key: "file", priority: 100, locale: NS,
        inject: (sessionId) => ({ resolveFilePath: ..., openFile: ... }) }, FileReference);
    yield ctx.slots.register({ name: "conversation.user.text.node", key: "folder", priority: 100 }, FolderReference);
});
~~~

内建 fallback 渲染器（`CG/lib/client.js:22576-22587`）：

~~~
slots.inject("conversation.user.text.node", function* () {
    yield slots.register({ name: "conversation.user.text.node", key: "text", priority: 100 }, PlainUserText);
    yield slots.register({ name: "conversation.user.text.node", key: "session", priority: 100 }, SessionReference);
});
~~~

---

## 4. 官方 SkillReference / ReferenceChip（chip 的 DOM/样式/交互写法）

### 4.1 SkillReference（`SK/lib/client.js:269-285`；类型 `SK/lib/types/client/SkillReference.d.ts:1-18`）

~~~
function SkillReference({ node, raw, interactive, openSkill }) {
    return jsx(ReferenceChip, {
        appearance: "skill",
        label: "/" + node.data.name,
        title: raw,
        ...interactive ? { onActivate: () => { openSkill(node.data.name); } } : {}
    });
}
~~~

- **interactive 处理**：仅当 `interactive === true` 传 `onActivate`；否则纯展示
  （注释：「previews omit activation even when the entry has an injected action」）。
- 没有截断/ellipsis 逻辑：label 是短 token，宽窄交给 CSS（见 4.2，`display:inline` +
  `overflow-wrap:anywhere` + `max-width:100%`，**没有** 240px、**没有** nowrap/ellipsis）。
- Session chip 同款（`CG/lib/client.js:4299-4305`）：`appearance:"session"`、
  `label`、`title: raw`，不传 onActivate。

### 4.2 ReferenceChip 实现（`PRIM/npm lib/index.js:5597-5641`）

~~~
function ReferenceChip({ appearance, label, title, onActivate, contextMenuProps }) {
    const slash = appearance === "skill" || appearance === "command";
    const contents = jsxs(Fragment, { children: [!slash && jsx(ReferenceIconRegular, {kind: appearance, size: 16, className: css$27.refIcon}), label] });
    const className = clsx(css$27.refChip, slash && css$27.slashChip);
    return onActivate === void 0 ? jsx("span", { ...contextMenuProps, className, "data-ref-chip": appearance, title, children: contents })
    : jsx("button", {
        type: "button", ...contextMenuProps,
        className: clsx(className, markdownCss.fileMention),
        "data-ref-chip": appearance, title,
        onClick: (event) => {
            if (event.detail > 1 || event.detail !== 0 && event.currentTarget.ownerDocument.getSelection()?.isCollapsed === false) return;
            onActivate();
        },
        children: contents
    });
}
~~~

要点：
- **非交互 = `<span data-ref-chip>`；交互 = `<button type="button">`**，且带
  「双击/有选区不激活」守卫（保文本选择/复制）。
- 样式（`PRIM/npm lib/user-text.module.css:11-24`）：

~~~
.refChip {
  display: inline;            /* 注释明确：NOT inline-flex，躲开 icon 基线问题 */
  max-width: 100%;
  margin: 0 2px;
  color: var(--dsw-alias-state-business-primary); font-weight: 500;
  white-space: inherit;       /* 空白策略交给消费方（气泡 pre-wrap / 队列 nowrap） */
  overflow-wrap: anywhere;
  text-align: inherit;
}
.slashChip { font-family: var(--dsw-font-markdown-code-font-family); }
.refIcon  { width:1em; height:1em; margin-right:4px; vertical-align:-0.125em; }
~~~

- 容器注释（同文件 1-4）：「Inline projection of sent user text: ... nothing here is block.
  White-space policy stays with the consumer: the bubble wraps with pre-wrap, the queue
  preview keeps its single nowrap/ellipsis line.」→ **官方 chip 全部是 inline 盒子**。
- 气泡（`PRIM/npm lib/UserMessageBubble.module.css:1-11`）：`max-width:100%; padding:10px 16px;
  white-space: pre-wrap; word-break: break-word;`；组件把其余 native props 透传到 `<div>`
  （`PRIM/npm lib/index.js:82-87`），所以 `data-message-bubble` /
  `data-text-interaction-source` 落在气泡 div 上。
- design.md 里「官方单行 chip（max-width 240px，nowrap+ellipsis）」说的是 **composer 的
  Lexical chip**（`CG/lib/client.js` 内联 CSS：`.yAWgPa_chip{max-width:240px; user-select:none;
  ...; display:inline-flex}`），**不是**聊天记录 chip。两个实现不要混用。

### 4.3 「避免 inline 容器嵌块级元素」的官方做法

- 内联业务节点一律输出 inline 元素（span/button），或 **Fragment + portal**：
  FileReference 返回 `[ReferenceChip, interactive && failedPath && jsx(Modal, ...)]`
  —— Modal 自己 portal 到 body（`$G/dsh-client-ui-reference/lib/client.js:16-66`）。
- zotero 卡片：`inline-flex` 的 `<span class=dshZotCtxCard tabIndex={0}>` +
  `createPortal(..., document.body)` 的 fixed hover 层
  （`zoteroplugin-dsh/src/client/context-card.tsx:252-301, 513-549`）
  ——同样没有在 inline 锚点里塞 block。
- `inline:true` 的 slot 锚点是 `<span style="display:contents">`，**DOM 上仍是 span**；
  放 `<div>` 属非法嵌套（浏览器容忍但布局/校验都别扭）。用 span 加 `display:block` 是合法替代。

---

## 5. 用户消息渲染链路（逐跳，含 showBubble / ellipsis / interactive）

1. **节点数据**：`CH/lib/client.js:11950-11992` `messageDefinition`：
   `event.type === "user/message"` → `{ kind:"user", messageId, seq, time,
   content: event.data.content, source: event.data.source }`。
2. **Chat Node 槽**：`conversation.chat.node` 是 keyed/session 槽
   （`CH/lib/types/client/contract/slots.d.ts:372-380`）；`key:"user"` 的渲染器由官方注册，
   带 `locale: NS` 与 `children: { "conversation.chat.user.before": {kind:"chain", scope:"session"} }`
   （`CH/lib/client.js:9240-9248`），组件 `UserMessageNodeView`。
3. **UserMessageNodeView**（`CH/lib/client.js:6268-6288`）：`interactive: true`；
   从 `node.data` 取 `referenceLabels` / `skillNames`（projection 注入，见 §6）；
   `actions: (text) => <MessageIconActions text={text} .../>`（复制/引用按钮用**全文**）。
4. **UserStyleBubble**（`CH/lib/client.js:6157-6196`）：把 content 拆成
   `{text, attachments, extraBlocks}`（`contentParts`，`6009-6032`：`texts.join("")`），
   组装 `facts = { ...inputFacts, sessionLabels?, skillNames? }`（`6169-6177`，
   `inputFacts` 默认 `EMPTY_TEXT_FACTS = {}`，`6009`），再
   `renderFactorySlot("conversation.chat.user.content", { content: prepared, loadImage, facts, interactive })`
   （`6188-6193`），最后 `actions?.(prepared.text)`（`6194`）。
   `PendingSubmissionBubble`（`6228-6260`）/`PendingSteeringBubble`（`6204-6219`）
   复用同一气泡，`interactive` 缺省 = false。
5. **Factory `conversation.chat.user.content`**（注册处 `CH/lib/client.js:15384`）→ 官方 `UserContent`
   （`CH/lib/client.js:9350-9413`）：

~~~
const showBubble = text !== "" || extraBlocks.length > 0;          // :9363
...
showBubble && jsxs(UserMessageBubble, {
    "data-message-bubble": "",
    "data-text-interaction-source": "",                             // :9393-9395
    children: [renderFactorySlot("conversation.user.text", {
        text, facts, interactive, ellipsis                            // :9396-9400
    }), extraBlocks.map(...)]
})
~~~

   → **design.md 引用的 showBubble = text !== '' 在 CH/lib/client.js:9363，
   实际还多一个 || extraBlocks.length > 0；data 属性在 9394-9395。**
6. **Factory `conversation.user.text`**（注册 `CG/lib/client.js:22557-22575`）→ `UserText` →
   逐节点 `renderSlot("conversation.user.text.node", {node, raw, interactive})`（§3.3）。

**`ellipsis` / `interactive` 的取值来源**：

| 场景 | 调用点 | text 来源 | facts | interactive | ellipsis |
| --- | --- | --- | --- | --- | --- |
| 已发送用户气泡 | CH:9396 | content text blocks join | {sessionLabels?, skillNames?}（无空白 flag） | **true**（CH:6274） | false |
| 待发提交回声气泡 | CH:9396（同 UserContent） | submission.text（6232-6235） | 无 | false | false |
| pending steering 气泡 | 同上 | content | 无 | false | false |
| QueueDock 队列行预览 | CG:19757-19762 | content text join | QUEUE_TEXT_FACTS（CG:19538-19541，两 flag=true） | **false** | **true** |
| QueueDock 待发预览 | CG:19879-19884 | submission.text | 同上 | false | true |
| /goal 命令回显气泡 | $G/dsh-client-ui-goal/lib/client.js:459-476 | node.data.text | {commands: GOAL_COMMANDS} | false | false |

`ellipsis=true` 时 `UserText` 外层换成
`HoverCardGroup as="span" className="BNl2La_ellipsis"`
（CSS：`text-overflow:ellipsis; white-space:nowrap; min-width:0; max-width:100%;
display:block; overflow:hidden`），非 ellipsis 是 `display:contents`
（`CG/lib/client.js:4221, 4280-4284`）。
**注意：`ellipsis` 不会传给子节点渲染器**（`renderSlot` 只传 node/raw/interactive），
所以渲染器无法区分自己在气泡还是队列预览里 → 必须靠 `interactive=false` 保持惰性。

**同一渲染器被复用的结论**：上述 6 个场景共用我们的 keyed 渲染器；其中只有
「已发送用户气泡」`interactive=true`。所以渲染器必须：
- 折叠态（interactive=false）：纯展示、零副作用（不能有按钮焦点环、不能撑高、不能溢出）；
- 展开能力只在 `interactive===true` 时提供（与 SkillReference/FileReference 官方约定一致）。

**会话/滚动生命周期**：strict session 槽按 Session generation 加 key
（`RD/lib/client.js:1108、987-993` `sessionGenerationKeyOf(binding)`），切会话会 remount；
滚动分页卸载重挂同样 remount。→ 组件内 `useState` 展开态**天然不入档、切会话自动折叠**
（design.md 第 3 条成立，无需额外清理）。

---

## 6. 用户消息文本数据来源（是否纯文本 / 换行 / 引用形态）

1. **不是 Markdown**：`UserText` 只把未匹配片段渲染为
   `UserTextRun`（`<span class=plainRun>{text}</span>`，`PRIM/npm lib/index.js:5598-5607`），
   无 markdown 解析；业务节点是 chip（session/skill/file/folder/quote/secret）。
2. **文本 = `user/message` 事件的 content 文本块逐块拼起来**：
   `contentParts` 的 `texts.join("")`（`CH/lib/client.js:6016-6028`）；记录类型
   `UserMessageNode.content: readonly ContentBlock[]`
   （`CG/lib/types/client/contract/records.d.ts:46-55`）。
   非 text 块（image/file/其他）进 `attachments`/`extraBlocks`，**不参与 text**。
3. **换行符原样保留**：text 块是普通 string，没有归一化；气泡 CSS `white-space: pre-wrap`
   （`PRIM/npm lib/UserMessageBubble.module.css:9`）→ 多行消息在气泡里就是多行。
   `UserText` 的空白规则在气泡侧因 facts 为空而**全部失效**
   （`context.read(undefined)` → return），所以文本连首尾空白都不会被裁。
4. **引用在文本里的形态**（全是「字面 token + 规则投影成 chip」，不是结构化附件）：
   - session 引用：draft 的 `ref` 就是 `@[label](dsh-session:<base64url>)`；
     `codec.serialize(ref) = ref`、`clipboardText(ref)=ref`
     （`$G/dsh-client-ui-reference/lib/client.js:497-503`，mention 生成器
     `$G/dsh-session-reference/lib/index.js:310-313`）。因此**已发送文本里可能带 wire 形式**
     `@[label](dsh-session:…)`；session 规则的 wire 正则正是
     `/@\[([^\]\n]+)\]\(dsh-session:[^)\s]+\)/uy`（`CG/lib/client.js:4315`）
     （另有服务端规范化把 wire 变 `@label` 用于模型上下文：
     `$G/dsh-session-reference/lib/index.js:324-336` —— 那是 host 侧，不影响转录文本）。
   - 文件/目录：字面 `@path` / `@"含 空格 path"`（`formatFileMention`；
     `$G/dsh-client-ui-reference/lib/client.js:97-120` 的正则 `(?<!\S)(@"[^"\n]+"|@[^\s]+)`）。
   - `/skill`：**纯文本** `/name`（skill source `onPick⟧ 返回 `{ text: "/" + name + " " }`，
     `SK/lib/client.js:540-542`），命中与否取决于 Facts.skillNames；
     skillNames 由 chat 侧 `SkillNameProjector` 从「紧随消息之后、本 step 的
     `skill-invocation` context 事件」批量投影（`CH/lib/client.js:11040-11140`，
     `withSkillNames` 在 `11026-11039`）。
   - sessionLabels 同理来自 `ReferenceLabelProjector`（`CH/lib/client.js:10956-11025`）。
   → 结论：聊天记录 text = **纯文本（可含换行）+ 行内引用 token 的字面拼写**；
     chip 是渲染层对 token 的投影，不存在结构化 child；同一消息的 facts 由 session 事件另行投影。
5. 判定「是否粘贴」：**转录数据里没有该标记**（只有 content/source，
   `records.d.ts:46-55`），气泡侧只能按行数启发式（design.md 已知限制成立）。

---

## 7. 结论：portal / inline-block / 点击展开 / 选中复制

### 7.1 必须 portal 吗？→ **不必**（就地展开可行）；但**必须注意盒模型**

- 槽锚点是 `<span style="display:contents">`（`RD/lib/client.js:1123-1127`），
  crash face 也是 span（`643`）。所以渲染器**应返回 inline 级元素**：
  - 折叠态：`<span>`（纯展示）或 `<button type="button">`（可点击）；
  - 展开态：`<span style="display:block; white-space:pre-wrap">原文</span>`
    （span 里放 display:block 合法；气泡 `pre-wrap` 会继承，换行自然保留；
    整条消息都被我们覆盖，前面没有兄弟 inline 文本，不会把别人的行断开）。
  - **不要用 `<div>`**：DOM 上会成为 span 的子节点（非法嵌套），且官方明确
    chip 层「nothing here is block」。
- 需要 portal 的唯一场景是「浮层要逃出滚动/裁剪容器」（官方先例：
  FileReference 的失败 Modal、zotero 的 fixed hover、以及所有 slot 注释里
  「fixed overlays must portal to the document body」）。**就地展开不需要 portal**；
  若产品改成「点开浮层」才用 `createPortal`。
- 布局尺寸：气泡 `max-width:100%`、`padding:10px 16px`、`white-space:pre-wrap`、
  `word-break:break-word`（`PRIM/npm lib/UserMessageBubble.module.css:1-11`）；
  外层 `userStack` 有 `max-width: min(calc(chat-width*.702), 82%)`
  （chat 内联 CSS `.Sixlwa_userStack{...max-width:min(calc(var(--dsh-chat-content-width,748px) * .702), 82%)...}`），
  气泡自身不设 overflow，展开长文本只会让气泡变高。

### 7.2 点击展开的可行写法（含选中/复制行为）

- **折叠态用 button**（学 ReferenceChip 的交互态）：
  - 好处：`<button>` 被官方文本投影/右键手势排除
    （`CH/lib/client.js:652-656` `excluded()` 对 BUTTON 返回 true；
    `1037` 的 contextmenu 直接 `closest("... button ...")` 返回）→ 不会出现
    「选中『N 行』→ 弹出『引用文本』把胶囊文字插进输入框」的怪行为；
  - 需要在 onClick 里复制 ReferenceChip 的守卫：
    `if (event.detail > 1 || event.detail !== 0 && document.getSelection()?.isCollapsed === false) return;`
    （`PRIM/npm lib/index.js:5635-5638`），避免拖选误触。
- **展开态用 span 原文**：此时 `data-text-interaction-source`（气泡 div）下的文本可正常
  拖选/复制；引用选择手势（`$G/dsh-message-quotes/lib/client.js:169-175`：
  `trigger==="selection"` + `readText()` 非空 → `request.open()`）会作用在展开原文上
  （引用到输入框/复制都是原文，符合预期）。
  若要「再点收起」，收起热区放在原文容器上会破坏选择，建议：
  在展开块尾部/头部放一个小号 `button`（或复用同一 button 包裹标签行），
  或对原文容器用 `onClick` 时加与 ReferenceChip 相同的「有选区不触发」守卫。
- **选中/复制限制（继承 design.md）**：
  - 消息操作按钮的复制走 `actions(prepared.text)`（`CH/lib/client.js:6194`），拿到**全文**；
  - 用户手动拖选折叠态按钮：DOM 选区里没有可投影文本 → 官方 `selectedText` 为空
    （`CH/lib/client.js:790-798` 用 `projectedFragment`，`excluded()` 排掉 BUTTON），
    所以「选中折叠胶囊 → 复制」得到的东西不确定/为空；design.md 已接受该限制；
  - 折叠态的标签会进入 DOM 的 `textContent`，但不在官方的投影文本里
    （button 被 exclude）——这反而是好事。
- **与 `data-text-interaction-source` 选区手势冲突**：交互 root 在 `pointerdown` 时只
  `dismiss()`、**不 preventDefault**（`CH/lib/client.js:999-1011`），我们的 click 照常触发；
  唯一实质影响是「点胶囊会关掉已打开的选择浮层」，符合直觉。→ design.md 待实测点 3
  在「就地展开」方案下静态可判定为**不冲突**（浮层方案才需要再验证）。

---

## 8. design.md 逐条核对

### 8.1 聊天记录方案三条

1. 「注册 `UserTextRule`（id `paste-fold`，order 100）」→ **可行**，见 §2 结论：
   合法、不冲突、不与空白规则抢；代价是「以引用/引用块开头的多行消息不折叠」。
   「返回覆盖全文的节点」须满足 §1.2，并且 **`from !== 0` 必须返回 undefined**。
2. 「keyed slot `conversation.user.text.node` 注册 key=`paste-fold`」→ **正确**；
   必须用 `ctx.slots.inject(...)` 包裹（声明由官方 factory 提供），
   key 必须等于 rule id（`entryKey: node.id`）。「默认单行 chip、点击就地展开、
   `white-space: pre-wrap`、避免块级嵌 span」→ 见 §7；展开态的 `pre-wrap` 可从气泡继承。
   「展开状态为组件本地 state，不入档」→ 成立（session generation remount，§5 末）。
3. 「纯渲染层行为，host 消息文本不变」→ 成立：规则只读 text，不 mutate
   （`user-text.d.ts:41` 明确禁止修改 text/Facts）；渲染器只读 props。

### 8.2 待实测点 1（locale）→ **静态可确认：不需要 t**
不传 `locale` 就没有 `t`；官方 text/session/skill 三处注册都不声明 locale（§3.5）。
若后续想 i18n 再声明；声明后框架强制要求 locale face，否则 render 抛 SlotAssemblyError。

### 8.3 待实测点 2（showBubble 是否保持）→ **逻辑可静态确认；像素形态需真机**
- `showBubble = text !== "" || extraBlocks.length > 0`（`CH/lib/client.js:9363`），
  规则不改 `text`，所以外壳判定不变、气泡照常渲染；`data-message-bubble` /
  `data-text-interaction-source` 属性不变（`9394-9395`）。
- 但「不变形」取决于我们返回的盒子：返回 inline（span/button）时与官方 chip 同层流；
  返回 block 会强制独占一行/撑高。**这条只能由实现 + 真机截图确认**。

### 8.4 待实测点 4（数万字符下 evaluator 缓存性能）→ **机制可静态确认，数字需实测**
- 热路径：文本/规则/Facts 不变时 `evaluate` 直接返回缓存（§1.5），**每帧 O(1)**。
- 文本变化/首次挂载：每个规则在 `cursor=0` 至多调用一次 + 每个游标一次；
  我们的规则只在 `from===0` 做一次 O(n) 换行计数，`from>0` O(1) 返回，
  相比现有 `secret`（全篇凭据扫描）/`session`（全篇 @ 扫描）/空白规则不增加数量级。
- 风险点：长文本下每次挂载（滚动分页、切会话）都会重建 document（无跨挂载缓存）；
  `prepare` 的 `this.text !== input.text` 是整串比较（V8 通常先比长度/指针，风险低）。
  **真实耗时需在 App 里用数万字符消息实测（DevTools performance）**。

---

## 9. 实现清单（精确到可直接落码）

### 9.1 类型增补（必做，否则 typecheck 失败）

~~~
// src/client/user-text.ts（或独立 d.ts）
import type { UserTextRule } from '@deepseek-ai/dsh-client-ui-conversation/client'
declare module '@deepseek-ai/dsh-client-ui-conversation/client' {
  interface UserTextDataMap {
    /** 一条被折叠的多行用户文本；行数已按「末尾空行不计」归一。 */
    'paste-fold': { readonly lines: number }
  }
}
export const pasteFoldRule: UserTextRule<'paste-fold'>
~~~

理由：`UserTextId = Extract<keyof UserTextDataMap, string>`
（`user-text.d.ts:4`），keyed slot 的 `keyProps` 是 `[Id in UserTextId]`
（`CG/lib/types/client/contract/slots.d.ts:214-218`）→ 不 merge 则
`key:'paste-fold'` 与 `node.data.lines` 都过不了类型检查（运行时则不管）。

### 9.2 规则

~~~
const rule: UserTextRule<'paste-fold'> = {
  id: 'paste-fold',
  order: 100,                       // 见 §2；如要「任何多行都折叠」改 < -10 并接受副作用
  match(text, from) {
    if (from !== 0) return undefined            // ← 硬要求（§1.2 / 坑 1）
    const lines = countLines(text)              // O(n)，忽略末尾空白行
    if (lines < 2) return undefined
    return { id: 'paste-fold', start: 0, end: text.length, data: { lines } }
  }
}
~~~

- `countLines`：先去掉末尾空白（`/[ \t\r\n]+$/u`），再
  `1 + 清洗后文本中 /\r\n?|\n/u 的个数`；空串/单行 → 1 → 不折叠。
- `end` 用 `text.length`（覆盖末尾换行，避免尾随 text 节点在 pre-wrap 下多一行空白）。
- 不读 Facts（缓存最省）。
- 生命周期：`ctx.effect(() => ctx.uiConversation.userText.register(rule))`
  （§1.1：必须自己挂 fiber）。

### 9.3 keyed 渲染器

~~~
ctx.slots.inject('conversation.user.text.node', () => ctx.slots.register({
  name: 'conversation.user.text.node',
  key: 'paste-fold',        // === rule.id
  priority: 100,            // 与官方一致；唯一 key，不会同 key 冲突
  // locale 可选；不声明则没有 t。若要 t：locale: 'pasteboot' + ctx.locale.register(...)
  inject: () => ({ t }),    // 或在 apply 闭包 capture；参数仅在声明 store 时有 actions
}, PasteFold))

function PasteFold({ node, raw, interactive, t }) {
  const lines = typeof node?.data?.lines === 'number' && node.data.lines >= 2 ? node.data.lines : null
  if (lines === null) return <span>{raw}</span>                 // 数据异常→原文兜底，绝不抛
  if (!interactive) return <span className={chip}>{t('fold.lines', { n: lines })}</span>  // 队列/回声/命令气泡
  const [open, setOpen] = useState(false)
  return open
    ? <span className={expanded} style={{ display: 'block', whiteSpace: 'pre-wrap' }}>{raw}</span>
    : <button type="button" className={chip}
              onClick={(e) => { if (e.detail > 1 || (e.detail !== 0 && document.getSelection()?.isCollapsed === false)) return; setOpen(true) }}>…</button>
}
~~~

- 折叠态 box 约束：`display:inline`（或 inline-block 且单行 nowrap）、
  `max-width:100%`、`white-space:nowrap`、`vertical-align:baseline`；
  颜色/圆角/字号全部走 `--dsw-alias-*` / `--dsh-content-font-*` 主题变量。
- 展开态用 `<span style="display:block">`（不要 div）；需要 `pre-wrap`（或靠气泡继承）。
- 渲染器必须 total（任何 data/浏览器环境都返回 React 元素，不抛）——
  抛错会让该 keyed entry abdicate，所有消息的折叠集体退化成本地全文（§3.3）。

### 9.4 注册顺序（与加载顺序无关，但推荐）

1. `apply` 里先 `ctx.effect(() => ctx.locale.register(NS, dicts))`（如果做 i18n）；
2. `ctx.effect(() => ctx.uiConversation.userText.register(rule))`；
3. `ctx.slots.inject('conversation.user.text.node', () => ctx.slots.register(...))`；
4. （样式）用 `document.createElement('style')` + `data-plugin-css` 去重（官方模式，
   `SK/lib/client.js:68-77`；或按脚手架既有方式）。

`dsh.client.inject` 必须包含 `slots`、`uiConversation`（以及 `locale` 若用 t），
否则 `apply` 时服务未就绪（inject 数组范例见 `SK/lib/client.js:404-415`）。

---

## 10. 坑与风险

1. **`from !== 0` 必须返回 undefined**。否则：同 start 平手被官方规则抢走后，
   我们会在下一次调用返回 `start=0 < from` 的候选 → `validateCandidate` 抛错 →
   整条消息降级纯文本 + 控制台刷 `UserTextTransformError`（§1.4）。
2. **order 只解决同 start 平手**：offset>0 的引用挡不住整段折叠（这是设计接受的 C5，
   但别在文档里写成「不会吞引用」）。以引用/引用块开头的消息**不会折叠**（§2.4）。
3. **规则 disposer 必须自己接到插件 fiber**：registry 的 effect 绑在 ui-conversation 的
   fiber 上，官方包都没接；不接 → 停用插件后规则残留（虽然会有 fallback 兜底，
   但「恢复官方行为」的验收 D1 不成立）。
4. **不要在渲染器里读 `ellipsis`**：子节点只收到 `{node, raw, interactive}`
   （`CG/lib/client.js:4266-4270`）；队列预览靠 `interactive=false` 保持惰性。
5. **`<button>` vs `<span role=button>`**：button 会被官方文本投影排除
   （`CH/lib/client.js:652-656`）→ 不会把「N 行」当可引用文本；
   span 可被选中复制（但会触发「引用文本」手势）。展开原文要用 span 才能拖选。
6. **secret-mask 会被折叠绕过**：官方 `secret` 规则（order 0）把凭据显示成 `****`；
   我们整段覆盖后展开是原文 → **展开态会明文显示密钥**。拿不到官方 `SecretText`
   的遮蔽逻辑（它是另一个 keyed 渲染器私有实现），需要产品决策：
   接受、或展开前给提示、或不做整段折叠。
7. **abdicate 是全局的**：渲染器抛错一次 → 该 keyed entry 在本 session 内退役，
   所有折叠消息都退回纯文本，直到插件重载。渲染器写成 total 函数。
8. **data 必须是纯 JSON 且稳定**：`{lines}` 足够；不要把原文塞进 data
   （`raw` prop 已有；且 data 参与深比较 `equalJson`，长文本会拖慢）。
9. **`start/end` 是 UTF-16 下标**（`user-text.d.ts:15`）；多行文本含 emoji 时不要用
   `Array.from` 之类的码点下标。
10. **同 key + 同 priority 二次注册会抛**（`SLOTS/npm lib/index.js:175-179`）：
    插件热重载/HMR 若重复 apply 要注意 disposer 先执行；官方 `inject` 模式可避免。
11. 消息操作按钮的复制仍是全文（`CH/lib/client.js:6194`），不受折叠影响——
    B8/C 系列验收不要在 UI 上靠眼睛判断「发送内容是否一致」，要看请求详情。

---

## 11. 未确认（禁止当成事实）

1. **真机像素/交互**：
   - 折叠后气泡是否完全不变形（待实测点 2 的像素级部分）：只能静态确认
     `showBubble` 判定与 DOM 结构不变，实际高度/宽度需 App 内截图对比。
   - 巨大文本（数万字符）首次挂载/切会话的耗时（待实测点 4 的数字）：
     机制已静态分析完，**没有实测数据**。
   - 用户浏览器/系统对 `<button>` 内文字的拖选行为（Chrome/WebKit 差异）：
     官方 `excluded()` 已排除 BUTTON 投影，但原生选区是否包含按钮文字、复制结果如何，
     需真机点一遍。
2. **`ui-slots` / `ui-primitives` 的「已安装」证据是间接的**：本机没有独立
   node_modules 副本，类型/实现取自 npm 0.2.2-rc.1 发布包；shell bundle 中可见
   `dsh-client-ui-slots` 字符串与 `ReferenceChip` 符号，版本与其它已安装包一致，
   但 bundle 是压缩产物，无法逐行核对 → 若审核严格，需以
   `@deepseek-ai/dsh-client-ui-slots@0.2.2-rc.1` 的发布源码为准。
3. **Desktop profile 实际启用了哪些插件**：本文按「已安装包存在」判断规则清单
   （message-quotes / secret-mask / goal / reference / skill 都已安装），
   但用户 Desktop profile 的组合（`~/.dsh/profiles/desktop/cordis.patch.yml`）
   是否启用它们未核对 → 影响 §2 的 order 表与「引用块开头不折叠」边界是否出现。
4. **`interactive=false` 的折叠回声气泡是否可接受**：发送瞬间本地回声是
   `interactive=false`（`CH/lib/client.js:6228-6260` 走 UserStyleBubble 默认），
   折叠可点与否属产品决策，未验证真机观感。
5. **会话切换时 keyed entry 的 remount 是否一定清展开态**：依据是 renderer 的
   session generation key（`RD/lib/client.js:987-993, 1108`），
   没有在真机验证「同一 session 内滚动分页卸载再回来」是否也清
   （按组件卸载推断应清，但分页窗口策略未逐行核对）。
