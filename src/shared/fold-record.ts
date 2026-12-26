// SPDX-License-Identifier: LicenseRef-MITNC-1.1
// Rights-Reserved: TDM reserved under EU 2019/790 Art. 4(3), subject to LICENSE
/**
 * Composition record of one sent user message.
 *
 * The transcript only stores the final plain text of a user message; it does not
 * remember which runs of it were pasted and which were typed. Folding a mixed
 * message by whole-message line count therefore also hides the typed lines.
 *
 * When a send starts, the composer still holds the exact draft that will be sent:
 * every chip is an `Occurrence` in clipboard-text coordinates, and the official
 * serializer trims only the very start/end of a text-only draft (all chips are
 * paste chips here, whose serialization is their original clipboard text). That
 * is enough to reconstruct the sent text and the pasted spans so the transcript
 * rule can fold only those spans later.
 *
 * Everything in this module is pure: data in, data out, no storage and no
 * official seams. A composition that does not check out is dropped entirely
 * (returning `undefined`), which keeps the message unfolded instead of folding
 * a range that does not match the sent text.
 */

import type { OccurrenceLike } from './draft.js'
import { MIN_FOLD_LINES } from './ids.js'
import { countLines } from './lines.js'

/** One pasted range of the sent text, in final-text coordinates. */
export interface FoldSpan {
  /** Inclusive start offset inside the sent text. */
  readonly start: number
  /** Exclusive end offset inside the sent text. */
  readonly end: number
}

/** Reconstructed composition of one sent message. */
export interface FoldCapture {
  /** Exact text the Host receives for this message. */
  readonly text: string
  /** Pasted ranges that fold in the transcript, in ascending order. */
  readonly spans: readonly FoldSpan[]
}

/** Content fingerprint that survives a restart without storing the text itself. */
export interface TextFingerprint {
  /** Deterministic 53-bit non-cryptographic content hash. */
  readonly hash: number
  /** Text length in UTF-16 code units. */
  readonly length: number
  /** First {@link FINGERPRINT_EDGE_CHARS} code units. */
  readonly head: string
  /** Last {@link FINGERPRINT_EDGE_CHARS} code units. */
  readonly tail: string
}

/** Number of leading/trailing characters kept in a fingerprint. */
export const FINGERPRINT_EDGE_CHARS = 32

/**
 * cyrb53: deterministic 53-bit string hash.
 *
 * Chosen because it is short, stable across runs/engines (pure `Math.imul`)
 * and returns a safe integer, so the value round-trips through JSON unchanged.
 * It is not a security primitive and is only used to address a local cache.
 *
 * @param text - text to hash.
 * @returns an integer in `[0, 2^53)`.
 */
export function cyrb53(text: string): number {
  let low = 0xdeadbeef
  let high = 0x41c6ce57
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index)
    low = Math.imul(low ^ code, 2654435761)
    high = Math.imul(high ^ code, 1597334677)
  }
  low = Math.imul(low ^ (low >>> 16), 2246822507)
  low ^= Math.imul(high ^ (high >>> 13), 3266489909)
  high = Math.imul(high ^ (high >>> 16), 2246822507)
  high ^= Math.imul(low ^ (low >>> 13), 3266489909)
  return 4294967296 * (2097151 & high) + (low >>> 0)
}

/**
 * Build the content fingerprint of one sent message.
 *
 * Short texts have overlapping head and tail; that is expected and still
 * compares correctly.
 *
 * @param text - complete sent text.
 * @returns length, hash and the two edge slices.
 */
export function fingerprintText(text: string): TextFingerprint {
  return {
    hash: cyrb53(text),
    length: text.length,
    head: text.slice(0, FINGERPRINT_EDGE_CHARS),
    tail: text.slice(-FINGERPRINT_EDGE_CHARS),
  }
}

/**
 * Compare a stored fingerprint with a candidate text.
 *
 * Length and both edge slices are checked before hashing, so a bucket of
 * same-length records usually rejects a candidate without any hash work.
 *
 * @param fingerprint - stored fingerprint (may be malformed data).
 * @param text - candidate sent text.
 * @returns whether the fingerprint describes exactly this text.
 */
export function fingerprintMatches(fingerprint: TextFingerprint | undefined | null, text: string): boolean {
  if (fingerprint === null || typeof fingerprint !== 'object') return false
  const { hash, length, head, tail } = fingerprint
  if (typeof hash !== 'number' || !Number.isSafeInteger(hash)) return false
  if (typeof length !== 'number' || !Number.isSafeInteger(length) || length !== text.length) return false
  if (typeof head !== 'string' || head !== text.slice(0, FINGERPRINT_EDGE_CHARS)) return false
  if (typeof tail !== 'string' || tail !== text.slice(-FINGERPRINT_EDGE_CHARS)) return false
  return hash === cyrb53(text)
}

