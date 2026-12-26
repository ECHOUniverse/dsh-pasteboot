// SPDX-License-Identifier: LicenseRef-MITNC-1.1
// Rights-Reserved: TDM reserved under EU 2019/790 Art. 4(3), subject to LICENSE
/**
 * Transcript fold rule: one pure candidate matcher.
 *
 * The conversation text layer turns plain user text into inline nodes by
 * asking every registered rule for the nearest candidate at or after a cursor.
 * This rule folds only the pasted ranges of a message, looked up by the exact
 * sent text in the composition store; typed text around them stays visible and
 * messages without a composition record (including every message sent before
 * this plugin recorded them) never fold.
 */

import type { FoldSpan } from './fold-record.js'
import { FOLD_RULE_ID, FOLD_RULE_ORDER, MIN_FOLD_LINES } from './ids.js'
import { countLines } from './lines.js'

/** JSON payload carried by one fold node. */
export interface PasteFoldData {
  /** Line count shown on the folded chip. */
  readonly lines: number
}

/** One candidate node returned by the rule. */
export interface PasteFoldNode {
  readonly id: typeof FOLD_RULE_ID
  readonly start: number
  readonly end: number
  readonly data: PasteFoldData
}

/** Looks up the recorded paste spans of one exact sent text. */
export type FoldSpanLookup = (text: string) => readonly FoldSpan[] | undefined

/** Structural subset of the official `UserTextRule` this plugin registers. */
export interface PasteFoldRule {
  readonly id: typeof FOLD_RULE_ID
  readonly order: number
  /**
   * @param text - complete original user text.
   * @param from - inclusive cursor of the reconciliation step.
   * @returns the next recorded paste span at or after `from`, or `undefined`
   * when this text has no record (or no remaining span).
   */
  match(text: string, from: number): PasteFoldNode | undefined
}

/** Read one stored span defensively; malformed rows are skipped, never thrown. */
function normalizeSpan(value: unknown, textLength: number): FoldSpan | undefined {
  if (value === null || typeof value !== 'object') return undefined
  const { start, end } = value as { start?: unknown; end?: unknown }
  if (typeof start !== 'number' || typeof end !== 'number') return undefined
  if (!Number.isInteger(start) || !Number.isInteger(end)) return undefined
  if (start < 0 || end <= start || end > textLength) return undefined
  return { start, end }
}

/**
 * Create the transcript fold rule.
 *
 * Without a lookup (or when it reports no record for the text) nothing folds:
 * the transcript only folds what the composer actually recorded at send time.
 * The rule is total: a throwing lookup, malformed spans and a cursor that has
 * already passed every span all yield `undefined` instead of an exception that
 * would drop the whole message back to raw text.
 *
 * @param lookup - composition lookup, usually `runtime.folds.lookup`.
 * @returns the rule definition handed to `uiConversation.userText.register`.
 */
export function createPasteFoldRule(lookup?: FoldSpanLookup): PasteFoldRule {
  return {
    id: FOLD_RULE_ID,
    order: FOLD_RULE_ORDER,
    match(text: string, from: number): PasteFoldNode | undefined {
      if (lookup === undefined) return undefined
      let spans: readonly FoldSpan[] | undefined
      try {
        spans = lookup(text)
      } catch {
        return undefined
      }
      if (spans === undefined || spans.length === 0) return undefined
      for (const candidate of spans) {
        const span = normalizeSpan(candidate, text.length)
        if (span === undefined) continue
        if (span.end <= from) continue
        if (span.start >= from) {
          const lines = countLines(text.slice(span.start, span.end))
          if (lines < MIN_FOLD_LINES) continue
          return { id: FOLD_RULE_ID, start: span.start, end: span.end, data: { lines } }
        }
        // The cursor sits inside the span (an earlier rule already consumed its
        // prefix): fold only the remaining lines when enough of them survive.
        const lines = countLines(text.slice(from, span.end))
        if (lines < MIN_FOLD_LINES) continue
        return { id: FOLD_RULE_ID, start: from, end: span.end, data: { lines } }
      }
      return undefined
    },
  }
}

/** Locale key used for a chip label with the given line count. */
export type LineLabelKey = 'chip.lines' | 'chip.linesOne'

/**
 * Pick the label key for a line count.
 *
 * @param lines - counted lines.
 * @returns the plural key, or the singular key for exactly one line.
 */
export function lineLabelKey(lines: number): LineLabelKey {
  return lines === 1 ? 'chip.linesOne' : 'chip.lines'
}
