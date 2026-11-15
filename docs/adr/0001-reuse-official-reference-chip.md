# ADR 0001：用官方引用 chip 承载「粘贴折叠块」，而不是自绘折叠组件

- 状态：已接受（2026-11-15）
- 相关：`docs/design.md`、`CONTEXT.md`

## 背景

需求是「粘贴的多行内容在输入框里只显示一行 x 行」。输入框是 DSH 的 Lexical 编辑器，插件拿不到 editor 句柄（`SessionInputShell.editor` 包内私有，`ComposerKeyboard` 标注 package-internal），因此不能自定义编辑器节点或样式。

可行的官方面只有两类：
1. 纯文本类动作：`inputActions.insertText` / `insertQuote`（插入纯文本或原子 quote；quote 提交时按 Markdown 引用序列化，会改变模型看到的格式）；
2. 引用 chip：`insertReference` 插入官方 `ReferenceChipNode`，由 `codec.serialize` 在提交时展开成模型文本，首击由 `openReference` 路由到来源方。

## 决策

用官方引用 chip 承载粘贴折叠块：

- chip 的 `label` = 行数（如「12 行」），`appearance` 省略（纯文字，不借用 file/session 语义）；
- `ref`、`clipboardText` 都直接等于粘贴原文，`codec.serialize(ref) = ref`；
- 首击由本插件的 `openReference` 打开只读弹层，提供复制/编辑/插回输入框；
- 粘贴在 `document` capture 阶段接管，失败时降级为普通文本插入。

## 为什么不选其它方案

- **自绘 chip / 自定义 Lexical 节点**：没有 editor 句柄，官方文档也要求插件不要替换 app root 或读别的插件 DOM。
- **quote 节点**：`insertQuote` 虽是现成原子块，但提交时按 Markdown 引用加前缀，**改变了模型收到的格式**，违反「一字不差」。
- **不折叠，只做输入框高度限制（CSS）**：无法表达「只显示一行」且会干扰光标与滚动，效果也不像官方 chip。

## 后果

- 形态受官方 chip 限制：单行、240px 上限、无法显示正文 —— 与需求一致；且 `appearance` 省略时官方会对文本引用渲染 `@` 标记前缀（实现后确认，见 docs/implementation-notes.md D2）。
- 「编辑」只能整段重写草稿（官方只暴露 `setDraft`/`insertText`），光标会落在草稿末尾，chip 仍保持折叠。
- 撤销不归插件管：`Ctrl+Z` 会删掉 chip、原文不恢复（已确认不处理）。
- 依赖内部契约（slot、data 属性、`ctx.conversation.input`），DSH 升级需回归。