# pasteboot 设计说明

**一句话**：在 DSH Desktop 输入框里粘贴的多行文本，折叠成一行「N 行」的官方引用 chip；已发送消息里被记录为粘贴的区段在聊天记录里也折叠成同款 chip，点击就地展开。

所有内容一律**完整发送给模型**；折叠是纯展示层行为。

## 目标

1. 输入框：粘贴多行文本（≥2 行）→ 单行 chip（只显示行数），点击弹层看全文/复制/编辑，编辑保存后 chip 原地更新。
2. 聊天记录：只折叠**发送瞬间被记录为粘贴**的区段 → 同款单行 chip，点击就地展开/收起（展开状态不入档，进入会话默认折叠）；手打文字按原文显示，查不到记录的消息显示全文。
3. 发送给模型的内容与粘贴原文**一字不差**；不改变消息、不影响复制/持久化。

## 非目标

- 不折叠单行粘贴；不折叠手动回车敲出的多行草稿（输入框侧）。
- 聊天记录侧不做「按行数 / 按空白」的启发式猜测：没有组成记录就不折叠。
- 不改动已发送消息的数据（只改渲染）。
- 不提供设置页；启用/停用走「设置 → 插件」。
- 不做摘要、不截断、不拒绝超长内容。

## 官方扩展点（均已验证）

| 能力 | 扩展点 | 证据 |
| --- | --- | --- |
| 拦截粘贴 | composer 的 paste 是 Lexical 根元素上的 DOM 监听 → `PASTE_COMMAND`；在 `document` capture 阶段 `preventDefault` + `stopImmediatePropagation` 可完全接管（composer 的 handler 不检查 defaultPrevented） | `@deepseek-ai/dsh-client-ui-conversation/lib/client.js:10745-10764, 21230-21252` |
| 插入 chip | `ctx.sessions.scope(sessionId)` → `ctx.conversation.input.for(actx).insertReference(reference, span)` | `.../lib/types/client/contract/input.d.ts:168, 206-217` |
| 取得插入点 | 会话作用域 slot 组件的标准 props `inputActions.captureInsertion()` → `{start,end,draftRev}` | `.../contract/slots.d.ts:481-496`；`.../contract/input.d.ts:242` |
| 注册引用源 | `ctx.inputTriggers.registerSource({ trigger:'@', name, candidates, onPick, codec, openReference })` | `@deepseek-ai/dsh-client-ui-input-trigger/lib/types/types.d.ts:139-216`；`.../client/contract.d.ts:11-24` |
| 提交时还原原文 | `codec.serialize(ref)` 按 source.name 路由；缺失会阻塞发送 | `@deepseek-ai/dsh-client-ui-input-trigger/lib/client.js:1249-1252` |
| chip 首击预览 | `openReference(session, {ref, appearance})` | `types.d.ts:207-213`；conversation README:129 |
| 聊天记录折叠 | `ctx.uiConversation.userText.register(rule)`（规则按发送文本查本机组成记录）+ 在 keyed slot `conversation.user.text.node` 注册同 id 渲染器；记录存本机 `localStorage`（key `pasteboot.transcript-folds.v1`） | `@deepseek-ai/dsh-client-ui-skill/lib/client.js:431, 544-552`；`.../contract/user-text.d.ts:34-58` |

组成采集不是官方扩展点，而是利用提交时机：输入机在 `sending` 阶段冻结编辑器、Host 接受后才清空草稿，因此这一帧仍能读到 `draft + occurrences`；官方 `serializeDraftPrompt` 只对首尾文本 token 做 trim（见 `docs/implementation-notes.md` §3）。

## 输入框方案

1. 在 `conversation.input.dock` 注册一个渲染 null 的组件，仅用于拿到 `inputActions`（同时持有 `useInput` 的 phase 判断）；该槽位在 hero 与普通 composer 都会渲染（`conversation.composer.dock` 有 variant 门，见 `docs/implementation-notes.md` §1.6）。
2. 该组件挂 `document` capture 阶段 `paste` 监听：
   - 目标必须命中 `[data-composer-input]`；
   - 剪贴板含文件 → 放行（图片/文件走官方 intake）；
   - 纯文本按 `\n` 计行数（忽略末尾空行）< 2 → 放行；
   - 输入阶段不是 `plain`（命令模式/发送中）→ 放行；
   - 否则执行插入。
