/** Unit tests for the shared pure functions: line counting, paste routing, the transcript fold rule and draft-segment math. */
import assert from 'node:assert/strict'
import test from 'node:test'

import { countLines, isFoldableText } from '../lib/shared/lines.js'
import { createPasteFoldRule, lineLabelKey } from '../lib/shared/chat-fold.js'
import { decidePaste } from '../lib/shared/paste.js'
import {
  buildSnapshot,
  expandReference,
  findPasteChipId,
  replaceReference,
  segmentsText,
  splitDraft,
} from '../lib/shared/draft.js'

test('countLines ignores a single trailing newline', () => {
  assert.equal(countLines('a'), 1)
  assert.equal(countLines('a\nb'), 2)
  assert.equal(countLines('a\nb\n'), 2)
  assert.equal(countLines('a\nb\n\n\n'), 2)
})

test('countLines keeps interior blank lines and handles CRLF / CR', () => {
  assert.equal(countLines('a\n\nb'), 3)
  assert.equal(countLines('a\r\nb'), 2)
  assert.equal(countLines('a\rb'), 2)
  assert.equal(countLines('a\r\nb\r\n'), 2)
})

test('countLines treats empty and newline-only documents as zero lines', () => {
  assert.equal(countLines(''), 0)
  assert.equal(countLines('\n'), 0)
  assert.equal(countLines('\n\n'), 0)
})

test('isFoldableText needs two real lines', () => {
  assert.equal(isFoldableText('one line'), false)
  assert.equal(isFoldableText('one line\n'), false)
  assert.equal(isFoldableText('a\nb'), true)
  assert.equal(isFoldableText('a\r\nb'), true)
})

test('decidePaste folds only plain multi-line text in a plain composer', () => {
  const base = { insideComposer: true, hasFiles: false, text: 'a\nb', phase: 'plain' }
  assert.equal(decidePaste(base), 'fold')
  assert.equal(decidePaste({ ...base, insideComposer: false }), 'pass')
  assert.equal(decidePaste({ ...base, hasFiles: true }), 'pass')
  assert.equal(decidePaste({ ...base, phase: 'sending' }), 'pass')
  assert.equal(decidePaste({ ...base, phase: 'claimed' }), 'pass')
  assert.equal(decidePaste({ ...base, text: 'a\n' }), 'pass')
  assert.equal(decidePaste({ ...base, text: 'a' }), 'pass')
})

test('fold rule claims the whole text once, from offset zero only', () => {
  const rule = createPasteFoldRule()
  assert.equal(rule.id, 'paste-fold')
  assert.equal(rule.order, 100)
  assert.deepEqual(rule.match('a\nb', 0), { id: 'paste-fold', start: 0, end: 3, data: { lines: 2 } })
  assert.equal(rule.match('a\nb', 1), undefined, 'a later cursor must not receive an earlier start')
  assert.equal(rule.match('single', 0), undefined)
  assert.equal(rule.match('', 0), undefined)
})

test('fold rule node payload is JSON serializable and covers exactly the source', () => {
  const rule = createPasteFoldRule()
  const text = 'first\nsecond\n'
  const node = rule.match(text, 0)
  assert.ok(node)
  assert.equal(node.start, 0)
  assert.equal(node.end, text.length)
  assert.equal(JSON.parse(JSON.stringify(node)).data.lines, 2)
})

test('lineLabelKey picks the singular key only for one line', () => {
  assert.equal(lineLabelKey(1), 'chip.linesOne')
  assert.equal(lineLabelKey(2), 'chip.lines')
  assert.equal(lineLabelKey(0), 'chip.lines')
})

const occurrence = {
  occurrenceId: 7,
  source: 'paste',
  ref: 'a\nb',
  offset: 3,
  length: 3,
  label: '2 lines',
  clipboardText: 'a\nb',
}

test('splitDraft rebuilds text/reference segments from the projection', () => {
  const segments = splitDraft('hi a\nb!', [occurrence])
  assert.deepEqual(segments, [
    { kind: 'text', text: 'hi ' },
    {
      kind: 'reference',
      occurrenceId: 7,
      source: 'paste',
      ref: 'a\nb',
      label: '2 lines',
      clipboardText: 'a\nb',
    },
    { kind: 'text', text: '!' },
  ])
  assert.equal(segmentsText(segments), 'hi a\nb!')
})

