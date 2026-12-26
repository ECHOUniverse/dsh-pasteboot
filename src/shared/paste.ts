// SPDX-License-Identifier: LicenseRef-MITNC-1.1
// Rights-Reserved: TDM reserved under EU 2019/790 Art. 4(3), subject to LICENSE
/**
 * Pure paste-routing decision.
 *
 * The DOM listener only gathers facts; this function decides whether the
 * payload becomes a folded chip or stays with the official paste intake. It is
 * separate so the matrix can be tested without a composer.
 */

import { isFoldableText } from './lines.js'

/** One paste observation gathered from the DOM event and the live input state. */
export interface PasteFacts {
  /** The event target is inside the official composer contenteditable. */
  readonly insideComposer: boolean
  /** The clipboard carries at least one file item (image/file intake). */
  readonly hasFiles: boolean
  /** `text/plain` payload of the clipboard. */
  readonly text: string
  /** Live `InputState.phase` of the addressed composer. */
  readonly phase: string
}

/** What the interceptor should do with this paste event. */
export type PasteRoute = 'fold' | 'pass'

/**
 * Decide whether a paste folds.
 *
 * @param facts - captured event and input-state facts.
 * @returns `fold` only for plain multi-line text in a plain composer.
 */
export function decidePaste(facts: PasteFacts): PasteRoute {
  if (!facts.insideComposer) return 'pass'
  if (facts.hasFiles) return 'pass'
  if (facts.phase !== 'plain') return 'pass'
  return isFoldableText(facts.text) ? 'fold' : 'pass'
}