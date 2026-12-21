# pasteboot

在 DSH Desktop 的输入框里粘贴多行文本，折叠成一行官方引用 chip「N 行」；已发送的多行用户消息在聊天记录里折叠成同款 chip，点击就地展开。

[![License: MITNC-1.0](https://img.shields.io/badge/License-MITNC--1.0-red.svg)](LICENSE)

**所有内容一律完整发送给模型；折叠是纯展示层行为。**

## 功能

- **输入框**：粘贴 ≥2 行纯文本 → 单行 chip（只显示行数）。点击 chip 打开预览弹层：全文、复制、「编辑」（保存后 chip 原地更新、仍保持折叠）、「把原文插回输入框」。
- **聊天记录**：已发送的多行用户消息 → 同款单行 chip，点击就地展开/收起；展开状态不入档，进入会话默认折叠。
- **一字不差**：发送给模型的内容与粘贴原文完全一致（chip 由官方引用源 `paste` 在提交时展开成原文）；不改动消息、不影响复制/持久化。

非目标：不折叠单行粘贴、不折叠手动回车敲出的多行草稿（输入框侧）；不做摘要、不截断、不拒绝超长内容；不提供设置页（启用/停用走「设置 → 插件」）。

## 安装

前置：DSH Desktop（`@deepseek-ai/dsh >= 0.2.2-rc.1 < 0.3.0-0`）。

```bash
# 1. 构建
npm install
npm run build
```

**安装（推荐）**：完全退出 App → 打开 App → 设置 → 插件 → 添加插件 → 选择本工程目录。
插件管理器会自动把本包加入 desktop profile 的 `dsh.profile.bundles`，重启后在插件页确认「粘贴折叠」已启用。

**安装（CLI）**：

```bash
# 先完全退出 App；该命令只把包加进 profile 的依赖，不会自动启用
dsh plugin --profile desktop add /path/to/pasteboot-dsh
```

然后打开 App → 设置 → 插件 → 启用「粘贴折叠」。

停用：设置 → 插件 → 停用本插件；粘贴与气泡立即恢复官方行为（重新启用后刷新页面）。

## 结构

```
lib/host/index.js      宿主半：空 apply（纯 UI 插件，仅用于组合行与插件页）
lib/client.js          客户端半：__ModuleLoader__ 产物（粘贴拦截 / 引用源 / 弹层 / 气泡折叠）
src/shared/            纯函数：行数、折叠判定、草稿重建、user-text 规则
src/client/            Client half 源码
locale/{en,zh}.json    插件页元数据与 UI 文案
docs/design.md         设计说明（需求与官方扩展点）
docs/verification.md   人工验收清单
docs/implementation-notes.md  实现取舍与已知偏差
```

## 开发

```bash
npm run typecheck     # host + client 类型检查
npm run build         # tsc host 半 + esbuild client 产物
npm test              # 构建 + 编译测试副本 + node:test 全部用例
```

自动化覆盖：行数/折叠判定、草稿重建（含多 chip）、粘贴拦截顺序（成功才阻止默认粘贴）、宿主降级链、聊天规则、渲染器展开/收起、bundle 外壳与 registrations、locale 键一致性。

## 已知限制

- chip 是官方单行引用 chip：只显示行数、显示官方文本引用的 `@` 标记、没有可定制的正文。
- 官方 chip 插入会补一个尾随空格：粘贴在草稿中间时，原文与后文之间会多一个空格（粘贴到空草稿时消息末尾空格会被发送前裁剪）。
- 「编辑」通过整段结构化重写草稿实现，保存后光标落到草稿末尾；带 quote 块时该块会退化为普通文本（官方未暴露 quote 投影）。
- 撤销：`Ctrl+Z` 会删掉 chip 且原文不回来（官方未暴露撤销栈，已确认不处理）。
- 气泡折叠按文本行数判定，无法区分手打多行；含 `@文件` / `/skill` 引用的多行消息整体折叠，展开后以纯文本显示；**开头即被更高优先级官方规则命中的消息**（`@[...]` 会话引用、`> ` 引用块、凭据 token 等）不折叠（规则只能覆盖整段文本）。
- 停用插件后，草稿里已存在的粘贴 chip 会失去序列化来源，该草稿发送被官方阻塞（草稿保留，删掉 chip 或重新启用即恢复）。
- 编辑/插回采用结构化重写，不携带官方 command chip 与 quote 块；含这两者的草稿在编辑后会退化为普通文本（文本内容不丢）。
- 冷启动、尚未建立会话的 hero 输入框（`sessionId` 未定义、contentEditable=false）本就不接受输入，因此不涉及折叠；blank session（会话已建立但还没有消息、仍是 hero 视图）下粘贴已照常折叠。
- 依赖官方内部契约（slot 名、data 属性、contract 类型），升级 DSH 后需回归验证。

## 安全与隐私

插件不联网、不读剪贴板以外的数据、不写会话数据；全部内容只在本机客户端渲染层处理。

## 许可证

MITNC-1.0，见 [LICENSE](LICENSE)。