/** @returns whether the value is whitespace-only (an empty string counts). */
function isBlank(text: string): boolean {
  return text.trim().length === 0
}

/**
 * Reconstruct the sent text and its pasted spans from a live draft snapshot.
 *
 * Preconditions enforced here: every occurrence is a paste chip, its offsets are
 * integers inside the draft and its `clipboardText` equals the draft slice. Any
 * disagreement drops the whole capture: writing a record whose text would not
 * match what the Host stores is worse than not folding the message.
 *
 * The leading/trailing trim of the serializer is then mapped back onto every
 * occurrence. A span may lose leading/trailing characters to that trim, so the
 * kept fragment must equal the corresponding fragment of the chip's clipboard
 * text, and the removed characters must be whitespace-only; otherwise the
 * capture is dropped.
 *
 * @param draft - live `InputState.draft` while the send is in flight.
 * @param occurrences - live chip occurrences in draft coordinates.
 * @returns the composition, or `undefined` when it cannot be trusted (no chip,
 * foreign chip source, inconsistent snapshot, or no foldable paste span).
 */
export function captureComposition(draft: string, occurrences: readonly OccurrenceLike[]): FoldCapture | undefined {
  // Runtime defense: callers are typed, but this is a pure function that must
  // not throw on bad state (undefined/null/object from a stale seam read).
  if (typeof draft !== 'string' || !Array.isArray(occurrences) || occurrences.length === 0) return undefined

  // Self-consistency of the draft projection. Same rules as splitDraft(), plus
  // the paste-only requirement: a non-paste chip serializes to something that is
  // not its clipboard text, so the sent text would no longer be the trimmed
  // draft and every offset below would be wrong.
  let cursor = 0
  for (const occurrence of occurrences) {
    if (occurrence === null || typeof occurrence !== 'object') return undefined
    if (occurrence.source !== 'paste') return undefined
    if (!Number.isInteger(occurrence.offset) || !Number.isInteger(occurrence.length)) return undefined
    if (occurrence.length <= 0 || occurrence.offset < cursor || occurrence.offset < 0) return undefined
    const end = occurrence.offset + occurrence.length
    if (end > draft.length) return undefined
    if (typeof occurrence.clipboardText !== 'string') return undefined
    if (draft.slice(occurrence.offset, end) !== occurrence.clipboardText) return undefined
    cursor = end
  }

  // serializeDraftPrompt() only trims a text-only document, and every chip is a
  // paste chip here, so the sent text is exactly the trimmed draft.
  const start = draft.length - draft.trimStart().length
  const end = draft.trimEnd().length
  const text = draft.slice(start, end)
  if (text.length === 0) return undefined

  const spans: FoldSpan[] = []
  for (const occurrence of occurrences) {
    const clipboard = occurrence.clipboardText
    const occurrenceEnd = occurrence.offset + occurrence.length
    // Characters of the clipboard that the leading/trailing trim removes.
    const preCut = Math.max(0, start - occurrence.offset)
    const postCut = Math.max(0, occurrenceEnd - end)
    const keptStart = Math.min(preCut, clipboard.length)
    const keptEnd = Math.max(keptStart, clipboard.length - postCut)
    // Only whitespace may have been trimmed away; anything else means the
    // reconstructed text and the clipboard disagree, so the record is dropped.
    if (!isBlank(clipboard.slice(0, keptStart))) return undefined
    if (!isBlank(clipboard.slice(keptEnd))) return undefined
    const expected = clipboard.slice(keptStart, keptEnd)
    if (expected.length === 0) continue

    const spanStart = Math.max(0, occurrence.offset - start)
    const spanEnd = Math.min(text.length, occurrenceEnd - start)
    if (spanEnd <= spanStart) continue
    if (spanEnd - spanStart !== expected.length) return undefined
    if (text.slice(spanStart, spanEnd) !== expected) return undefined
    if (countLines(expected) < MIN_FOLD_LINES) continue
    spans.push({ start: spanStart, end: spanEnd })
  }
  if (spans.length === 0) return undefined

  // Occurrences are ordered and non-overlapping; clamping by the trim must not
  // break that invariant, but verify it explicitly before handing spans out.
  let previousEnd = 0
  for (const span of spans) {
    if (span.start < previousEnd) return undefined
    previousEnd = span.end
  }
  return { text, spans }
}
