# pasteboot 实现说明（取舍与已知偏差）

> 本文记录实现时对 `docs/design.md` 的落地判断、必须的修正与已知偏差。
> 契约证据见 `docs/research/composer-contract.md`、`docs/research/chat-contract.md`、`docs/research/packaging-contract.md`。
> 0.1.0 的气泡折叠已从「行数启发式」改为「发送瞬间记录驱动」，实现见 §3；§1.4 与 §2 的对应条目已同步更新。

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

### 1.4 气泡规则：候选必须满足 `start >= from`

user-text 求值器要求候选 `start >= from`，违反会让整条消息抛错并退化为纯文本。
旧实现返回覆盖全文的节点，只能在 `from === 0` 答复；新实现按「发送瞬间记录的粘贴区段」逐个返回候选：

- 跳过 `end <= from` 的区段；
- `start >= from` 时整段返回；
- 游标落在区段内部时（更高优先级规则吃掉了它的前缀）只返回 `[from, end)`，且剩余行数 ≥2 才返回，否则试下一个区段。

`from > 0` 是允许的，只要候选起点不小于 `from`。后果：以官方引用/引用块开头的消息，只要后面的粘贴区段仍在记录里，仍可折叠该区段；但含非粘贴引用的草稿根本不会留下记录（见 §3.4），因此这类消息通常显示全文。

### 1.5 规则与槽位注册必须包 `ctx.effect`

`uiConversation.userText.register` 与 `ctx.slots.inject(...)` 都返回 disposer；不包 effect 会导致停用插件后规则/槽位条目残留。实现中 7 处注册全部包在 `ctx.effect` 内，bundle 测试断言 effect 数为 7 并逐个调用 disposer。

### 1.6 粘贴监听宿主必须挂 `conversation.input.dock`

设计稿原定在 `conversation.composer.dock` 注册宿主组件（它提供 `inputActions` 并挂 document capture 粘贴监听）。实测该槽位的渲染有 **variant 门**：

- hero 判定：`sessionId === undefined || (shellPhase === 'blank' && (openState === 'open' || summaryBlank === true))`，composer 的 variant 取 `hero ? 'hero' : 'composer'`；
- `conversation.composer.dock` 只在 `variant === 'composer' && input !== undefined && sessionId !== undefined` 时渲染，hero 视图不渲染。

后果：新会话（hero）里宿主不 mount → 监听器没装 → 官方默认粘贴把多行原文直接插入。hero 分两种：

1. **cold start（`sessionId === undefined`）**：输入框 `contentEditable=false`，本来就不能粘贴，属正常，不涉及折叠（已知限制）；
2. **blank session（会话已建立但还没有任何消息，hero 仍为 true）**：`ctx.sessions.scope(sessionId)` + `conversation.input.for(actx)` + `insertReference` 全部可用，是可写输入机，只要监听器装上就能真插入 chip。

因此宿主改挂 `conversation.input.dock`：它是 list / scope=session，在 `zone !== undefined` 时无 variant 门地渲染，hero（含 blank session）与普通 composer 都会挂载；标准 props（`useInput` / `inputActions` / `sessionId`）与 composer.dock 完全一致，组件逻辑无需改动。**只注册一次**（不叠加 composer.dock），否则 docked 阶段会装两个 document capture 监听、同一次粘贴被处理两次。文件名 `composer-dock.tsx` 沿用历史命名，不代表槽位。

## 2. 已知偏差（设计稿未写、由官方机制决定）

