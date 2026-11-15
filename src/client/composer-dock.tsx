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

import { CONVERSATION_CONTENT_SELECTOR, REFERENCE_SOURCE } from '../shared/ids.js'
import { lineLabelKey } from '../shared/chat-fold.js'
import { fallbackTranslatorTranslate } from './locale.js'
import { countLines } from '../shared/lines.js'
import { installPasteInterceptor } from './paste.js'
import { PastePreview } from './preview.js'
import type { PasteHost } from './services.js'
import type { InputActionsLike, InputStateLike, TranslateFn } from './types.js'

/** Props supplied by the slot framework plus the plugin's injected host. */
export interface PastebootDockProps {
  /** Addressed Session identity. */
  readonly sessionId: string
  /** Selector hook over the live input state. */
  readonly useInput: <T>(selector: (state: InputStateLike) => T) => T
  /** Stable public input actions of this Session. */
  readonly inputActions: InputActionsLike
  /** Translator bound to the pasteboot namespace. */
  readonly t: TranslateFn
  /** Plugin host facade injected at registration. */
  readonly host: PasteHost
}

/**
 * Render the paste dock.
 * @param props - session identity, input state/actions, translator and host.
 * @returns a hidden marker plus the portalled preview when one is open.
 */
export function PastebootDock(props: PastebootDockProps) {
  const { sessionId, useInput, inputActions, t, host } = props
  const translate: TranslateFn = typeof t === 'function' ? t : fallbackTranslatorTranslate
  const live = useInput((state) => state)
  const markerRef = useRef<HTMLSpanElement | null>(null)

  // The listener is installed once per dock lifetime; every callback reads the
  // latest props through this ref instead of re-registering on each keystroke.
  const current = useRef({ sessionId, inputActions, translate, host, phase: live.phase })
  current.current = { sessionId, inputActions, translate, host, phase: live.phase }

  useEffect(() => {
    return installPasteInterceptor({
      getSession: () => {
        const snapshot = current.current
        const marker = markerRef.current
        return {
          sessionId: snapshot.sessionId,
          actions: snapshot.inputActions,
          phase: snapshot.phase,
          container: marker === null ? null : marker.closest(CONVERSATION_CONTENT_SELECTOR),
        }
      },
      tryFold: (text) => {
        const snapshot = current.current
        const lines = countLines(text)
        const label = snapshot.translate(lineLabelKey(lines), { count: lines })
        return snapshot.host.insertFolded(snapshot.sessionId, snapshot.inputActions, text, label)
      },
    })
  }, [])

  const request = useSyncExternalStore(host.preview.subscribe, host.preview.getSnapshot, host.preview.getSnapshot)
  const open = request !== null && request.sessionId === sessionId

  const occurrenceFor = (ref: string, chipIndex: number): number | undefined => {
    const chips = live.occurrences.filter((occurrence) => occurrence.source === REFERENCE_SOURCE)
    const preferred = chips[chipIndex]
    if (preferred !== undefined && preferred.clipboardText === ref) return preferred.occurrenceId
    const matching = chips.find((occurrence) => occurrence.clipboardText === ref)
    return matching === undefined ? undefined : matching.occurrenceId
  }

  const failNotice = (): void => {
    try {
      host.sessionInput(sessionId)?.notify('error', translate('notice.rewriteFailed'))
    } catch {
      // A missing notice surface must not break the popover.
    }
  }

  const popover = open
    ? createPortal(
        <PastePreview
          request={request}
          live={live}
          t={translate}
          onSave={(text: string) => {
            const occurrenceId = occurrenceFor(request.ref, request.chipIndex)
            if (occurrenceId === undefined) return false
            const lines = countLines(text)
            const ok = host.rewrite(sessionId, live, occurrenceId, {
              kind: 'replace',
              replacement: { ref: text, label: translate(lineLabelKey(lines), { count: lines }), clipboardText: text },
            })
            if (!ok) failNotice()
            return ok
          }}
          onInsertBack={() => {
            const occurrenceId = occurrenceFor(request.ref, request.chipIndex)
            if (occurrenceId === undefined) return false
            const ok = host.rewrite(sessionId, live, occurrenceId, { kind: 'expand' })
            if (!ok) failNotice()
            return ok
          }}
          onClose={() => {
            host.preview.close()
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