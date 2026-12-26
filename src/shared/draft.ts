// SPDX-License-Identifier: LicenseRef-MITNC-1.1
// Rights-Reserved: TDM reserved under EU 2019/790 Art. 4(3), subject to LICENSE
/**
 * Draft-segment math for the composer.
 *
 * The editor keeps a chip as an atomic reference node, while the semantic
 * draft is a flat clipboard projection: `InputState.draft` concatenates every
 * chip's `clipboardText` and reports each chip as an `Occurrence` in those
 * coordinates. Editing or expanding one chip therefore means rebuilding that
 * projection and handing the complete document back to the official
 * `SessionInput.setDraft(DraftSnapshot)` path.
 *
 * Everything here is pure: callers pass the live `draft` string, the live
 * occurrence list and get either a new document description or `undefined`
 * when the pair does not agree (a stale snapshot that must not be written).
 */

import { REFERENCE_SOURCE } from './ids.js'

/** Chip glyphs the official schema accepts; `undefined` renders the text marker. */
export type ReferenceAppearance = 'session' | 'file' | 'folder'

/** One chip occurrence in clipboard-text coordinates (official `Occurrence` subset). */
export interface OccurrenceLike {
  readonly occurrenceId: number
  readonly source: string
  readonly ref: string
  readonly offset: number
  readonly length: number
  readonly label: string
  readonly appearance?: ReferenceAppearance
  readonly clipboardText: string
  readonly invalid?: boolean
}

/** Plain text between two chips. */
export interface TextSegment {
  readonly kind: 'text'
  readonly text: string
}

/** One chip inside the rebuilt document. */
export interface ReferenceSegment {
  readonly kind: 'reference'
  readonly occurrenceId: number
  readonly source: string
  readonly ref: string
  readonly label: string
  readonly appearance?: ReferenceAppearance
  readonly clipboardText: string
}

/** One document segment in reading order. */
export type DraftSegment = TextSegment | ReferenceSegment

/** Persisted reference row of a structured draft snapshot. */
export interface DraftReferenceLike {
  readonly source: string
  readonly ref: string
  readonly offset: number
  readonly length: number
  readonly label: string
  readonly appearance?: ReferenceAppearance
  readonly clipboardText: string
}

/** Structured draft document accepted by the runtime `setDraft` path. */
export interface DraftSnapshotLike {
  readonly text: string
  readonly references: readonly DraftReferenceLike[]
}

/** Replacement for one chip (new paste text, or the same text while editing). */
export interface ReferenceReplacement {
  readonly ref: string
  readonly label: string
  readonly clipboardText: string
}

/**
 * Split the clipboard projection into alternating text and chip segments.
 *
 * @param draft - live clipboard-text projection.
 * @param occurrences - live chip occurrences in that projection.
 * @returns ordered segments, or `undefined` when any occurrence disagrees with
 * the projection (stale read; the caller must re-read instead of writing).
 */
export function splitDraft(draft: string, occurrences: readonly OccurrenceLike[]): DraftSegment[] | undefined {
  const segments: DraftSegment[] = []
  let cursor = 0
  for (const occurrence of occurrences) {
    if (!Number.isInteger(occurrence.offset) || !Number.isInteger(occurrence.length)) return undefined
    if (occurrence.length <= 0 || occurrence.offset < cursor) return undefined
    const end = occurrence.offset + occurrence.length
    if (end > draft.length) return undefined
    if (draft.slice(occurrence.offset, end) !== occurrence.clipboardText) return undefined
    if (occurrence.offset > cursor) segments.push({ kind: 'text', text: draft.slice(cursor, occurrence.offset) })
    segments.push({
      kind: 'reference',
      occurrenceId: occurrence.occurrenceId,
      source: occurrence.source,
      ref: occurrence.ref,
      label: occurrence.label,
      // Optional glyphs are omitted rather than written as `undefined` so the
      // persisted/snapshot JSON stays minimal and comparable field by field.
      ...(occurrence.appearance === undefined ? {} : { appearance: occurrence.appearance }),
      clipboardText: occurrence.clipboardText,
    })
    cursor = end
  }
  if (cursor < draft.length) segments.push({ kind: 'text', text: draft.slice(cursor) })
  return segments
}