| # | 偏差 | 影响 | 处理 |
| --- | --- | --- | --- |
| D1 | 官方 `insertReference` 在`tail !== " "`时补一个尾随空格 | 在草稿中间粘贴时，原文与后文之间多一个空格 | 保留（官方 chip 的既定行为）；粘贴到空草稿时，发送前 prompt 会裁剪尾部空格，不影响“一字不差” |
| D2 | `appearance` 省略 → chip 显示官方文本引用标记 `@`，且没有 pointer 光标 | chip 显示为「@ N 行」 | 保留（design 要求纯文字、不借用 file/session 语义）；hover 背景与点击预览仍生效 |
| D3 | `insertText` 回退会剥掉 `U+FFFC` / `U+E100–U+E11D` | 极罕见字符在纯文本降级路径丢失 | 记录为内容保真边界；chip 路径不清洗 |
| D4 | 结构化 setDraft 不携带 quote 块 | 草稿同时含 quote 与 chip 时，编辑/插回会丢 quote 原子块（其文本按草稿投影保留） | 官方未暴露 quote 投影，无法重建；在 README 声明 |
| D5 | 渲染器注册声明了 `locale: "pasteboot"` | 与官方 text/session/skill 渲染器不同（它们不声明 locale），用于拿到 `t` | 已注册同名 namespace；若宿主未注入 `t`，渲染器回退到 zh 词典（不会崩、不泄漏键名） |
| D6 | 停用插件时，草稿里已存在的粘贴 chip 失去 owner source | 官方序列化按 `source.name` 路由，source 不在 → **该草稿发送被阻塞**（草稿保留、出现 error notice），删掉 chip 或重新启用插件即恢复 | 无法在停用后迁移草稿（插件已卸载）；已在 README「已知限制」声明。启用状态下不受影响 |
| D7 | 结构化重写只携带 `text + references`，不带 `command` | 若草稿以声称命令 chip 开头，编辑/插回后命令 chip 会退化为普通文本（命令 claim 丢失） | 官方 `InputState.claim` 只暴露 name/token/hint，重建 claim 需再次解析且依赖命令来源插件；声明为已知限制 |
| D8 | 气泡组成记录只存本机 `localStorage` | 清空站点数据/换设备/隐私模式/记录功能上线前的消息查不到记录 → 显示全文 | 用户明确选择「历史一律不折叠」；见 §3.5、§3.8 |
| D9 | 记录以「发送文本指纹」为键，不区分会话/消息 id | 同一段文本若两次发送的粘贴区段不同，按最近一次记录显示 | 转录侧没有消息 id 通道；见 §3.5、§3.8 |
| D10 | 含引用块（quote）的草稿不产生可用记录 | 该消息显示全文 | 官方发送序列化把 quote 格式化成 Markdown，发送文本 ≠ `draft.trim()`；见 §3.8 |
| D11 | 含非粘贴引用（`@文件` / `@session`）的草稿不记录 | 该消息显示全文 | 无法安全重建这类草稿的发送文本；见 §3.4 |

## 3. 气泡折叠：发送瞬间的记录驱动实现

### 3.1 为什么需要记录

聊天记录里只有发送后的纯文本（`user/message` 的 content text），没有「哪些字符是粘贴」的标记。旧方案按整段行数 ≥2 折叠，会把「手打一行 + 粘贴多行」整条折掉，也无法区分手打多行。产品选择：只折叠**确实粘贴过**的区段；查不到组成就显示全文（历史消息一律不折叠）。

### 3.2 捕获时机

`src/client/composer-dock.tsx` 在 `useInput()` 的 `phase === 'sending'` 时执行一次（`useEffect` 依赖 `phase`）：

- 输入机在 `adjudicating / submitting / sending` 三个阶段冻结编辑器（只读），`sending` 表示普通消息已交给 Host、尚未被接受；**草稿直到 Host 接受后才清空**，所以这次渲染里的 `draft + occurrences` 就是正在发送的那份文档；
- 只读取 `InputState.draft` 与 `InputState.occurrences`。官方 `InputState` 不发布 `quotes`，因此含 quote 的草稿无法从这里识别（好在它的发送文本也不同，记录不会命中，见 §3.8）；
- 捕获与写记录整体包在 try/catch 里：任何异常都不能影响发送。

### 3.3 发送文本的 trim 语义

官方 `serializeDraftPrompt(draft, serializeReference)` 的实际行为（本机 `app.asar` 内 `dsh-client-ui-conversation` 源码核对）：

1. 每个引用替换成 `codec.serialize(ref)` 的文本 token，并与相邻文本合并（`pushText`）；
2. 只对**第一个**和**最后一个文本 token** 做 `trimStart()` / `trimEnd()`（不是对整个 prompt 做）；
3. 若草稿含 `quotes`，先把引用块格式化成 Markdown（`> ` 前缀、块间 `\n\n` 分隔）再拼接。

因此：

- 草稿里所有引用都是本插件的粘贴 chip（`codec.serialize(ref) === ref`）且没有 quote 时，发送文本 = `draft.trimStart().trimEnd()`；
- 含 quote 时该等式不成立（§3.8）。

### 3.4 前提与校验（`src/shared/fold-record.ts`）

`captureComposition(draft, occurrences)` 先在**草稿坐标**里自检，任何一条不满足即整份丢弃（返回 `undefined`，不写记录）：

