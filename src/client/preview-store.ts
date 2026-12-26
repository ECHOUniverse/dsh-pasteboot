// SPDX-License-Identifier: LicenseRef-MITNC-1.1
// Rights-Reserved: TDM reserved under EU 2019/790 Art. 4(3), subject to LICENSE
/**
 * Observable state behind the composer preview popover.
 *
 * The official `openReference` callback only receives the chip's owner id, so
 * the plugin opens its own popover for the clicked chip; this tiny store is the
 * bridge between that callback (outside React) and the dock component.
 */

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