3. 插入：`span = inputActions.captureInsertion()` → `conversation.input.for(ctx.sessions.scope(sessionId)).insertReference({ source:'paste', ref: text, label: 行数, clipboardText: text }, span)`。
4. 任何一步失败（服务缺失、span 为空、返回 false、异常）→ **回退为默认粘贴**：调用 `inputActions.insertText(text, span)` 把原文按普通文本插入，保证不丢内容。
   > 实现修正：插入成功后才 `preventDefault()+stopImmediatePropagation()`；先抑制会掐断回退（见 `docs/implementation-notes.md` §1.1）。
5. chip：`ref` 直接就是原文，`codec.serialize(ref) = ref`、`codec.clipboardText(ref) = ref`，因此草稿持久化/跨会话恢复/复制粘贴都无需额外存储；行数 label 在插入时算好并被 chip 缓存。
6. 点击 chip → 官方把首击路由到 `openReference` → 渲染只读弹层（portal 到 body）：全文、复制、「编辑」（textarea，保存后整段重写草稿使该 chip 更新，仍保持折叠）、「把原文插回输入框」。

## 聊天记录方案（记录驱动的精确折叠）

渲染事实（已核对源码）：用户消息**不是 markdown**，是「纯文本 + 行内引用 chip」——`conversation.chat.node`（key `user`）→ `UserStyleBubble` → Factory `conversation.chat.user.content` → Factory `conversation.user.text` 用规则把文本切成行内节点，未匹配片段走纯文本。两个 Factory 插件**不可替换**（重复定义抛错），但 keyed 子席位 `conversation.user.text.node` 可新增任意 id，这正是官方 /skill、@file chip 的注册方式。

转录数据只有发送后的纯文本（`content/source`），没有「哪些字符是粘贴」的标记，气泡侧无法从文本反推组成。因此折叠能力建立在**发送瞬间的本机记录**上：查不到记录的消息一律不折叠。

1. **发送瞬间捕获**（`src/client/composer-dock.tsx`）：`useInput()` 的 `phase` 变为 `sending` 时（`useEffect` 依赖 phase，每次发送一次），从同一份状态读 `draft + occurrences`，交给 `captureComposition()`。此时编辑器只读、草稿仍在（Host 接受后才清空），读到的就是要发送的文档。
2. **只记录「粘贴-only」草稿**：草稿里所有引用都必须是本插件插入的粘贴 chip（`source === 'paste'`）。含 `@文件` / `@session` / 其它引用的草稿不记录——非粘贴 chip 的序列化结果不是它的 `clipboardText`，发送文本不再等于 trim 后的草稿，偏移会失真。
3. **发送文本语义**：官方 `serializeDraftPrompt` 把每个引用替换成 `codec.serialize` 结果、与相邻文本合并成 token，只对**第一个和最后一个文本 token** 做 `trimStart`/`trimEnd`。全粘贴 chip 时 `codec.serialize(ref) === ref`，因此发送文本 = `draft.trimStart().trimEnd()`。`captureComposition()` 用这个等式重建文本，并把首尾 trim 映射回每个粘贴区段（被裁掉的部分必须全是空白）。
4. **区段校验**：occ 有序、不重叠、在草稿范围内、`draft.slice(offset, end) === clipboardText`；映射后的区段必须与发送文本切片一致，且只剩 ≥2 行才保留。任何一步对不上就**整份丢弃**——宁可不折叠，也不写一条对不上文本的记录。
5. **存储**（`src/client/fold-store.ts`）：记录 = 发送文本指纹（UTF-16 长度 + cyrb53 53 位 hash + 头尾各至多 32 字符）+ 粘贴区段 `[start,end)`；不存完整原文；写本机 `localStorage` 的 `pasteboot.transcript-folds.v1`（`{v:1, items:[{h,n,head,tail,spans:[[s,e]]}]}`）。上限 1000 条，超出按首次插入顺序删最旧（FIFO，非 LRU；同指纹更新不刷新顺序）；`setItem` 失败（配额等）保留最新一半重试一次，仍失败则将本次运行降级为仅内存（此后不再尝试写入、也不再逐出内存记录，重启后这些记录丢失）；启动读取容错（坏行/版本不符直接忽略，重复指纹合并）。
6. **规则**（`src/shared/chat-fold.ts`）：`UserTextRule` id `paste-fold`、order **100**（session 引用规则 10 之后、空白规则 1000 之前）。`match(text, from)` 用 `text` 查记录，返回**下一个**粘贴区段：满足 `start >= from`（切片行数 < 2 则试下一个）；若游标已落在某区段内部（更高优先级规则吃掉了它的前缀），只从 `from` 折到区段末尾，且剩余 ≥2 行才折；无记录/无剩余区段返回 `undefined`。一条消息可以有多个 chip。
7. **渲染器**：keyed slot `conversation.user.text.node`，key=`paste-fold`（与官方 /skill chip 同机制）：折叠态单行 chip「@N 行」；点击就地展开**该区段**原文（`white-space: pre-wrap` 的 inline-block），再点收起；展开状态是组件本地 state，不入档。非交互场景（待发回声、QueueDock 预览）只渲染静态 chip。
8. **纯渲染层**：host 消息文本不变，模型上下文不受影响；记录只决定「哪些区段画成 chip」。
9. 不采用「覆盖 `conversation.chat.node` 的 user 渲染器」方案：官方已声明 children，覆盖后拿不到 `renderSlot`/`renderSlotChain`，会丢消息源装饰与图片直渲染，且属「覆盖官方 UI」，升级易碎。

