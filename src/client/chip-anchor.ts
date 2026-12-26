// SPDX-License-Identifier: LicenseRef-MITNC-1.1
// Rights-Reserved: TDM reserved under EU 2019/790 Art. 4(3), subject to LICENSE
/**
 * Click tracking for the chip that opened a preview.
 *
 * `openReference` runs inside the editor's click command dispatch, so a
 * capture-phase listener on `document` has already seen the click and can
 * record the chip element (and its position among the composer's paste chips)
 * before the callback needs it.
 */

import { COMPOSER_CHIP_SELECTOR, CONVERSATION_CONTENT_SELECTOR, REFERENCE_SOURCE } from '../shared/ids.js'
import type { AnchorRect } from './preview-store.js'

/** One measured chip click. */
export interface ChipAnchor {
  /** Screen-space rectangle of the clicked chip. */
  readonly rect: AnchorRect
  /** Index of that chip among the composer's paste chips, in DOM order. */
  readonly index: number
}

/** Reads and clears the chip element of the click that opened a preview. */
export interface ChipAnchorTracker {
  /** @returns a disposer that removes the DOM listener. */
  install(): () => void
  /** @returns the pending click's chip rectangle and index, consuming it. */
  take(): ChipAnchor | null
}

/**
 * Create the chip click tracker.
 *
 * @returns the tracker the reference source consumes.
 */
export function createChipAnchorTracker(): ChipAnchorTracker {
  let element: Element | null = null
  return {
    install: () => {
      if (typeof document === 'undefined') return () => {}
      const onClick = (event: Event): void => {
        const target = event.target
        if (!(target instanceof Element)) return
        const chip = target.closest(COMPOSER_CHIP_SELECTOR)
        if (chip === null || chip.getAttribute('data-composer-chip') !== REFERENCE_SOURCE) return
        if (chip.closest(CONVERSATION_CONTENT_SELECTOR) === null) return
        element = chip
      }
      document.addEventListener('click', onClick, true)
      return () => {
        document.removeEventListener('click', onClick, true)
      }
    },
    take: () => {
      const chip = element
      element = null
      if (chip === null || !chip.isConnected) return null
      const scope = chip.closest(CONVERSATION_CONTENT_SELECTOR) ?? document
      const siblings = Array.from(scope.querySelectorAll(COMPOSER_CHIP_SELECTOR)).filter(
        (candidate) => candidate.getAttribute('data-composer-chip') === REFERENCE_SOURCE,
      )
      const rect = chip.getBoundingClientRect()
      return {
        rect: { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom, width: rect.width, height: rect.height },
        index: Math.max(0, siblings.indexOf(chip)),
      }
    },
  }
}
