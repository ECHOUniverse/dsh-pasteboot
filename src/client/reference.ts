// SPDX-License-Identifier: LicenseRef-MITNC-1.1
// Rights-Reserved: TDM reserved under EU 2019/790 Art. 4(3), subject to LICENSE
/**
 * The `@` reference source that owns a folded-paste chip.
 *
 * Registration is what makes submission possible: the input machine routes
 * every chip occurrence to the source of the same name when the draft is
 * serialized, and the codec here expands the chip back into the exact original
 * text. The same source receives the first click on the chip and opens the
 * preview popover instead of showing a menu.
 */

import { REFERENCE_SOURCE } from '../shared/ids.js'
import type { ChipAnchorTracker } from './chip-anchor.js'
import type { PreviewStore } from './preview-store.js'
import type { ClientSessionContextLike, ReferencePreviewLike, TriggerSourceLike } from './types.js'

/** Menu order of the source: after the shipped `@` sources. */
const SOURCE_ORDER = 100

/** Dependencies of the reference source. */
export interface PasteSourceDeps {
  /** Popover store filled by `openReference`. */
  readonly preview: PreviewStore
  /** Tracked rectangle/index of the chip the user clicked. */
  readonly anchors: ChipAnchorTracker
}

/**
 * Create the reference source.
 * @param deps - preview store and click tracker.
 * @returns the source handed to `inputTriggers.registerSource`.
 */
export function createPasteSource(deps: PasteSourceDeps): TriggerSourceLike {
  return {
    trigger: '@',
    name: REFERENCE_SOURCE,
    order: SOURCE_ORDER,
    // The source ships no candidates; an empty group must not add a menu row.
    showGroupTitle: false,
    candidates: async () => [],
    onPick: () => undefined,
    codec: {
      // Clipboard projection of the chip is the chip's own clipboardText; this
      // member is kept for the pipeline contract.
      clipboardText: (ref: string) => ref,
      // Submission: one chip serializes to exactly the original text.
      serialize: async (ref: string) => ref,
    },
    openReference: (session: ClientSessionContextLike, reference: ReferencePreviewLike) => {
      const sessionId = session === undefined || session === null ? '' : session.sessionId
      if (typeof sessionId !== 'string' || sessionId.length === 0) return false
      const ref = typeof reference.ref === 'string' ? reference.ref : ''
      if (ref.length === 0) return false
      const anchor = deps.anchors.take()
      deps.preview.open(sessionId, ref, anchor === null ? null : anchor.rect, anchor === null ? 0 : anchor.index)
      return true
    },
  }
}