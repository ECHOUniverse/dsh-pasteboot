// SPDX-License-Identifier: LicenseRef-MITNC-1.1
// Rights-Reserved: TDM reserved under EU 2019/790 Art. 4(3), subject to LICENSE
/**
 * Client dictionaries owned by the pasteboot locale namespace.
 *
 * `locale/en.json` and `locale/zh.json` carry the installed-plugin metadata
 * plus the same ui keys used to seed the plugin page; this module is the
 * runtime source of truth the Client locale service registers.
 */

import { lineLabelKey } from '../shared/chat-fold.js'
import type { TranslateFn } from './types.js'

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
  'chat.hint': 'Click to expand pasted content',
  'chat.collapse': 'Click to collapse',
  'notice.rewriteFailed': 'Could not update the draft; nothing changed',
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
  'chat.hint': '点击展开粘贴内容',
  'chat.collapse': '点击收起',
  'notice.rewriteFailed': '无法更新草稿，内容未改变',
}

/** Dictionary key union. */
export type LocaleKey = keyof typeof en

/** Dictionaries registered under the pasteboot namespace. */
export const dictionaries = { en, zh } as const

/** Replace `{name}` placeholders the way the host translator does. */
function interpolate(template: string, params?: Record<string, string | number>): string {
  if (params === undefined) return template
  return template.replace(/\{(\w+)\}/gu, (match, name: string) => {
    const value = params[name]
    return value === undefined ? match : String(value)
  })
}

/**
 * Translator used when the host injected no `t`.
 *
 * Renderers must be total: a throw abdicates the keyed slot and degrades the
 * whole transcript to plain text. Falling back to the Simplified Chinese
 * dictionary keeps every key covered instead of leaking raw keys.
 *
 * @param key - dictionary key.
 * @param params - placeholder values.
 * @returns localized text, or the key when it is unknown.
 */
export const fallbackTranslator: TranslateFn = (key, params) => {
  const template = (zh as Record<string, string>)[key]
  return template === undefined ? key : interpolate(template, params)
}

/**
 * Build the chip label for a line count.
 *
 * @param translate - host-bound translator (or {@link fallbackTranslator}).
 * @param lines - counted lines.
 * @returns localized label such as `12 行` / `12 lines`.
 */
export function formatLineLabel(translate: TranslateFn, lines: number): string {
  return translate(lineLabelKey(lines), { count: lines })
}
