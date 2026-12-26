// SPDX-License-Identifier: LicenseRef-MITNC-1.1
// Rights-Reserved: TDM reserved under EU 2019/790 Art. 4(3), subject to LICENSE
/**
 * Transcript renderer for a folded multi-line user message.
 *
 * Registered as the keyed `conversation.user.text.node` occupant for
 * `paste-fold`. The node is inline, so this component only renders inline-level
 * elements: collapsed it is one chip showing the line count, expanded it adds
 * the original text as a block-level span under the chip. Expansion is local
 * component state, never persisted, so a session always reopens collapsed.
 *
 * The same renderer is reused by the pending-submission echo and the queue
 * preview (`interactive: false`, `ellipsis: true`); those paths get a static
 * chip with no handlers and no layout side effects.
 *
 * The renderer must be total: a throw abdicates the keyed entry and the whole
 * transcript degrades to plain text, so every host value is read defensively.
 */

import { useState } from 'react'

import { countLines } from '../shared/lines.js'
import { fallbackTranslator, formatLineLabel } from './locale.js'
import type { TranslateFn } from './types.js'

/** JSON payload of the registered node. */
export interface PasteFoldNodeLike {
  /** Line count computed by the rule. */
  readonly data?: { readonly lines?: number }
}

/** Props supplied by the slot framework: owner props plus the bound translator. */
export interface PasteFoldChipProps {
  /** Exact original substring covered by the node. */
  readonly raw: string
  /** Renderer-owned actions are enabled only in the interactive transcript. */
  readonly interactive?: boolean
  /** The matched node. */
  readonly node?: PasteFoldNodeLike
  /** Translator bound to the pasteboot namespace, when the host injected one. */
  readonly t?: TranslateFn
}

/**
 * Render one folded user-message chip.
 * @param props - node payload, raw text, interaction mode and translator.
 * @returns the inline chip, or the expanded chip + original text.
 */
export function PasteFoldChip(props: PasteFoldChipProps) {
  const { raw, interactive = false, node, t } = props
  const [expanded, setExpanded] = useState(false)
  const translate: TranslateFn = typeof t === 'function' ? t : fallbackTranslator
  const lines = typeof node?.data?.lines === 'number' ? node.data.lines : countLines(raw)
  const label = formatLineLabel(translate, lines)
  const glyph = (
    <>
      <span className="pbChipMarker" aria-hidden="true">
        @
      </span>
      <span className="pbChipLabel">{label}</span>
    </>
  )

  if (!interactive) {
    return (
      <span className="pbChip" title={label}>
        {glyph}
      </span>
    )
  }

  const chip = (
    <button
      type="button"
      className="pbChip"
      title={translate(expanded ? 'chat.collapse' : 'chat.hint')}
      aria-expanded={expanded}
      onClick={(event) => {
        // Mirror the official chip guard: a drag-selection gesture must not
        // toggle the fold, and a double click is not an expansion request.
        if (event.detail > 1) return
        if (event.detail !== 0 && typeof document !== 'undefined' && document.getSelection()?.isCollapsed === false) return
        setExpanded((current) => !current)
      }}
    >
      {glyph}
    </button>
  )
  if (!expanded) return chip
  return (
    <span className="pbFold">
      {chip}
      <span className="pbFoldText">{raw}</span>
    </span>
  )
}