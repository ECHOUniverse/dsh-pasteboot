// SPDX-License-Identifier: LicenseRef-MITNC-1.1
// Rights-Reserved: TDM reserved under EU 2019/790 Art. 4(3), subject to LICENSE
/**
 * Client-side glue between the DOM paste event, the official input machine and
 * the preview popover.
 *
 * Every official call is defensive: a missing/retained scope, a throwing
 * `conversation.input.for`, a stale span or a failed chip insertion degrades to
 * plain text insertion, and the caller then leaves the paste event alone if
 * even that fails (the official paste handler still runs).
 */

import type {
  InputActionsLike,
  InputStateLike,
  ReferenceInsertLike,
  SessionInputLike,
  SessionsLike,
  ConversationLike,
} from './types.js'
import { REFERENCE_SOURCE } from '../shared/ids.js'
import { buildSnapshot, expandReference, replaceReference, splitDraft, type ReferenceReplacement } from '../shared/draft.js'
import { createFoldStore, type FoldStorage, type FoldStore } from './fold-store.js'
import { createPreviewStore, type PreviewStore } from './preview-store.js'

/** What a popover write does to one chip. */
export type RewriteChange =
  | { readonly kind: 'replace'; readonly replacement: ReferenceReplacement }
  | { readonly kind: 'expand' }

/** Services the Client half needs from the plugin context. */
export interface PasteRuntimeDeps {
  readonly sessions: SessionsLike
  readonly conversation: ConversationLike
  /**
   * Composition-record storage override. Omitted keeps the default
   * `localStorage` backend; `null` forces a memory-only store (tests).
   */
  readonly storage?: FoldStorage | null
}

/** Shared host facade handed to the composer dock and the reference source. */
export interface PasteRuntime {
  /** Popover state store. */
  readonly preview: PreviewStore
  /** Sent-message composition records (dock writes, transcript rule reads). */
  readonly folds: FoldStore
  /** @returns the addressed Session's input machine, or undefined when unavailable. */
  sessionInput(sessionId: string): SessionInputLike | undefined
  /**
   * Insert the paste as one chip, falling back to plain text.
   * @param sessionId - owning Session.
   * @param actions - live public input actions of that Session.
   * @param text - exact clipboard text.
   * @param label - localized line-count label baked into the chip.
   * @returns whether the editor accepted the insertion.
   */
  insertFolded(sessionId: string, actions: InputActionsLike, text: string, label: string): boolean
  /**
   * Rewrite the draft so one chip is replaced or expanded.
   * @param sessionId - owning Session.
   * @param live - live draft projection and chip occurrences.
   * @param occurrenceId - chip to rewrite.
   * @param change - replacement payload or expand-into-text.
   * @returns whether the structured draft was applied.
   */
  rewrite(sessionId: string, live: InputStateLike, occurrenceId: number, change: RewriteChange): boolean
}

/**
 * Create the host facade.
 * @param deps - Session scope resolver and conversation input registry.
 * @returns the facade used by the Client registrations.
 */
export function createPasteRuntime(deps: PasteRuntimeDeps): PasteRuntime {
  const preview = createPreviewStore()
  const folds = createFoldStore({ storage: deps.storage })
  const sessionInput = (sessionId: string): SessionInputLike | undefined => {
    let scope: unknown
    try {
      scope = deps.sessions.scope(sessionId)
    } catch {
      return undefined
    }
    if (scope === undefined || scope === null) return undefined
    try {
      return deps.conversation.input.for(scope)
    } catch {
      return undefined
    }
  }

  const capture = (actions: InputActionsLike): { start: number; end: number; draftRev: number } | undefined => {
    try {
      const span = actions.captureInsertion()
      if (span === undefined || span === null) return undefined
      return span
    } catch {
      return undefined
    }
  }

  return {
    preview,
    folds,
    sessionInput,
    insertFolded: (sessionId, actions, text, label) => {
      const reference: ReferenceInsertLike = { source: REFERENCE_SOURCE, ref: text, label, clipboardText: text }
      const input = sessionInput(sessionId)
      if (input !== undefined) {
        const span = capture(actions)
        if (span !== undefined) {
          try {
            if (input.insertReference(reference, span) === true) return true
          } catch {
            // Fall through to the plain-text path.
          }
        }
      }
      // Degrade to ordinary text insertion so the content is never lost. Two
      // attempts cover a draft revision that changed between capture and write.
      for (let attempt = 0; attempt < 2; attempt += 1) {
        const span = capture(actions)
        if (span === undefined) continue
        try {
          if (actions.insertText(text, span) === true) return true
        } catch {
          // Try once more with a fresh span.
        }
      }
      return false
    },
    rewrite: (sessionId, live, occurrenceId, change) => {
      const segments = splitDraft(live.draft, live.occurrences)
      if (segments === undefined) return false
      const nextSegments =
        change.kind === 'expand' ? expandReference(segments, occurrenceId) : replaceReference(segments, occurrenceId, change.replacement)
      if (nextSegments === undefined) return false
      const snapshot = buildSnapshot(nextSegments)
      if (snapshot === undefined) return false
      const input = sessionInput(sessionId)
      if (input === undefined) return false
      try {
        // The runtime setDraft resolves a string or a complete structured
        // document (`DraftInput`); its published type only advertises the
        // string arm, so the snapshot crosses the seam as a widened value.
        input.setDraft(snapshot)
        return true
      } catch {
        return false
      }
    },
  }
}