- 至少一个 occurrence，且每个 `source === 'paste'`（非粘贴引用的序列化结果不是它的 `clipboardText`，发送文本会偏离 trim 后的草稿）；
- `offset` / `length` 为整数、`length > 0`、按 offset 有序且不重叠、`end <= draft.length`；
- `draft.slice(offset, end) === occurrence.clipboardText`。

再映射到发送文本：

- `start = draft.length - draft.trimStart().length`、`end = draft.trimEnd().length`，发送文本 = `draft.slice(start, end)`，为空则丢弃；
- 每个区段被首尾 trim 裁掉的部分必须全是空白，保留片段必须等于发送文本对应切片；
- 只剩 ≥2 行（`countLines >= 2`）的区段才保留，一个都不剩则丢弃。

失败即「不写记录」——后果只是这条消息不折叠，不会折叠错区段。

### 3.5 指纹与 localStorage（`src/client/fold-store.ts`）

组成记录不需要原文，只需「以后能凭发送文本找回它」：

- 指纹 = `{ length: UTF-16 长度, hash: cyrb53(text)（53 位、非加密、跨引擎稳定）, head/tail: 头尾各至多 32 个字符 }`（`FINGERPRINT_EDGE_CHARS = 32`；短于 64 字符时头尾片段重叠，仍可正确比较）；
- 存储键 `pasteboot.transcript-folds.v1`，payload `{"v":1,"items":[{"h","n","head","tail","spans":[[start,end],…]}]}`；
- **不保存完整原文**，但头尾各至多 32 个字符是明文片段；区段只存偏移，不存区段文本；
- 查询先按 `length` 分桶（不存在同长度记录时直接返回「无记录」，不计算 hash），再比 `hash + head + tail`；同长度但指纹不同不会命中；
- 同指纹再次 `remember` 只更新 `spans`，不新增行、也不刷新插入顺序；加载时重复指纹同样合并；
- 淘汰策略为 **FIFO**（按首次插入顺序，不是 LRU；同指纹更新不刷新顺序）：上限 `MAX_FOLD_RECORDS = 1000`，超出删最旧；
- 写入失败（配额/隐私模式等）：先保留最新一半重试一次；仍失败则本次运行**降级为仅内存**（`degraded` 标志）：此后 `remember()` 只写内存、不再重试持久化、也不再逐出既有内存记录（内存仍受 1000 条上限约束）。降级后本次运行内记录照常参与折叠，重启后丢失。`clear()` 会复位 `degraded` 并尝试写出空表，失败则重新降级；读取阶段的坏行、版本不符、非法区段都静默丢弃，不抛错；
- 页面 origin 固定 `dsh-app://app`，重启 App 后记录仍在；清站点数据 / 换设备 / 隐私模式则查不到。

### 3.6 规则与渲染

- 规则 `src/shared/chat-fold.ts`：`match(text, from)` 先 `lookup(text)`；无记录、空数组、查询抛错 → `undefined`；逐区段跳过 `end <= from`，`start >= from` 时返回整段（切片行数 < 2 则试下一个），游标在区段内时返回 `[from, end)`（剩余行数 < 2 则试下一个）；返回节点的 `data.lines = countLines(区段)`；`start/end` 是 UTF-16 下标。
- 渲染器 `src/client/chat-chip.tsx` 未改：折叠态单行 chip（`@` + 「N 行」，title「点击展开粘贴内容」/「收起」），点击就地展开**该区段**的 `raw`，再点收起；`interactive:false`（待发回声 / 队列预览）只渲染静态 chip。
- 同一消息可有多个节点；手打文字由官方纯文本渲染，因此混合消息 = 原文 + chip。

### 3.7 与旧行为差异

| 场景 | 旧（行数启发式） | 新（记录驱动） |
| --- | --- | --- |
| 手打一行 + 粘贴 6 行 | 整条折叠「@7 行」 | 第一行原文 + 「@6 行」 |
| 纯粘贴 6 行 | 整条折叠「@6 行」 | 同一结果（整条一个 chip） |
| 手打多行、无粘贴 | 折叠「@N 行」 | 全文 |
| 修复前发送的历史多行消息 | 折叠 | 全文 |
| 含 `@文件` / `@session` 引用的多行消息 | 通常整条折叠、展开为纯文本 | 全文（不记录） |
| 以 `@[...]` / `> ` 等更高优先级规则开头的多行消息 | 不折叠 | 后续若仍有记录过的粘贴区段，可折叠该区段 |
| 一条消息含多个粘贴区段 | 整条一个 chip | 每个区段一个 chip |
| 重启 App | 不涉及 | 已记录的消息仍折叠 |
| 清站点数据 | 无影响 | 这些消息回退为全文 |

