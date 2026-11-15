# pasteboot 设计说明

**一句话**：在 DSH Desktop 输入框里粘贴的多行文本，折叠成一行「N 行」的官方引用 chip；已发送的多行用户消息在聊天记录里也折叠成同款 chip，点击就地展开。

所有内容一律**完整发送给模型**；折叠是纯展示层行为。

## 目标

1. 输入框：粘贴多行文本（≥2 行）→ 单行 chip（只显示行数），点击弹层看全文/复制/编辑，编辑保存后 chip 原地更新。
2. 聊天记录：多行用户消息 → 同款单行 chip，点击就地展开/收起（展开状态不入档，进入会话默认折叠）。
3. 发送给模型的内容与粘贴原文**一字不差**；不改变消息、不影响复制/持久化。

## 非目标

- 不折叠单行粘贴；不折叠手动回车敲出的多行草稿（输入框侧）。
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
| 聊天记录折叠 | `ctx.uiConversation.userText.register(rule)` + 在 keyed slot `conversation.user.text.node` 注册同 id 渲染器 | `@deepseek-ai/dsh-client-ui-skill/lib/client.js:431, 544-552`；`.../contract/user-text.d.ts:34-58` |

## 输入框方案

1. 在 `conversation.composer.dock` 注册一个渲染 null 的组件，仅用于拿到 `inputActions`（同时持有 `useInput` 的 phase 判断）。
2. 该组件挂 `document` capture 阶段 `paste` 监听：
   - 目标必须命中 `[data-composer-input]`；
   - 剪贴板含文件 → 放行（图片/文件走官方 intake）；
   - 纯文本按 `\n` 计行数（忽略末尾空行）< 2 → 放行；
   - 输入阶段不是 `plain`（命令模式/发送中）→ 放行；
   - 否则 `preventDefault()` + `stopImmediatePropagation()`，执行插入。
3. 插入：`span = inputActions.captureInsertion()` → `conversation.input.for(ctx.sessions.scope(sessionId)).insertReference({ source:'paste', ref: text, label: 行数, clipboardText: text }, span)`。
4. 任何一步失败（服务缺失、span 为空、返回 false、异常）→ **回退为默认粘贴**：调用 `inputActions.insertText(text, span)` 把原文按普通文本插入，保证不丢内容。
   > 实现修正：插入成功后才 `preventDefault()+stopImmediatePropagation()`；先抑制会掐断回退（见 `docs/implementation-notes.md` §1.1）。
5. chip：`ref` 直接就是原文，`codec.serialize(ref) = ref`、`codec.clipboardText(ref) = ref`，因此草稿持久化/跨会话恢复/复制粘贴都无需额外存储；行数 label 在插入时算好并被 chip 缓存。
6. 点击 chip → 官方把首击路由到 `openReference` → 渲染只读弹层（portal 到 body）：全文、复制、「编辑」（textarea，保存后整段重写草稿使该 chip 更新，仍保持折叠）、「把原文插回输入框」。

## 聊天记录方案

渲染事实（已核对源码）：用户消息**不是 markdown**，是「纯文本 + 行内引用 chip」——`conversation.chat.node`（key `user`）→ `UserStyleBubble` → Factory `conversation.chat.user.content` → Factory `conversation.user.text` 用规则把文本切成行内节点，未匹配片段走纯文本。两个 Factory 插件**不可替换**（重复定义抛错），但 keyed 子席位 `conversation.user.text.node` 可新增任意 id，这正是官方 /skill、@file chip 的注册方式。

1. 注册 `UserTextRule`（id `paste-fold`，order 取 **100**，位于 session 引用规则 10 之后、空白规则 1000 之前，避免吞掉行内引用、也不与首尾空白竞争）：当整段用户文本含换行且行数 ≥2 时，返回覆盖全文的 `paste-fold` 节点；否则返回 undefined。
2. 在 keyed slot `conversation.user.text.node` 注册 key=`paste-fold` 的渲染器（与官方 /skill chip 同机制）：默认单行 chip「N 行」，点击就地展开为 `white-space: pre-wrap` 原文（节点是 inline 容器，展开用 `inline-block` 或 portal，避免块级元素嵌在 span 里），再点收起；展开状态为组件本地 state，不入档。
3. 纯渲染层行为：host 消息文本不变，模型上下文不受影响。
4. 同一文本 Factory 也被待发回声气泡与 QueueDock 预览复用（后者带 `ellipsis:true`）——渲染器必须幂等，缩略场景不产生布局副作用。
5. 不采用「覆盖 `conversation.chat.node` 的 user 渲染器」方案：官方已声明 children，覆盖后拿不到 `renderSlot`/`renderSlotChain`，会丢消息源装饰与图片直渲染，且属「覆盖官方 UI」，升级易碎。

## 已知限制 / 取舍

- chip 是官方单行引用 chip（max-width 240px，nowrap+ellipsis），无法显示正文——这正是「只显示一行」的需求形态。
- 输入框「编辑」不能原地展开：官方只暴露「整段重写草稿」，保存后光标会到草稿末尾。
- 撤销：插件拿不到撤销栈；`Ctrl+Z` 会删掉 chip 且原文不回来（用户已确认不处理）。
- 气泡折叠按「文本行数」判定，无法区分手打多行（用户已确认接受）；含 @文件 / /skill 引用的多行消息会整体折叠，展开后以纯文本显示（用户已确认接受）。
- 气泡折叠后选中/复制得到的是胶囊本身而非原文；消息操作按钮（复制、引用等）仍拿到全文。
- 转录数据里没有「是否粘贴」标记（只有 content/source），气泡侧只能按行数启发式判定。
- 依赖官方内部契约（slot 名、data 属性、contract 类型）。升级 DSH 后需要回归验证。

## 上线前待实测点

1. 未带 `locale` 的 `conversation.user.text.node` 注册是否要求 `t`。
2. 规则命中整段后气泡外壳（`showBubble = text !== ''`）是否保持不变形。
3. 展开浮层与 `data-text-interaction-source` 选区手势是否冲突。
4. 数万字符长文本下 user-text evaluator 缓存的性能。

## 实现步骤

1. 工程脚手架：`package.json`（`dsh.bundle.patch` + `dsh.client` + `exports["./client"]`）、`cordis.patch.yml`、`locale/{en,zh}.json`、`icon.svg`、tsconfig（host/client）、`scripts/build-client.mjs`（esbuild → `window.__ModuleLoader__.load` 外壳，11 项基线模块 external）。
2. 客户端半：粘贴拦截模块、引用源注册、chip 弹层、user-text 规则与渲染器、locale、样式（全部走 `--dsw-alias-*` 主题变量）。
3. 宿主半：空 `apply`（纯 UI 插件，仅用于组合行与插件页展示）。
4. 安装：App 自带 CLI `dsh plugin --profile desktop add <工程目录>`（先完全退出 App），重启后在插件页确认。
5. 验证：见 `docs/verification.md`。
