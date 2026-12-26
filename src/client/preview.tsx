// SPDX-License-Identifier: LicenseRef-MITNC-1.1
// Rights-Reserved: TDM reserved under EU 2019/790 Art. 4(3), subject to LICENSE
/**
 * Read-only preview popover for one folded paste chip.
 *
 * Rendered through a portal into the document body (the docked composer clips
 * overflow), positioned above the clicked chip when its rectangle is known.
 * It shows the complete original text with copy / edit / insert-back actions;
 * editing writes the whole structured draft back through the official
 * `setDraft` path, so the chip stays folded and only its line count changes.
 */

import { useEffect, useRef, useState } from 'react'

import { countLines } from '../shared/lines.js'
import type { PreviewRequest } from './preview-store.js'
import type { TranslateFn } from './types.js'

/** Geometry constants for the popover. */
const POPOVER_WIDTH = 420
const EDGE = 12

/** Props of the preview popover. */
export interface PastePreviewProps {
  /** The open request (source text + anchor + chip identity). */
  readonly request: PreviewRequest
  /** Translator bound to the pasteboot namespace. */
  readonly t: TranslateFn
  /**
   * Replace the chip payload.
   * @param text - new original text.
   * @returns whether the draft accepted the rewrite.
   */
  onSave(text: string): boolean
  /**
   * Replace the chip with its plain text.
   * @returns whether the draft accepted the rewrite.
   */
  onInsertBack(): boolean
  /** Close the popover. */
  onClose(): void
}

/** Copy text through the clipboard API with a legacy fallback. */
async function copyText(text: string): Promise<boolean> {
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard !== undefined) {
      await navigator.clipboard.writeText(text)
      return true
    }
  } catch {
    // Fall through to the textarea fallback.
  }
  try {
    if (typeof document === 'undefined') return false
    const area = document.createElement('textarea')
    area.value = text
    area.setAttribute('readonly', '')
    area.style.position = 'fixed'
    area.style.opacity = '0'
    document.body.appendChild(area)
    area.select()
    const copied = typeof document.execCommand === 'function' && document.execCommand('copy')
    area.remove()
    return copied
  } catch {
    return false
  }
}

/**
 * Render the preview popover.
 * @param props - request, live input, translator and the three draft actions.
 * @returns the dialog element.
 */
export function PastePreview(props: PastePreviewProps) {
  const { request, t, onSave, onInsertBack, onClose } = props
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(request.ref)
  const [copied, setCopied] = useState(false)
  const [failed, setFailed] = useState(false)
  const editorRef = useRef<HTMLTextAreaElement | null>(null)

  // A new click on another chip reuses the mounted popover: reset per request.
  useEffect(() => {
    setEditing(false)
    setDraft(request.ref)
    setCopied(false)
    setFailed(false)
  }, [request.seq, request.ref])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        event.stopPropagation()
        onClose()
      }
    }
    document.addEventListener('keydown', onKeyDown, true)
    return () => {
      document.removeEventListener('keydown', onKeyDown, true)
    }
  }, [onClose])

  useEffect(() => {
    if (!editing) return
    const timer = window.setTimeout(() => {
      editorRef.current?.focus()
      editorRef.current?.setSelectionRange(0, 0)
    }, 0)
    return () => {
      window.clearTimeout(timer)
    }
  }, [editing])

  const lines = countLines(draft)
  const viewportWidth = typeof window === 'undefined' ? 1024 : window.innerWidth
  const viewportHeight = typeof window === 'undefined' ? 768 : window.innerHeight
  const width = Math.min(POPOVER_WIDTH, Math.max(280, viewportWidth - EDGE * 2))
  const anchor = request.anchor
  const left = anchor === null
    ? Math.max(EDGE, Math.round((viewportWidth - width) / 2))
    : Math.min(Math.max(EDGE, Math.round(anchor.left)), Math.max(EDGE, viewportWidth - width - EDGE))
  const bottom = anchor === null
    ? Math.round(viewportHeight / 4)
    : Math.min(Math.max(EDGE, Math.round(viewportHeight - anchor.top + 10)), viewportHeight - EDGE)

  const copy = (): void => {
    void copyText(editing ? draft : request.ref).then((ok) => {
      if (!ok) return
      setCopied(true)
      window.setTimeout(() => {
        setCopied(false)
      }, 1200)
    })
  }
  const save = (): void => {
    if (draft === request.ref) {
      onClose()
      return
    }
    if (onSave(draft)) {
      onClose()
      return
    }
    setFailed(true)
  }
  const insertBack = (): void => {
    if (onInsertBack()) {
      onClose()
      return
    }
    setFailed(true)
  }

  return (
    <>
      <div className="pbOverlay" data-pasteboot-overlay="" onMouseDown={onClose} />
      <div
        className="pbPopover"
        role="dialog"
        aria-modal="false"
        aria-label={t('preview.title')}
        data-pasteboot-preview=""
        style={{ left, bottom, width }}
        onMouseDown={(event) => {
          event.stopPropagation()
        }}
      >
        <div className="pbPopoverHeader">
          <span className="pbPopoverTitle">{t('preview.title')}</span>
          <span className="pbPopoverCount">{t('preview.lineCount', { count: editing ? lines : countLines(request.ref) })}</span>
          <button type="button" className="pbPopoverClose" aria-label={t('preview.close')} title={t('preview.close')} onClick={onClose}>
            ×
          </button>
        </div>
        {editing ? (
          <textarea
            ref={editorRef}
            className="pbPopoverEditor"
            value={draft}
            spellCheck={false}
            onChange={(event) => {
              setDraft(event.target.value)
              setFailed(false)
            }}
            aria-label={t('preview.edit')}
          />
        ) : (
          <div className="pbPopoverBody" data-pasteboot-preview-body="">
            {request.ref}
          </div>
        )}
        {failed ? <div className="pbError">{t('notice.rewriteFailed')}</div> : null}
        <div className="pbPopoverFooter">
          {editing ? (
            <>
              <button
                type="button"
                className="pbButton"
                onClick={() => {
                  setEditing(false)
                  setDraft(request.ref)
                  setFailed(false)
                }}
              >
                {t('preview.cancel')}
              </button>
              <span className="pbPopoverSpacer" />
              <button type="button" className="pbButton pbButtonPrimary" onClick={save}>
                {t('preview.save')}
              </button>
            </>
          ) : (
            <>
              <button type="button" className="pbButton" onClick={copy}>
                {copied ? t('preview.copied') : t('preview.copy')}
              </button>
              <button type="button" className="pbButton" onClick={() => setEditing(true)}>
                {t('preview.edit')}
              </button>
              <span className="pbPopoverSpacer" />
              <button type="button" className="pbButton" onClick={insertBack}>
                {t('preview.insertBack')}
              </button>
            </>
          )}
        </div>
      </div>
    </>
  )
}