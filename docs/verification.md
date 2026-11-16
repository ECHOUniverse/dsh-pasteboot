# pasteboot 验证清单

前置：工程已 build，且已用 App 自带 CLI 安装到 desktop profile（`dsh plugin --profile desktop add <目录>`），并完全重启 App。

## A. 插件已加载

1. 设置 → 插件：出现「粘贴折叠 / Pasteboot」，标题/描述/图标来自 `locale/*.json` + `icon.svg`。
2. 渲染进程 DevTools console 无 `client bundle not found` / `slot entry crashed` 报错。
3. `/Users/hanxu/.dsh/profiles/desktop/package.json` 的 `dsh.profile.bundles` 含 `@hanxu131/dsh-pasteboot`，`node_modules/@hanxu131/dsh-pasteboot` 为符号链接。

## B. 输入框折叠

| # | 操作 | 期望 |
| --- | --- | --- |
| B1 | 复制 3 行文本粘贴 | 出现单行 chip「3 行」，输入框高度不增加 |
| B2 | 复制单行文本粘贴 | 原样插入，不折叠 |
| B3 | 复制 2 行文本，末尾带空行 | chip 显示「2 行」（忽略末尾空行） |
| B4 | 选中已有文字后粘贴多行 | 选区被替换成 chip |
| B5 | 单击 chip | 弹层显示完整原文，可全选复制 |
| B6 | 弹层 →「编辑」→ 改内容 → 保存 | 弹层关闭，chip 行数更新，仍为单行 |
| B7 | 弹层 →「把原文插回输入框」 | chip 变为普通多行文本 |
| B8 | 粘贴多行后发送 | 模型收到的用户消息文本与原文一字不差（对照聊天记录/请求详情） |
| B9 | 粘贴后切走会话再回来 | chip 仍在、行数正确（草稿持久化恢复） |
| B10 | 复制 chip | 得到完整原文 |
| B11 | 在 /命令模式或发送中粘贴 | 放行默认行为，不折叠、不报错 |
| B12 | 粘贴图片/文件 | 走官方 intake，不折叠 |
| B13 | 新会话（hero / blank session）输入框粘贴 3 行 | 出现单行 chip「3 行」，不插入多行文本 |
| B14 | 点进已有会话（普通 composer）粘贴 3 行 | 出现单行 chip「3 行」（回归，确认未因换槽位丢失） |

## C. 气泡折叠

| # | 操作 | 期望 |
| --- | --- | --- |
| C1 | 发送一条多行消息 | 聊天记录里显示单行 chip「N 行」 |
| C2 | 点击 chip | 就地展开为原文（保留换行），再点收起 |
| C3 | 切换会话再回来 | 默认折叠（展开状态不记忆） |
| C4 | 单行用户消息 | 不折叠，原样显示 |
| C5 | 含 @文件 / /skill 引用的多行消息 | 折叠为 chip；展开后为纯文本（引用 chip 样式不再出现） |
| C6 | 历史会话（插件启用前的消息） | 多行消息同样折叠 |

## D. 降级与回归

| # | 场景 | 期望 |
| --- | --- | --- |
| D1 | 插件页停用插件 | 粘贴与气泡恢复官方行为 |
| D2 | 任一步插入失败（人为注入异常） | 退化为普通文本粘贴，内容不丢 |
| D3 | 主题切换（亮/暗） | chip 与弹层跟随主题变量，无硬编码颜色 |
| D4 | 空会话/无会话聚焦 | 不出现监听报错 |

## E. 自动化

- `pnpm run typecheck` 通过。
- `node scripts/build-client.mjs` 产出的 `lib/client.js` 以 `window.__ModuleLoader__.load(` 开头，含 `factory`，且不含 `Minified React error`。
