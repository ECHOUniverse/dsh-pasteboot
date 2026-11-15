/**
 * Composer dock occupant.
 *
 * The composer declares `conversation.composer.dock` for session-scoped ambient
 * entries. This occupant renders no visible chrome (a hidden marker plus the
 * portalled popover), and exists to hold the two things a plugin cannot get
 * any other way: the live `inputActions` face and the composer's DOM node for
 * the paste listener.
 */

import { useEffect, useRef, useSyncExternalStore } from 'react'
import { createPortal } from 'react-dom'

import { findPasteChipId } from '../shared/draft.js'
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
 * Render the paste dock.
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