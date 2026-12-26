// SPDX-License-Identifier: LicenseRef-MITNC-1.1
// Rights-Reserved: TDM reserved under EU 2019/790 Art. 4(3), subject to LICENSE
/**
 * Persistence for sent-message composition records.
 *
 * The transcript has no channel other than the sent text, so the record of
 * which ranges were pasted is keyed by a fingerprint of that exact text. It
 * must survive an App restart (the Electron page origin is stable), so records
 * live in localStorage under one versioned key; the in-memory copy is the
 * source of truth and every storage failure degrades to memory-only instead of
 * breaking the transcript.
 *
 * Fingerprints keep the head/tail slices and a 53-bit hash so a lookup never
 * needs the original text and records stay small. `lookup` indexes by text
 * length first: only equal-length records are hashed, which is the common case
 * for a long conversation full of unrelated messages.
 */

import {
  fingerprintText,
  FINGERPRINT_EDGE_CHARS,
  type FoldCapture,
  type FoldSpan,
  type TextFingerprint,
} from '../shared/fold-record.js'
import { MIN_FOLD_LINES } from '../shared/ids.js'
import { countLines } from '../shared/lines.js'

/** localStorage key holding the record list (versioned schema). */
export const FOLD_STORAGE_KEY = 'pasteboot.transcript-folds.v1'

/** Schema version written into the payload. */
const STORAGE_VERSION = 1

/** Oldest records are dropped first once this many exist. */
export const MAX_FOLD_RECORDS = 1000

/** The slice of the DOM storage API this store needs. */
export type FoldStorage = Pick<Storage, 'getItem' | 'setItem'>

/** One in-memory record: fingerprint plus the spans it describes. */
interface FoldRecord {
  readonly hash: number
  readonly length: number
  readonly head: string
  readonly tail: string
  spans: FoldSpan[]
}

/** Options accepted by createFoldStore. */
export interface FoldStoreOptions {
  /**
   * Storage backend. Omitted uses globalThis.localStorage (when readable);
   * null explicitly disables persistence and keeps the store memory-only.
   */
  readonly storage?: FoldStorage | null
}

/** Composition cache handed to the composer dock and the transcript rule. */
export interface FoldStore {
  /**
   * Record (or update) the composition of one sent message.
   * @param capture - reconstructed text and its pasted spans.
   */
  remember(capture: FoldCapture): void
  /**
   * @param text - exact sent text shown in the transcript.
   * @returns the recorded paste spans, or undefined when this text has no record.
   */
  lookup(text: string): readonly FoldSpan[] | undefined
  /** Drop every record (memory and storage). */
  clear(): void
  /** @returns the number of in-memory records. */
  size(): number
}

/** Read the page's localStorage, tolerating a throwing/absent global. */
function defaultStorage(): FoldStorage | null {
  try {
    const scope = globalThis as unknown as { localStorage?: FoldStorage | null }
    return scope.localStorage ?? null
  } catch {
    return null
  }
}

/**
 * Validate and normalize spans handed in by the composer.
 * @param spans - candidate spans in sent-text coordinates.
 * @param text - the sent text the spans index into.
 * @returns ordered non-overlapping foldable spans, or undefined when any is malformed.
 */
function normalizeSpans(spans: readonly FoldSpan[], text: string): FoldSpan[] | undefined {
  if (!Array.isArray(spans)) return undefined
  const parsed: FoldSpan[] = []
  let previousEnd = 0
  for (const span of spans) {
    if (span === null || typeof span !== 'object') return undefined
    const { start, end } = span
    if (!Number.isInteger(start) || !Number.isInteger(end)) return undefined
    if (start < previousEnd || end <= start || end > text.length) return undefined
    previousEnd = end
    if (countLines(text.slice(start, end)) < MIN_FOLD_LINES) continue
    parsed.push({ start, end })
  }
  return parsed
}

/** Decode one persisted row, dropping anything that does not check out. */
function decodeRecord(value: unknown): FoldRecord | undefined {
  if (value === null || typeof value !== 'object') return undefined
  const row = value as Record<string, unknown>
  const { h, n, head, tail, spans } = row
  if (typeof h !== 'number' || !Number.isSafeInteger(h) || h < 0) return undefined
  if (typeof n !== 'number' || !Number.isSafeInteger(n) || n < 0) return undefined
  if (typeof head !== 'string' || head.length !== Math.min(n, FINGERPRINT_EDGE_CHARS)) return undefined
  if (typeof tail !== 'string' || tail.length !== Math.min(n, FINGERPRINT_EDGE_CHARS)) return undefined
  if (!Array.isArray(spans)) return undefined
  const parsed: FoldSpan[] = []
  let previousEnd = 0
  for (const raw of spans) {
    if (!Array.isArray(raw) || raw.length !== 2) return undefined
    const start = raw[0]
    const end = raw[1]
    if (!Number.isInteger(start) || !Number.isInteger(end)) return undefined
    if (start < previousEnd || start < 0 || end <= start || end > n) return undefined
    parsed.push({ start, end })
    previousEnd = end
  }
  if (parsed.length === 0) return undefined
  return { hash: h, length: n, head, tail, spans: parsed }
}

