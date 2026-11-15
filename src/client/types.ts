/**
 * Structural contracts for the official Client services this plugin consumes.
 *
 * The Harness Client services are page singletons owned by other plugins and
 * are not resolvable npm packages, so every seam this plugin touches is typed
 * as the minimal slice actually read. Nothing here imports a DSH package; the
 * build keeps React external through the page module table.
 */

import type { ReactNode } from 'react'

import type { DraftSnapshotLike, OccurrenceLike } from '../shared/draft.js'

/** Locale translate callback bound to a namespace. */
export type TranslateFn = (key: string, params?: Record<string, string | number>) => string

/** Selection snapshot handed to `insertText` / `insertReference`. */
export interface TokenSpanLike {
  readonly start: number
  readonly end: number
  readonly draftRev: number
}

/** Chip payload accepted by the per-session input machine. */
export interface ReferenceInsertLike {
  readonly source: string
  readonly ref: string
  readonly label: string
  readonly appearance?: 'session' | 'file' | 'folder'
  readonly clipboardText: string
}

/** Live input state (the currency of the composer). */
export interface InputStateLike {
  readonly draft: string
  readonly occurrences: readonly OccurrenceLike[]
  readonly phase: string
}

/** Stable public input actions of the addressed Session. */
export interface InputActionsLike {
  /** @returns a revision-guarded copy of the current editor selection. */
  captureInsertion(): TokenSpanLike
  /** @returns false when the draft changed or the editor is locked. */
  insertText(text: string, span: TokenSpanLike): boolean
  /** Replace the whole draft with plain text (removes inline chips). */
  setDraft(text: string): void
}

/** Per-Session input machine reached through `conversation.input.for(scope)`. */
export interface SessionInputLike {
  /** @returns whether the chip was applied at the guarded span. */
  insertReference(reference: ReferenceInsertLike, span: TokenSpanLike): boolean
  /** Accepts a plain string or the complete structured document at runtime. */
  setDraft(text: string | DraftSnapshotLike): void
  /** Session-routed notice rendered by the composer. */
  notify(level: 'info' | 'error', text: string): void
}

/** Scope resolver of the Session controller object layer. */
export interface SessionsLike {
  /** @returns the retained Agent scope, or undefined for an unknown generation. */
  scope(sessionId: string): unknown
}

/** Scope-addressed Conversation service (root singleton). */
export interface ConversationLike {
  readonly input: {
    /** @throws when the scope is not the currently retained Session generation. */
    for(actx: unknown): SessionInputLike
  }
}

/** Client locale service. */
export interface LocaleLike {
  register(namespace: string, dictionaries: Readonly<Record<string, Readonly<Record<string, string>>>>): () => void
  bind(namespace: string): TranslateFn
}

/** Options accepted by the renderer's slot registry. */
export interface SlotRegistrationOptions {
  readonly name: string
  readonly id?: string
  readonly key?: string
  readonly order?: number
  readonly priority?: number
  readonly label?: string
  readonly locale?: string
  readonly inject?: () => Record<string, unknown>
}

/** Renderer slot service. */
export interface SlotsLike {
  /** Declare (or wait for) a slot, then run the registration callback. */
  inject(key: string, callback: () => (() => void) | Iterable<() => void>): () => void
  /** Register one occupant; a keyed slot needs `key`, a list slot needs `id`. */
  register<P>(options: SlotRegistrationOptions, component: (props: P) => ReactNode): () => void
}

/** Transcript text-rule registry owned by the Conversation assembly. */
export interface UserTextRegistryLike {
  register(rule: unknown): () => void
}

/** One trigger-source menu candidate (opaque to this plugin: it ships none). */
export type TriggerCandidateLike = Readonly<Record<string, unknown>>

/** Reference codec owned by the source that produced the chip. */
export interface ReferenceCodecLike {
  clipboardText(ref: string): string
  serialize(ref: string, signal: AbortSignal): Promise<string>
}

/** Reference preview request passed to a source's `openReference`. */
export interface ReferencePreviewLike {
  readonly ref: string
  readonly appearance?: 'session' | 'file' | 'folder'
}

/** Session projection handed to trigger-source callbacks. */
export interface ClientSessionContextLike {
  readonly sessionId: string
}

/** Trigger source structurally compatible with the `@` roster. */
export interface TriggerSourceLike {
  readonly trigger: '@' | '/'
  readonly name: string
  readonly order?: number
  readonly showGroupTitle?: boolean
  candidates(session: ClientSessionContextLike, request: unknown): Promise<readonly TriggerCandidateLike[]>
  onPick(pick: unknown): undefined
  readonly codec?: ReferenceCodecLike
  /** @returns whether this source accepted the preview request. */
  openReference(session: ClientSessionContextLike, reference: ReferencePreviewLike): boolean
}

/** `ctx.inputTriggers` service face. */
export interface InputTriggersLike {
  registerSource(source: TriggerSourceLike): () => void
}

/** `ctx.uiConversation` face used by this plugin. */
export interface UiConversationLike {
  readonly userText: UserTextRegistryLike
}

/** Cleanup returned by a Cordis effect body. */
export type EffectDisposer = () => void | Promise<void>

/** Client plugin Context slices this plugin requires. */
export interface ClientPluginContext {
  readonly locale: LocaleLike
  readonly slots: SlotsLike
  readonly uiConversation: UiConversationLike
  readonly inputTriggers: InputTriggersLike
  readonly conversation: ConversationLike
  readonly sessions: SessionsLike
  effect(execute: () => EffectDisposer, label?: string): unknown
}