### 3.8 已知边界

- **含引用块（quote）的草稿**：官方发送序列化会把引用块格式化成 Markdown（`> ` 前缀、块间空行/分隔符），发送文本与 `draft.trim()` 不一致，因此这次发送不会留下可用记录，该消息不折叠、显示全文。
- **含非粘贴引用（`@文件` / `@session` 等）的草稿**：`captureComposition` 直接拒绝，不记录 → 显示全文。
- **以已认领命令开头的草稿**（`/goal` 等让输入机进入 `claimed` / `submitting`）：发送不经过插件的 `sending` 快照，组成不会被记录 → 该消息显示全文。
- **未被插件监听到的发送**（其他设备、其他客户端入口、插件启用前）：无记录 → 显示全文。
- **指纹键控**：同一发送文本若两次发送的粘贴区段不同，按最近一次记录显示；记录不区分会话/消息 id，同一文本在别的会话也会命中同一记录。
- **捕获发生在 Host 接受之前**：若发送失败，记录会留下但没有任何消息与之对应；不影响显示，1000 条上限会自然淘汰。
- **展开态不做脱敏**：官方 `secret` 规则（order 0）只在候选起点与我们的区段同起点时先行命中；被我们的节点覆盖的凭据类 token 不再脱敏，展开后显示原文。

## 4. 关键实现位置

| 能力 | 文件 |
| --- | --- |
| 粘贴拦截（顺序/降级） | `src/client/paste.ts` |
| 引用源（codec/openReference） | `src/client/reference.ts` |
| 插入与草稿重写 | `src/client/runtime.ts` |
| 发送组成捕获（纯函数） | `src/shared/fold-record.ts` |
| 组成记录存储（指纹 / localStorage / FIFO 上限淘汰 / 配额降级） | `src/client/fold-store.ts` |
| 弹层状态 | `src/client/preview-store.ts` |
| chip 点击锚点 | `src/client/chip-anchor.ts` |
| 预览弹层 | `src/client/preview.tsx` |
| input dock 宿主（拿 inputActions、挂监听、开弹层、`sending` 时写组成记录；文件名沿袭历史命名） | `src/client/composer-dock.tsx` |
| 气泡规则与渲染器 | `src/shared/chat-fold.ts`、`src/client/chat-chip.tsx` |
| 注册入口（规则接 `runtime.folds.lookup`） | `src/client/index.tsx` |

## 5. 自动化测试口径

`npm test` = 构建 host 半 + 构建 client 产物 + 编译测试副本（`tsconfig.test.json` → `.test-build/`）+ `node:test`：

- 纯函数：行数、草稿分段/重建；
- 发送组成（`test/shared.test.mjs`）：`captureComposition` 的 trim 映射、多区段、≥2 行阈值、非 paste 引用与不自洽投影整份拒绝；`fingerprintText` / `fingerprintMatches` 的长度、头尾、hash 校验；
- 记录存储（`test/fold-store.test.mjs`）：同一 storage 重载、同长度不同指纹不命中、同指纹更新、坏数据/版本不符忽略、`setItem` 抛错降级为内存（永久失败时只降级一次、不反复收缩内存）、配额失败保留最新一半、1000 条上限淘汰、`clear`（含降级复位）、无 storage 时仅内存；
- 聊天规则：无记录不折叠、只折叠记录区段、光标落在区段内按剩余行数折叠、多区段依次返回、坏区段跳过、候选满足 `start >= from`；
- 拦截顺序：tryFold 成功才 defaultPrevented + 不进官方 handler；失败/含文件/非 plain/外部 composer 全部放行；
- 服务降级：scope 缺失、for() 抛错、chip 拒绝、setDraft 抛错；
- 渲染器：静态 chip、in-place 展开/收起、node.data 缺失时按 raw 计算行数；
- bundle 集成：dock 在 `phase === 'sending'` 时写入记录（编辑期不写）、规则用该记录折叠、`window.__ModuleLoader__.load(` 开头、id=包名、apply 注册 1 个 source/1 条规则/2 个 slot/7 个 effect，codec 序列化回原文；
- locale：en/zh JSON 与运行时词典键完全一致、中文无残留英文。
