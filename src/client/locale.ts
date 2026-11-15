/**
 * Client dictionaries owned by the pasteboot locale namespace.
 *
 * `locale/en.json` and `locale/zh.json` carry the installed-plugin metadata
 * plus the same ui keys for the plugin page; this module is the runtime source
 * of truth the Client locale service registers.
 */

/** English copy (key-set source of truth). */
export const en = {
  'chip.lines': '{count} lines',
  'chip.linesOne': '1 line',
  'preview.title': 'Pasted content',
  'preview.lineCount': '{count} lines',
  'preview.copy': 'Copy',
  'preview.copied': 'Copied',
  'preview.edit': 'Edit',
  'preview.save': 'Save',
  'preview.cancel': 'Cancel',
  'preview.insertBack': 'Insert the original into the composer',
  'preview.close': 'Close',
  'chat.hint': 'Click to expand',
  'chat.collapse': 'Click to collapse',
  'notice.rewriteFailed': 'Could not update the draft; nothing changed',
  'notice.insertFailed': 'Paste failed. Please try again',
} as const

/** Simplified Chinese copy. */
export const zh: Record<keyof typeof en, string> = {
  'chip.lines': '{count} 行',
  'chip.linesOne': '1 行',
  'preview.title': '粘贴内容',
  'preview.lineCount': '共 {count} 行',
  'preview.copy': '复制',
  'preview.copied': '已复制',
  'preview.edit': '编辑',
  'preview.save': '保存',
  'preview.cancel': '取消',
  'preview.insertBack': '把原文插回输入框',
  'preview.close': '关闭',
  'chat.hint': '点击展开全文',
  'chat.collapse': '点击收起',
  'notice.rewriteFailed': '无法更新草稿，内容未改变',
  'notice.insertFailed': '粘贴失败，请重试',
}

/** Dictionary key union. */
export type LocaleKey = keyof typeof en

/** Dictionaries registered under the pasteboot namespace. */
export const dictionaries = { en, zh } as const

/** Safe translator used when the host injected no `t` (keeps renderers total). */
export const fallbackTranslatorTranslate = (key: string, params?: Record<string, string | number>): string => {
  if (key === 'chip.lines') return String(params?.count ?? 0) + ' 行'
  if (key === 'chip.linesOne') return '1 行'
  if (key === 'chat.hint') return '点击展开全文'
  if (key === 'chat.collapse') return '点击收起'
  return key
}
