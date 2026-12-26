// SPDX-License-Identifier: LicenseRef-MITNC-1.1
// Rights-Reserved: TDM reserved under EU 2019/790 Art. 4(3), subject to LICENSE
/**
 * Document-level paste interception.
 *
 * The official composer listens for `paste` on its contenteditable root and
 * dispatches `PASTE_COMMAND`. A capture-phase listener on `document` runs
 * first, so this module can insert the folded chip and then suppress the
 * official handler.
 *
 * Ordering matters: suppression is applied only after the insertion actually
 * succeeded. Both `preventDefault` and `stopImmediatePropagation` are
 * irreversible, so attempting them first would destroy the default-paste
 * fallback whenever the chip path failed.
 */

import { COMPOSER_INPUT_SELECTOR } from '../shared/ids.js'
import { decidePaste } from '../shared/paste.js'

/** Live snapshot of the Session a dock instance belongs to. */
export interface PasteSessionSnapshot {
  /** Addressed Session id. */
  readonly sessionId: string
  /** Live input phase (`plain` is the only foldable phase). */
  readonly phase: string
  /** Conversation body that owns this dock, used to scope the listener. */
  readonly container: Element | null
}

/** Options for the paste interceptor. */
export interface PasteInterceptorOptions {
  /** @returns the live Session snapshot for this composer. */
  getSession(): PasteSessionSnapshot
  /**
   * Attempt the chip insertion.
   * @param text - exact clipboard text.
   * @returns whether content was inserted (chip or plain-text fallback).
   */
  tryFold(text: string): boolean
}

/** Collect whether the clipboard carries file items (image/file intake wins). */
function clipboardHasFiles(data: DataTransfer): boolean {
  if (data.files !== undefined && data.files.length > 0) return true
  if (typeof data.items === 'undefined' || data.items === null) return false
  for (const item of Array.from(data.items)) {
    if (item.kind === 'file') return true
  }
  return false
}

/**
 * Install the capture-phase paste listener.
 *
 * @param options - live Session lookup and the insertion callback.
 * @returns disposer removing the listener.
 */
export function installPasteInterceptor(options: PasteInterceptorOptions): () => void {
  if (typeof document === 'undefined') return () => {}
  const onPaste = (event: Event): void => {
    const paste = event as ClipboardEvent
    const raw = paste.target
    const target = raw instanceof Element ? raw : raw instanceof Node ? raw.parentElement : null
    if (target === null) return
    const editor = target.closest(COMPOSER_INPUT_SELECTOR)
    if (editor === null) return
    const data = paste.clipboardData
    if (data === null) return
    const session = options.getSession()
    const insideComposer = session.container === null ? true : session.container.contains(editor)
    const text = data.getData('text/plain')
    const route = decidePaste({
      insideComposer,
      hasFiles: clipboardHasFiles(data),
      text,
      phase: session.phase,
    })
    if (route !== 'fold') return
    if (!options.tryFold(text)) return
    // The insertion is committed: take the event away from the official
    // handler (which would otherwise paste the same text again).
    paste.preventDefault()
    paste.stopImmediatePropagation()
  }
  document.addEventListener('paste', onPaste, true)
  return () => {
    document.removeEventListener('paste', onPaste, true)
  }
}