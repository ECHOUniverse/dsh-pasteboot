/**
 * Popover state and chip-anchor tracking.
 *
 * The official `openReference` callback only receives the chip's owner id, so
 * the plugin tracks the most recent click on its own chip to position the
 * preview next to it. State is deliberately tiny and observable so the dock
 * component can render the popover through `useSyncExternalStore`.
 */

import { COMPOSER_CHIP_SELECTOR, CONVERSATION_CONTENT_SELECTOR, REFERENCE_SOURCE } from '../shared/ids.js'

/** Screen-space rectangle of the clicked chip. */
export interface AnchorRect {
  readonly left: number
  readonly top: number
  readonly right: number
  readonly bottom: number
  readonly width: number
  readonly height: number
}

/** One open preview request. */
export interface PreviewRequest {
  /** Session that owns the composer draft. */
  readonly sessionId: string
  /** Original pasted text carried by the chip. */
  readonly ref: string
  /** Screen-space anchor, or null when the chip could not be measured. */
  readonly anchor: AnchorRect | null
  /** Index of the clicked chip among the composer's paste chips. */
  readonly chipIndex: number
  /** Monotonic request id so repeated clicks re-render. */
  readonly seq: number
}

/** Observable store behind the preview popover. */
export interface PreviewStore {
  /** @returns the current request or null; identity-stable while unchanged. */
  getSnapshot(): PreviewRequest | null
  /** @param listener - change callback. @returns unsubscribe. */
  subscribe(listener: () => void): () => void
  /**
   * @param sessionId - owning Session.
   * @param ref - original text.
   * @param anchor - chip rectangle.
   * @param chipIndex - index of the clicked chip among the composer's paste chips.
   */
  open(sessionId: string, ref: string, anchor: AnchorRect | null, chipIndex: number): void
  close(): void
}

/**
 * Create the preview store.
 * @returns the store the dock component and the reference source share.
 */
export function createPreviewStore(): PreviewStore {
  let state: PreviewRequest | null = null
  let seq = 0
  const listeners = new Set<() => void>()
  const emit = (): void => {
    for (const listener of [...listeners]) {
      try {
        listener()
      } catch {
        // A subscriber must never break the chip click path.
      }
    }
  }
  return {
    getSnapshot: () => state,
    subscribe: (listener) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    open: (sessionId, ref, anchor, chipIndex) => {
      seq += 1
      state = { sessionId, ref, anchor, chipIndex, seq }
      emit()
    },
    close: () => {
      if (state === null) return
      state = null
      emit()
    },
  }
}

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
 * The listener runs in the document capture phase, i.e. before the editor's
 * own click command dispatches `openReference`, so the rectangle is available
 * synchronously when the preview request is created.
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
