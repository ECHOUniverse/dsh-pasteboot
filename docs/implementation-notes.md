# pasteboot 实现说明（取舍与已知偏差）

> 本文记录实现时对 `docs/design.md` 的落地判断、必须的修正与已知偏差。
> 契约证据见 `docs/research/composer-contract.md`、`docs/research/chat-contract.md`、`docs/research/packaging-contract.md`。

## 1. 对设计稿的必要修正

### 1.1 粘贴必须「先插入、成功后才抑制事件」

design.md §4 的顺序（先 `preventDefault()+stopImmediatePropagation()`，失败再回退）不可行：
`stopImmediatePropagation` 不可撤销，一旦调用，官方 `PASTE_COMMAND` 就不再执行，降级路径被掐断。

实现（`src/client/paste.ts`）：

1. document capture 阶段判断：目标在 `[data-composer-input]` 内、无文件项、phase===`plain`、行数 ≥2；
2. 先执行插入（chip → 失败再纯文本，两次重取 span）；
3. **只有插入成功**才 `preventDefault()` + `stopImmediatePropagation()`；
4. 插入失败则完全不动事件，官方粘贴照常写入，内容不丢。

### 1.2 必须处理 `sessions.scope() === undefined` 与 `conversation.input.for()` 抛错

`ISessions.scope(id)` 对未 retained 的会话返回 `undefined`；`SessionInputResolver.for(actx)` 在非 retained scope 下**抛错**。
`src/client/runtime.ts` 对两处都做判空 + try/catch，取不到输入机时直接走纯文本降级。

### 1.3 编辑/插回原文走「结构化 setDraft」

官方 `SessionInput.setDraft` 的公开类型只写 `string`，运行时接受 `DraftInput`（结构化 `DraftSnapshot`：`{text, references, quotes?}`）。
实现用 `useInput()` 的 `draft + occurrences` 重建快照后一次性写入：

- 目标 chip 的 `ref/label/clipboardText/length` 更新，其余 chip 原样保留；
- offset 自洽（`text.slice(offset, offset+length) === clipboardText`），否则拒绝写入；
- 保存后 chip 仍折叠、光标落到草稿末尾（design 已声明的限制）。

为什么不用「`setDraft('')` + 逐段 insertText/insertReference」：多次离散编辑会多次改 revision、失败时留下半成品草稿，且每个 chip 插入都会补尾随空格；结构化写入是单次原子更新。

### 1.4 气泡规则 `from > 0` 必须返回 undefined

user-text 求值器要求候选 `start >= from`，违反会让整条消息抛错并退化为纯文本。
`match()` 只在 `from === 0` 返回覆盖全文的节点；`from > 0`（已被同起点引用规则抢先，例如消息以 `@[...]` 开头）返回 `undefined`。
后果：**开头即被更高优先级规则命中的多行消息不折叠**（session 引用 `@[...]`、`> ` 引用块、凭据 token 等 order < 100 的规则；其余多行消息一律折叠，引用在展开后以纯文本显示 —— 与 design 的限制一致）。

### 1.5 规则与槽位注册必须包 `ctx.effect`

`uiConversation.userText.register` 与 `ctx.slots.inject(...)` 都返回 disposer；不包 effect 会导致停用插件后规则/槽位条目残留。实现中 7 处注册全部包在 `ctx.effect` 内，bundle 测试断言 effect 数为 7 并逐个调用 disposer。

## 2. 已知偏差（设计稿未写、由官方 chip 机制决定）

| # | 偏差 | 影响 | 处理 |
| --- | --- | --- | --- |
| D1 | 官方 `insertReference` 在`tail !== " "`时补一个尾随空格 | 在草稿中间粘贴时，原文与后文之间多一个空格 | 保留（官方 chip 的既定行为）；粘贴到空草稿时，发送前 prompt 会裁剪尾部空格，不影响“一字不差” |
| D2 | `appearance` 省略 → chip 显示官方文本引用标记 `@`，且没有 pointer 光标 | chip 显示为「@ N 行」 | 保留（design 要求纯文字、不借用 file/session 语义）；hover 背景与点击预览仍生效 |
| D3 | `insertText` 回退会剥掉 `U+FFFC` / `U+E100–U+E11D` | 极罕见字符在纯文本降级路径丢失 | 记录为内容保真边界；chip 路径不清洗 |
| D4 | 结构化 setDraft 不携带 quote 块 | 草稿同时含 quote 与 chip 时，编辑/插回会丢 quote 原子块（其文本按草稿投影保留） | 官方未暴露 quote 投影，无法重建；在 README 声明 |
| D5 | 渲染器注册声明了 `locale: "pasteboot"` | 与官方 text/session/skill 渲染器不同（它们不声明 locale），用于拿到 `t` | 已注册同名 namespace；若宿主未注入 `t`，渲染器回退到 zh 词典（不会崩、不泄漏键名） |
| D6 | 停用插件时，草稿里已存在的粘贴 chip 失去 owner source | 官方序列化按 `source.name` 路由，source 不在 → **该草稿发送被阻塞**（草稿保留、出现 error notice），删掉 chip 或重新启用插件即恢复 | 无法在停用后迁移草稿（插件已卸载）；已在 README「已知限制」声明。启用状态下不受影响 |
| D7 | 结构化重写只携带 `text + references`，不带 `command` | 若草稿以声称命令 chip 开头，编辑/插回后命令 chip 会退化为普通文本（命令 claim 丢失） | 官方 `InputState.claim` 只暴露 name/token/hint，重建 claim 需再次解析且依赖命令来源插件；声明为已知限制 |

## 3. 关键实现位置

| 能力 | 文件 |
| --- | --- |
| 粘贴拦截（顺序/降级） | `src/client/paste.ts` |
| 引用源（codec/openReference） | `src/client/reference.ts` |
| 插入与草稿重写 | `src/client/runtime.ts` |
| 弹层状态 | `src/client/preview-store.ts` |
| chip 点击锚点 | `src/client/chip-anchor.ts` |
| 预览弹层 | `src/client/preview.tsx` |
| composer dock（拿 inputActions、挂监听、开弹层） | `src/client/composer-dock.tsx` |
| 气泡规则与渲染器 | `src/shared/chat-fold.ts`、`src/client/chat-chip.tsx` |
| 注册入口 | `src/client/index.tsx` |

## 4. 自动化测试口径

`npm test` = 构建 host 半 + 构建 client 产物 + 编译测试副本（`tsconfig.test.json` → `.test-build/`）+ `node:test`：

- 纯函数：行数、折叠判定、草稿分段/重建、chat 规则；
- 拦截顺序：tryFold 成功才 defaultPrevented + 不进官方 handler；失败/含文件/非 plain/外部 composer 全部放行；
- 服务降级：scope 缺失、for() 抛错、chip 拒绝、setDraft 抛错；
- 渲染器：静态 chip、in-place 展开/收起、node.data 缺失时按 raw 计算行数；
- bundle：`window.__ModuleLoader__.load(` 开头、id=包名、apply 注册 1 个 source/1 条规则/2 个 slot/5 个 effect，codec 序列化回原文；
- locale：en/zh JSON 与运行时词典键完全一致、中文无残留英文。