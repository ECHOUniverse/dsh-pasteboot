/**
 * Transcript fold rule: one pure candidate matcher.
 *
 * The conversation text layer turns plain user text into inline nodes by
 * asking every registered rule for the nearest candidate at or after a cursor.
 * This rule claims the whole original text when it spans at least two lines;
 * the matching keyed renderer draws the folded chip.
 */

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

/** Structural subset of the official `UserTextRule` this plugin registers. */
export interface PasteFoldRule {
  readonly id: typeof FOLD_RULE_ID
  readonly order: number
  /**
   * @param text - complete original user text.
   * @param from - inclusive cursor of the reconciliation step.
   * @returns the whole-text node, or `undefined` when this text does not fold.
   */
  match(text: string, from: number): PasteFoldNode | undefined
}

/**
 * Create the transcript fold rule.
 *
 * The node always covers the whole text, so the rule can only answer at the
 * document start. Any later `from` means an earlier same-start rule (for
 * example a session reference) already claimed that prefix; returning
 * `undefined` keeps the remaining text intact instead of throwing a range
 * error that would drop the whole message back to raw text.
 *
 * @returns the rule definition handed to `uiConversation.userText.register`.
 */
export function createPasteFoldRule(): PasteFoldRule {
  return {
    id: FOLD_RULE_ID,
    order: FOLD_RULE_ORDER,
    match(text: string, from: number): PasteFoldNode | undefined {
      if (from !== 0) return undefined
      const lines = countLines(text)
      if (lines < MIN_FOLD_LINES) return undefined
      return { id: FOLD_RULE_ID, start: 0, end: text.length, data: { lines } }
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
