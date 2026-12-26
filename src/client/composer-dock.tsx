// SPDX-License-Identifier: LicenseRef-MITNC-1.1
// Rights-Reserved: TDM reserved under EU 2019/790 Art. 4(3), subject to LICENSE
/**
 * Input-dock occupant that hosts the paste interceptor.
 *
 * Registered on `conversation.input.dock`, which the conversation renders for
 * every zone that has an editor — no variant gate — so this occupant mounts in
 * both the `hero` and the `composer` variant. That matters because
 * `conversation.composer.dock` is gated to `variant === 'composer'`; hosting the
 * listener there left the hero view of a blank session without any listener, so
 * multi-line pastes fell through to the official default paste.
 *
 * It renders no visible chrome (a hidden marker plus the portalled popover),
 * and exists to hold the two things a plugin cannot get any other way: the live
 * `inputActions` face and the composer's DOM node for the paste listener.
 *
 * The `composer-dock` file name is historical and kept to avoid a wide rename;
 * the slot registration lives in `src/client/index.tsx`.
 */

import { useEffect, useRef, useSyncExternalStore } from 'react'
import { createPortal } from 'react-dom'

import { findPasteChipId } from '../shared/draft.js'
import { captureComposition } from '../shared/fold-record.js'
import { CONVERSATION_CONTENT_SELECTOR } from '../shared/ids.js'
import { countLines } from '../shared/lines.js'
import { installPasteInterceptor } from './paste.js'
import { PastePreview } from './preview.js'
import { fallbackTranslator, formatLineLabel } from './locale.js'
import type { PasteRuntime } from './runtime.js'
import type { InputActionsLike, InputStateLike, TranslateFn } from './types.js'

/** Props supplied by the slot framework plus the plugin's injected runtime. */
export interface PastebootDockProps {
  /** Addressed Session identity. */
  readonly sessionId: string
  /** Selector hook over the live input state. */
  readonly useInput: <T>(selector: (state: InputStateLike) => T) => T
  /** Stable public input actions of this Session. */
  readonly inputActions: InputActionsLike
  /** Translator bound to the pasteboot namespace. */
  readonly t?: TranslateFn
  /** Plugin runtime injected at registration. */
  readonly runtime: PasteRuntime
}

/**
 * Render the paste dock for one Session.
 *
 * The same component is intentionally mounted by both the hero and the docked
 * composer; it keeps no per-variant state, only the listener and the popover.
 * @param props - session identity, input state/actions, translator and runtime.
 * @returns a hidden marker plus the portalled preview when one is open.
 */
export function PastebootDock(props: PastebootDockProps) {
  const { sessionId, useInput, inputActions, runtime } = props
  const translate: TranslateFn = typeof props.t === 'function' ? props.t : fallbackTranslator
  const live = useInput((state) => state)
  const markerRef = useRef<HTMLSpanElement | null>(null)

  // The listener is installed once per dock lifetime; every callback reads the
  // latest props through this ref instead of re-registering on each keystroke.
  const current = useRef({ sessionId, inputActions, translate, runtime, phase: live.phase })
  useEffect(() => {
    current.current = { sessionId, inputActions, translate, runtime, phase: live.phase }
  })

  // The input machine freezes the editor in the 'sending' phase and only clears
  // the draft after the Host accepts it, so this render still holds the exact
  // composition being sent. Record it once per send so the transcript can later
  // fold the pasted ranges (and only those) of this message.
  useEffect(() => {
    if (live.phase !== 'sending') return
    try {
      const capture = captureComposition(live.draft, live.occurrences)
      if (capture !== undefined) runtime.folds.remember(capture)
    } catch {
      // A malformed live state must never break the composer.
    }
  }, [live.phase])

  useEffect(() => {
    return installPasteInterceptor({
      getSession: () => {
        const snapshot = current.current
        const marker = markerRef.current
        return {
          sessionId: snapshot.sessionId,
          phase: snapshot.phase,
          container: marker === null ? null : marker.closest(CONVERSATION_CONTENT_SELECTOR),
        }
      },
      tryFold: (text) => {
        const snapshot = current.current
        return snapshot.runtime.insertFolded(
          snapshot.sessionId,
          snapshot.inputActions,
          text,
          formatLineLabel(snapshot.translate, countLines(text)),
        )
      },
    })
  }, [])

  const request = useSyncExternalStore(runtime.preview.subscribe, runtime.preview.getSnapshot, runtime.preview.getSnapshot)
  const open = request !== null && request.sessionId === sessionId

  const rewrite = (occurrenceId: number, change: Parameters<PasteRuntime['rewrite']>[3]): boolean =>
    runtime.rewrite(sessionId, live, occurrenceId, change)

  const popover = open
    ? createPortal(
        <PastePreview
          request={request}
          t={translate}
          onSave={(text: string) => {
            const occurrenceId = findPasteChipId(live.occurrences, request.chipIndex, request.ref)
            if (occurrenceId === undefined) return false
            return rewrite(occurrenceId, {
              kind: 'replace',
              replacement: {
                ref: text,
                label: formatLineLabel(translate, countLines(text)),
                clipboardText: text,
              },
            })
          }}
          onInsertBack={() => {
            const occurrenceId = findPasteChipId(live.occurrences, request.chipIndex, request.ref)
            if (occurrenceId === undefined) return false
            return rewrite(occurrenceId, { kind: 'expand' })
          }}
          onClose={() => {
            runtime.preview.close()
          }}
        />,
        document.body,
      )
    : null

  return (
    <>
      <span ref={markerRef} className="pbDockMarker" aria-hidden="true" />
      {popover}
    </>
  )
}