## 已知限制 / 取舍

- chip 是官方单行引用 chip 的样式复刻（max-width 240px，nowrap+ellipsis），无法显示正文——这正是「只显示一行」的需求形态。
- 输入框「编辑」不能原地展开：官方只暴露「整段重写草稿」，保存后光标会到草稿末尾。
- 撤销：插件拿不到撤销栈；`Ctrl+Z` 会删掉 chip 且原文不回来（用户已确认不处理）。
- **记录只在本机浏览器存储**：清空站点数据、换设备、隐私模式、或本插件记录功能上线前发送的消息都查不到组成 → 显示全文（用户明确选择：历史一律不折叠）。
- **指纹键控的固有取舍**：同一段发送文本若在两次发送中的粘贴区段不同，按最近一次记录显示（记录按文本索引，不区分会话/消息 id）。
- **含引用块（quote）的草稿不产生可用记录**：官方序列化把引用块格式化为 Markdown（`> ` 前缀、块间空行），发送文本与 `draft.trim()` 不同 → 记录对不上 → 该消息显示全文。
- **含非粘贴引用（`@文件` / `@session` 等）的草稿不记录** → 该消息显示全文（无法安全重建这类草稿的发送文本）。
- 气泡折叠区段是纯文本渲染：粘贴区段覆盖到的凭据类 token 可能绕过官方脱敏，展开态显示原文。
- 气泡折叠后选中/复制得到的是胶囊本身而非原文；消息操作按钮（复制、引用等）仍拿到全文。
- 依赖官方内部契约（slot 名、data 属性、contract 类型、`sending` 阶段状态语义）。升级 DSH 后需要回归验证；官方若改变发送序列化（trim / 引用展开 / quote 格式化），结果只会是「查不到记录 → 不折叠」，不会错误折叠。

## 上线前待实测点

1. 混合消息（手打文字 + chip）在气泡里的换行、垂直对齐与折行是否正常（inline chip 夹在 `pre-wrap` 文本中）。
2. 长文本/长会话下 user-text 求值的开销：每条消息新增一次记录查询（先按长度分桶，只有存在同长度记录时才计算 hash），需确认无可感知卡顿。
3. 展开态与 `data-text-interaction-source` 选区手势是否冲突（点 chip 展开不误触引用/复制）。
4. 待发回声与 QueueDock 预览里静态 chip 的截断表现（`interactive:false` + ellipsis）。

## 实现步骤

1. 工程脚手架：`package.json`（`dsh.bundle.patch` + `dsh.client` + `exports["./client"]`）、`cordis.patch.yml`、`locale/{en,zh}.json`、`icon.svg`、tsconfig（host/client）、`scripts/build-client.mjs`（esbuild → `window.__ModuleLoader__.load` 外壳，11 项基线模块 external）。
2. 客户端半：粘贴拦截模块、引用源注册、chip 弹层、发送组成捕获与记录存储、user-text 规则与渲染器、locale、样式（全部走 `--dsw-alias-*` 主题变量）。
3. 宿主半：空 `apply`（纯 UI 插件，仅用于组合行与插件页展示）。
4. 安装：App 自带 CLI `dsh plugin --profile desktop add <工程目录>`（先完全退出 App），重启后在插件页确认。
5. 验证：见 `docs/verification.md`。