/**
 * Create the composition store.
 * @param options - optional storage backend override.
 * @returns the cache used by the composer dock (write) and the rule (read).
 */
export function createFoldStore(options: FoldStoreOptions = {}): FoldStore {
  const storage = options.storage === undefined ? defaultStorage() : options.storage
  const records: FoldRecord[] = []
  /** Records grouped by text length; lookup hashes only same-length candidates. */
  const byLength = new Map<number, FoldRecord[]>()
  /**
   * Set after a write failed twice in a row: storage is unusable for this run,
   * so later records stay in memory until clear() retries persistence. Without
   * this flag every remember() would shrink the memory list again and again.
   */
  let degraded = false

  const bucketOf = (length: number): FoldRecord[] => {
    const existing = byLength.get(length)
    if (existing !== undefined) return existing
    const created: FoldRecord[] = []
    byLength.set(length, created)
    return created
  }

  const evictOldest = (): void => {
    const oldest = records.shift()
    if (oldest === undefined) return
    const bucket = byLength.get(oldest.length)
    if (bucket === undefined) return
    const index = bucket.indexOf(oldest)
    if (index !== -1) bucket.splice(index, 1)
    if (bucket.length === 0) byLength.delete(oldest.length)
  }

  const append = (record: FoldRecord): void => {
    records.push(record)
    bucketOf(record.length).push(record)
    while (records.length > MAX_FOLD_RECORDS) evictOldest()
  }

  const serialize = (): string => {
    const items = records.map((record) => ({
      h: record.hash,
      n: record.length,
      head: record.head,
      tail: record.tail,
      spans: record.spans.map((span) => [span.start, span.end]),
    }))
    return JSON.stringify({ v: STORAGE_VERSION, items })
  }

  const writeAll = (): boolean => {
    if (storage === null) return false
    try {
      storage.setItem(FOLD_STORAGE_KEY, serialize())
      return true
    } catch {
      return false
    }
  }

  const persist = (): void => {
    // `degraded` records are memory-only for the rest of this run: retrying the
    // backend on every remember() would keep evicting older memory records
    // without ever persisting them.
    if (storage === null || degraded) return
    if (writeAll()) return
    // Quota or another transient failure: shrink once (keep the newest half)
    // and retry. A second failure degrades this run to memory-only.
    if (records.length > 1) {
      const target = Math.ceil(records.length / 2)
      while (records.length > target) evictOldest()
      if (writeAll()) return
    }
    degraded = true
  }

  // Load the previous session's records, dropping corrupt rows and duplicates.
  if (storage !== null) {
    let raw: string | null = null
    try {
      raw = storage.getItem(FOLD_STORAGE_KEY)
    } catch {
      raw = null
    }
    if (raw !== null && raw !== '') {
      let payload: unknown = undefined
      try {
        payload = JSON.parse(raw)
      } catch {
        payload = undefined
      }
      if (payload !== null && typeof payload === 'object') {
        const { v, items } = payload as { v?: unknown; items?: unknown }
        if (v === STORAGE_VERSION && Array.isArray(items)) {
          for (const item of items) {
            const record = decodeRecord(item)
            if (record === undefined) continue
            const bucket = byLength.get(record.length)
            const duplicate = bucket?.find(
              (existing) => existing.hash === record.hash && existing.head === record.head && existing.tail === record.tail,
            )
            if (duplicate !== undefined) duplicate.spans = record.spans
            else append(record)
          }
        }
      }
    }
  }

  return {
    remember: (capture: FoldCapture): void => {
      if (capture === null || typeof capture !== 'object') return
      if (typeof capture.text !== 'string' || capture.text.length === 0) return
      const spans = normalizeSpans(capture.spans, capture.text)
      if (spans === undefined || spans.length === 0) return
      const fingerprint: TextFingerprint = fingerprintText(capture.text)
      const bucket = byLength.get(fingerprint.length)
      const existing = bucket?.find(
        (record) =>
          record.hash === fingerprint.hash && record.head === fingerprint.head && record.tail === fingerprint.tail,
      )
      if (existing !== undefined) {
        existing.spans = spans
        persist()
        return
      }
      append({ ...fingerprint, spans })
      persist()
    },
    lookup: (text: string): readonly FoldSpan[] | undefined => {
      if (typeof text !== 'string') return undefined
      const bucket = byLength.get(text.length)
      if (bucket === undefined) return undefined
      const fingerprint = fingerprintText(text)
      for (const record of bucket) {
        if (record.hash !== fingerprint.hash) continue
        if (record.head !== fingerprint.head || record.tail !== fingerprint.tail) continue
        return record.spans
      }
      return undefined
    },
    clear: (): void => {
      records.length = 0
      byLength.clear()
      // Clearing is also the escape hatch from a degraded run: retry once with
      // the empty table and re-degrade if the backend still refuses writes.
      degraded = false
      persist()
    },
    size: (): number => records.length,
  }
}
