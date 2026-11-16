# pasteboot 实现计划（内部）

> 目标：按 `docs/design.md` 实现 DSH 客户端插件 `@hanxu131/dsh-pasteboot`。
> 本文件是执行计划，不是用户文档；结论以官方安装包源码与 `docs/research/*.md` 为准。
> **后续变更（2026-11-16）**：气泡折叠已改为「发送瞬间记录驱动」（见 `docs/design.md`「聊天记录方案」、`docs/implementation-notes.md` §3）。本文 §4.4 的「`from===0` 才返回整段节点」规则仅对旧实现成立；当前规则按记录区段返回候选，只要满足 `start >= from`。

## 1. 形态

- 纯客户端插件的**双半**工程（与现有 regeneratetitle-dsh 同构）：
  - 宿主半 `src/host/index.ts`：空 `apply`，只为组合行与插件页展示存在；
  - 客户端半 `src/client/**`：所有功能，esbuild 打成 `lib/client.js`（`window.__ModuleLoader__.load` 外壳）。
- 无宿主服务、无 Remote、无 Agent 工具；不写会话数据。

## 2. 文件布局

```
package.json            # dsh.bundle.patch + dsh.client + exports("./client")
cordis.patch.yml        # insert 一条 pasteboot 行
tsconfig.json / tsconfig.host.json / tsconfig.client.json
scripts/build-client.mjs
locale/{en,zh}.json     # 插件页 meta + UI 文案
icon.svg
src/shared/ids.ts       # 常量：namespace / rule id / source name / slot id
src/shared/lines.ts     # 纯函数：行数、是否折叠
src/shared/draft.ts     # 纯函数：草稿重建计划、行数 label
src/host/index.ts       # 空 apply
src/client/index.ts     # apply：locale、rule、slots、source 的注册与清理
src/client/types.ts     # 官方服务的结构化最小类型（不 import DSH 包）
src/client/locale.ts    # en/zh 词典
src/client/styles.ts    # 样式（全部 --dsw-alias-* 变量）
src/client/paste.ts     # 粘贴拦截 + 插入 + 降级
src/client/reference.ts # '@' 引用源（codec / openReference）
src/client/runtime.ts   # 插入与结构化草稿重写（可降级）
src/client/preview-store.ts # 预览弹层状态（observable）
src/client/chip-anchor.ts   # chip 点击锚点追踪
src/client/preview.tsx  # 弹层（portal 到 body）
src/client/composer-dock.tsx # conversation.composer.dock 挂载点（渲染 null / 弹层）
src/client/chat-rule.ts # UserTextRule(id: paste-fold)
src/client/chat-chip.tsx# conversation.user.text.node key=paste-fold 渲染器
test/*.test.mjs         # node:test 纯函数 + 打包产物 + apply 假 ctx 集成
```

## 3. 关键契约（来自官方安装包，详见 docs/research）

- 粘贴拦截：`document` capture 阶段 `paste`，目标命中 `[data-composer-input]`；纯文本且 ≥2 行且 phase==='plain' 时 `preventDefault()` + `stopImmediatePropagation()` 接管。
- 插入 chip：`span = inputActions.captureInsertion()` → `ctx.conversation.input.for(ctx.sessions.scope(sessionId)).insertReference({source:'paste',ref:text,label:'N 行',clipboardText:text}, span)`。
- 引用源：`ctx.inputTriggers.registerSource({trigger:'@', name:'paste', candidates: async()=>[], onPick:()=>undefined, codec:{serialize(ref){return ref}, clipboardText(ref){return ref}}, openReference(session,{ref}){...}})`。
- 失败降级：任何一步失败 → `inputActions.insertText(text, freshSpan)`；仍失败则放弃（不吞 chars）。
- 聊天：`ctx.uiConversation.userText.register(rule)`，rule id `paste-fold`，order 100；`ctx.slots.inject('conversation.user.text.node', () => ctx.slots.register({name, key:'paste-fold', priority:100, locale}, Chip))`。
- 弹层：`openReference` 只写状态并返回 true；dock 组件订阅状态，portal 渲染到 body，按点击时的 chip DOM 锚点定位。

## 4. 决策

1. **一行 chip 用官方 ReferenceChipNode**（已由 design.md/ADR 决定），label = 行数。
2. **编辑保存后的原地更新**：官方只暴露整段 `setDraft` / `insertText` / `insertReference`。采用「重建草稿」顺序插入：`setDraft('')` 后按当前草稿的 occurrence 顺序逐段 `insertText` / `insertReference`，目标 chip 用新文本重建；光标落在草稿末尾（design 已声明该限制）。
3. **插回原文**：同样的重建流程，把目标 chip 段替换为普通文本（保持其他 chip）。
4. **气泡规则 order=100**：与 design 一致；`match(text, from)` 仅在 `from===0` 时返回整段节点，`from>0` 返回 undefined（避免 start<from 的非法候选导致整段渲染回退）。已知边界：消息以引用 token 开头时该消息不折叠。
5. **缩略场景**：渲染器在 `interactive===false`（QueueDock 预览/历史缩略）只渲染静态 chip，不挂展开状态，保证幂等。

## 5. 测试（TDD 接缝）

先写失败测试，再实现：
1. `lines.test.mjs`：行数/折叠判定边界（CRLF、尾部空行、单行、空串）。
2. `draft.test.mjs`：occurrence 重建计划（含目标替换、多 chip、首尾位置）。
3. `chat-rule.test.mjs`：rule.match 契约（from=0/from>0、行数<2、data JSON）。
4. `bundle.test.mjs`：`lib/client.js` 外壳（`window.__ModuleLoader__.load`、id、factory），用假 `window`/假 `ctx` 调 `apply` 验证注册顺序与 disposer。
5. 纯 UI 渲染器用 jsdom + react-dom/client 做最小行为测试（点击展开/收起），若成本过高则降级为纯函数 + DOM 无关断言。

## 6. 验收命令

```
npm run typecheck
npm run build
node --test test/*.test.mjs
```

## 7. 交付

- 类型检查/构建/测试通过；
- `/code-review` 审查后提交到当前分支；
- 人工验收走 `docs/verification.md`（需安装 + 重启 App）。