test('splitDraft rejects a stale projection instead of guessing', () => {
  assert.equal(splitDraft('hi xx!', [occurrence]), undefined)
  assert.equal(splitDraft('hi', [{ ...occurrence, offset: 10 }]), undefined)
  assert.equal(splitDraft('hi', [{ ...occurrence, offset: 0, length: 0 }]), undefined)
})

test('replaceReference keeps owner/appearance and swaps the chip payload', () => {
  const segments = splitDraft('x a\nb y', [{ ...occurrence, offset: 2, label: '2 lines' }])
  assert.ok(segments)
  const next = replaceReference(segments, 7, { ref: 'new\ntext\nmore', label: '3 lines', clipboardText: 'new\ntext\nmore' })
  assert.ok(next)
  assert.equal(segmentsText(next), 'x new\ntext\nmore y')
  const snapshot = buildSnapshot(next)
  assert.ok(snapshot)
  assert.equal(snapshot.text, 'x new\ntext\nmore y')
  assert.deepEqual(snapshot.references, [
    {
      source: 'paste',
      ref: 'new\ntext\nmore',
      offset: 2,
      length: 13,
      label: '3 lines',
      clipboardText: 'new\ntext\nmore',
    },
  ])
  assert.equal(replaceReference(segments, 99, { ref: 'z', label: '1 line', clipboardText: 'z' }), undefined)
})

test('expandReference turns one chip into its clipboard text and keeps the rest', () => {
  const segments = splitDraft('xxa\nbyy', [{ ...occurrence, offset: 2 }])
  assert.ok(segments)
  const next = expandReference(segments, 7)
  assert.ok(next)
  assert.equal(segmentsText(next), 'xxa\nbyy')
  assert.equal(next.some((segment) => segment.kind === 'reference'), false)
  const snapshot = buildSnapshot(next)
  assert.ok(snapshot)
  assert.deepEqual(snapshot.references, [])
})

test('buildSnapshot rejects an empty chip payload', () => {
  const segments = splitDraft('x', [])
  assert.ok(segments)
  assert.deepEqual(buildSnapshot(segments), { text: 'x', references: [] })
  assert.equal(
    buildSnapshot([
      {
        kind: 'reference',
        occurrenceId: 1,
        source: 'paste',
        ref: '',
        label: '0 lines',
        clipboardText: '',
      },
    ]),
    undefined,
  )
})

test('multi-chip documents keep every chip and offset self-consistent', () => {
  const first = { ...occurrence, occurrenceId: 1, offset: 1, clipboardText: 'aa', ref: 'aa', length: 2 }
  const second = { ...occurrence, occurrenceId: 2, offset: 5, clipboardText: 'bb', ref: 'bb', length: 2 }
  const segments = splitDraft('xaa ybb z', [first, second])
  assert.ok(segments)
  const next = replaceReference(segments, 2, { ref: 'CCCC', label: '4 lines', clipboardText: 'CCCC' })
  assert.ok(next)
  const snapshot = buildSnapshot(next)
  assert.ok(snapshot)
  assert.equal(snapshot.text, 'xaa yCCCC z')
  assert.equal(snapshot.references.length, 2)
  assert.deepEqual(snapshot.references.map((reference) => [reference.offset, reference.length]), [[1, 2], [5, 4]])
  for (const reference of snapshot.references) {
    assert.equal(snapshot.text.slice(reference.offset, reference.offset + reference.length), reference.clipboardText)
  }
})
test('findPasteChipId addresses the clicked chip among identical pastes', () => {
  const same = 'a\nb'
  const first = { occurrenceId: 1, source: 'paste', ref: same, offset: 0, length: 3, label: '2 lines', clipboardText: same }
  const other = { occurrenceId: 2, source: 'session', ref: '@x', offset: 5, length: 2, label: '@x', clipboardText: '@x' }
  const second = { ...first, occurrenceId: 3, offset: 9 }
  const occurrences = [first, other, second]
  assert.equal(findPasteChipId(occurrences, 0, same), 1)
  assert.equal(findPasteChipId(occurrences, 1, same), 3)
  assert.equal(findPasteChipId(occurrences, 5, same), 1, 'falls back to the first text match')
  assert.equal(findPasteChipId(occurrences, 0, 'zz'), undefined)
  assert.equal(findPasteChipId([], 0, same), undefined)
})