/**
 * Replace one chip's semantic content, keeping its owner and glyph.
 *
 * @param segments - document from {@link splitDraft}.
 * @param occurrenceId - chip to rewrite.
 * @param next - new reference id, label and clipboard projection.
 * @returns a new segment list, or `undefined` when the chip is absent.
 */
export function replaceReference(
  segments: readonly DraftSegment[],
  occurrenceId: number,
  next: ReferenceReplacement,
): DraftSegment[] | undefined {
  let found = false
  const nextSegments = segments.map((segment): DraftSegment => {
    if (segment.kind === 'text' || segment.occurrenceId !== occurrenceId) return segment
    found = true
    return {
      kind: 'reference',
      occurrenceId: segment.occurrenceId,
      source: segment.source,
      ref: next.ref,
      label: next.label,
      ...(segment.appearance === undefined ? {} : { appearance: segment.appearance }),
      clipboardText: next.clipboardText,
    }
  })
  return found ? nextSegments : undefined
}

/**
 * Expand one chip back into plain text at the same position.
 *
 * @param segments - document from {@link splitDraft}.
 * @param occurrenceId - chip to expand.
 * @returns a new segment list, or `undefined` when the chip is absent.
 */
export function expandReference(segments: readonly DraftSegment[], occurrenceId: number): DraftSegment[] | undefined {
  let found = false
  const nextSegments: DraftSegment[] = []
  for (const segment of segments) {
    if (segment.kind === 'reference' && segment.occurrenceId === occurrenceId) {
      found = true
      nextSegments.push({ kind: 'text', text: segment.clipboardText })
    } else {
      nextSegments.push(segment)
    }
  }
  return found ? nextSegments : undefined
}

/**
 * Concatenate the clipboard projection of a segment list.
 *
 * @param segments - document segments.
 * @returns the draft text `setDraft` expects.
 */
export function segmentsText(segments: readonly DraftSegment[]): string {
  let text = ''
  for (const segment of segments) text += segment.kind === 'text' ? segment.text : segment.clipboardText
  return text
}

/**
 * Project segments into the structured snapshot the runtime restore path reads.
 *
 * @param segments - document segments.
 * @returns a self-consistent snapshot, or `undefined` when a chip has no
 * clipboard text (an empty chip would violate the persistence schema).
 */
export function buildSnapshot(segments: readonly DraftSegment[]): DraftSnapshotLike | undefined {
  let text = ''
  const references: DraftReferenceLike[] = []
  for (const segment of segments) {
    if (segment.kind === 'text') {
      text += segment.text
      continue
    }
    if (segment.clipboardText.length === 0) return undefined
    references.push({
      source: segment.source,
      ref: segment.ref,
      offset: text.length,
      length: segment.clipboardText.length,
      label: segment.label,
      ...(segment.appearance === undefined ? {} : { appearance: segment.appearance }),
      clipboardText: segment.clipboardText,
    })
    text += segment.clipboardText
  }
  return { text, references }
}
/**
 * Resolve the clicked chip to its occurrence id.
 *
 * The preview only receives the chip's `ref`, so identical pastes are told
 * apart by DOM order: the clicked chip's index among the composer's paste chips
 * should address the same index among the matching occurrences.
 *
 * @param occurrences - live chip occurrences of the draft.
 * @param chipIndex - DOM index of the clicked paste chip.
 * @param ref - original text carried by the clicked chip.
 * @returns the occurrence id, or `undefined` when the pair disagrees.
 */
export function findPasteChipId(
  occurrences: readonly OccurrenceLike[],
  chipIndex: number,
  ref: string,
): number | undefined {
  const chips = occurrences.filter((occurrence) => occurrence.source === REFERENCE_SOURCE)
  const preferred = chips[chipIndex]
  if (preferred !== undefined && preferred.clipboardText === ref) return preferred.occurrenceId
  const matching = chips.find((occurrence) => occurrence.clipboardText === ref)
  return matching === undefined ? undefined : matching.occurrenceId
}