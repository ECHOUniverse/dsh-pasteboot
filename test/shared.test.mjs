// SPDX-License-Identifier: LicenseRef-MITNC-1.1
// Rights-Reserved: TDM reserved under EU 2019/790 Art. 4(3), subject to LICENSE
/** Unit tests for the shared pure functions: line counting, paste routing, the transcript fold rule and draft-segment math. */
import assert from 'node:assert/strict'
import test from 'node:test'

import { countLines, isFoldableText } from '../lib/shared/lines.js'
import { createPasteFoldRule, lineLabelKey } from '../lib/shared/chat-fold.js'
import { captureComposition, fingerprintMatches, fingerprintText } from '../lib/shared/fold-record.js'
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

test('fold rule leaves text without a composition record unfolded', () => {
  const rule = createPasteFoldRule()
  assert.equal(rule.id, 'paste-fold')
  assert.equal(rule.order, 100)
  assert.equal(rule.match('a\nb', 0), undefined)
  assert.equal(createPasteFoldRule(() => undefined).match('a\nb', 0), undefined)
  assert.equal(createPasteFoldRule(() => []).match('a\nb', 0), undefined)
  assert.equal(
    createPasteFoldRule(() => {
      throw new Error('lookup failed')
    }).match('a\nb', 0),
    undefined,
    'a throwing lookup must not break the whole message',
  )
})

test('fold rule folds one recorded paste span and leaves typed lines outside it', () => {
  const paste = 'p1\np2\np3\np4\np5\np6'
  const typed = 'typed line\n'
  const text = typed + paste
  const rule = createPasteFoldRule((value) => (value === text ? [{ start: typed.length, end: text.length }] : undefined))
  assert.deepEqual(rule.match(text, 0), { id: 'paste-fold', start: typed.length, end: text.length, data: { lines: 6 } })
  assert.equal(rule.match('typed line only', 0), undefined, 'typed text alone has no record')
  assert.deepEqual(rule.match(text, 12), { id: 'paste-fold', start: 12, end: text.length, data: { lines: 6 } }, 'the cursor can start inside the recorded span')
})

test('fold rule returns the next span and folds the remaining lines from inside one', () => {
  const first = 'AA\nBB\nCC'
  const second = 'tail1\ntail2'
  const text = 'head\n' + first + '\nmid\n' + second + '\nend'
  const firstStart = text.indexOf(first)
  const secondStart = text.indexOf(second)
  const spans = [
    { start: firstStart, end: firstStart + first.length },
    { start: secondStart, end: secondStart + second.length },
  ]
  const rule = createPasteFoldRule((value) => (value === text ? spans : undefined))

  assert.deepEqual(rule.match(text, 0), {
    id: 'paste-fold',
    start: firstStart,
    end: firstStart + first.length,
    data: { lines: 3 },
  })
  assert.deepEqual(rule.match(text, firstStart + first.length), {
    id: 'paste-fold',
    start: secondStart,
    end: secondStart + second.length,
    data: { lines: 2 },
  })
  assert.deepEqual(rule.match(text, firstStart + 4), {
    id: 'paste-fold',
    start: firstStart + 4,
    end: firstStart + first.length,
    data: { lines: 2 },
  })
  assert.deepEqual(rule.match(text, firstStart + 6), {
    id: 'paste-fold',
    start: secondStart,
    end: secondStart + second.length,
    data: { lines: 2 },
  }, 'one remaining line is not folded, the next span is tried instead')
  assert.equal(rule.match(text, secondStart + second.length), undefined)
  assert.equal(rule.match(text, text.length), undefined)
})

test('fold rule does not emit a node from a tampered one-line record', () => {
  const oneLine = createPasteFoldRule(() => [{ start: 2, end: 4 }])
  assert.equal(oneLine.match('x\nab', 0), undefined, 'a one-line slice must not become a chip')
  const twoLines = createPasteFoldRule(() => [{ start: 2, end: 5 }])
  assert.deepEqual(twoLines.match('x\na\nb', 0), { id: 'paste-fold', start: 2, end: 5, data: { lines: 2 } })
})

test('fold rule skips malformed recorded spans instead of throwing', () => {
  const text = 'a\nb'
  const rule = createPasteFoldRule(() => [null, { start: 1.5, end: 3 }, { start: 2, end: 2 }, { start: 0, end: 99 }, { start: 0, end: 3 }])
  assert.deepEqual(rule.match(text, 0), { id: 'paste-fold', start: 0, end: 3, data: { lines: 2 } })
})

test('every fold node satisfies the official candidate contract', () => {
  const text = 'typed\np1\np2\np3'
  const spans = [{ start: 6, end: text.length }]
  const rule = createPasteFoldRule((value) => (value === text ? spans : undefined))
  for (const from of [0, 3, 6, 9, 12, text.length]) {
    const node = rule.match(text, from)
    if (node === undefined) continue
    assert.equal(Number.isInteger(node.start), true)
    assert.equal(Number.isInteger(node.end), true)
    assert.ok(node.start >= from)
    assert.ok(node.end > node.start)
    assert.ok(node.end <= text.length)
    assert.equal(node.id, 'paste-fold')
    assert.equal(JSON.parse(JSON.stringify(node)).data.lines, countLines(text.slice(node.start, node.end)))
  }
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

/** Build one paste occurrence from its draft position (official Occurrence subset). */
function pasteOccurrence(occurrenceId, offset, clipboardText, source = 'paste') {
  return { occurrenceId, source, ref: clipboardText, offset, length: clipboardText.length, label: 'lines', clipboardText }
}

const sixLines = 'p1\np2\np3\np4\np5\np6'

test('captureComposition records a typed prefix followed by one pasted span', () => {
  const typed = 'typed line\n'
  const draft = typed + sixLines
  const capture = captureComposition(draft, [pasteOccurrence(1, typed.length, sixLines)])
  assert.ok(capture)
  assert.equal(capture.text, draft)
  assert.deepEqual(capture.spans, [{ start: typed.length, end: draft.length }])
  assert.equal(countLines(capture.text.slice(typed.length)), 6)
})

test('captureComposition handles a paste at the start or in the middle', () => {
  const atStart = sixLines + '\nwritten tail'
  const startCapture = captureComposition(atStart, [pasteOccurrence(1, 0, sixLines)])
  assert.ok(startCapture)
  assert.equal(startCapture.text, atStart)
  assert.deepEqual(startCapture.spans, [{ start: 0, end: sixLines.length }])

  const intro = 'intro\n'
  const inMiddle = intro + sixLines + '\noutro'
  const middleCapture = captureComposition(inMiddle, [pasteOccurrence(2, intro.length, sixLines)])
  assert.ok(middleCapture)
  assert.equal(middleCapture.text, inMiddle)
  assert.deepEqual(middleCapture.spans, [{ start: intro.length, end: intro.length + sixLines.length }])
})

test('captureComposition records two pasted spans in order', () => {
  const firstPaste = 'a1\na2\na3'
  const middle = '\ntyped middle\n'
  const secondPaste = 'b1\nb2\nb3\nb4'
  const draft = firstPaste + middle + secondPaste
  const capture = captureComposition(draft, [
    pasteOccurrence(1, 0, firstPaste),
    pasteOccurrence(2, firstPaste.length + middle.length, secondPaste),
  ])
  assert.ok(capture)
  assert.equal(capture.text, draft)
  assert.deepEqual(capture.spans, [
    { start: 0, end: firstPaste.length },
    { start: firstPaste.length + middle.length, end: draft.length },
  ])
})

test('captureComposition maps spans into the trimmed sent text', () => {
  const leading = '  \n'
  const trailing = '  \n '
  const draft = leading + sixLines + trailing
  const capture = captureComposition(draft, [pasteOccurrence(1, leading.length, sixLines)])
  assert.ok(capture)
  assert.equal(capture.text, sixLines)
  assert.deepEqual(capture.spans, [{ start: 0, end: sixLines.length }])
})

test('captureComposition trims whitespace that belongs to the paste itself', () => {
  const pasted = '  ' + sixLines + '\n \n'
  const capture = captureComposition(pasted, [pasteOccurrence(1, 0, pasted)])
  assert.ok(capture)
  assert.equal(capture.text, sixLines)
  assert.deepEqual(capture.spans, [{ start: 0, end: sixLines.length }])
})

test('captureComposition ignores pasted ranges below the fold threshold', () => {
  const single = 'only one line'
  const draft = single + '\n' + sixLines
  const capture = captureComposition(draft, [
    pasteOccurrence(1, 0, single),
    pasteOccurrence(2, single.length + 1, sixLines),
  ])
  assert.ok(capture)
  assert.equal(capture.text, draft)
  assert.deepEqual(capture.spans, [{ start: single.length + 1, end: draft.length }])
})

test('captureComposition refuses non-paste chips and inconsistent projections', () => {
  const draft = sixLines + ' typed'
  assert.equal(captureComposition(draft, []), undefined)
  assert.equal(captureComposition(draft, [pasteOccurrence(1, 0, sixLines, 'session')]), undefined)
  assert.equal(
    captureComposition(draft, [{ ...pasteOccurrence(1, 0, sixLines), clipboardText: 'other\nlines' }]),
    undefined,
  )
  assert.equal(captureComposition(draft, [pasteOccurrence(1, 1, sixLines)]), undefined)
  assert.equal(captureComposition(draft, [{ ...pasteOccurrence(1, 0, sixLines), offset: -1 }]), undefined)
  assert.equal(captureComposition(draft, [{ ...pasteOccurrence(1, 0, sixLines), length: 0 }]), undefined)
  assert.equal(captureComposition(draft, [{ ...pasteOccurrence(1, 0, sixLines), offset: 0.5 }]), undefined)
  const overlapping = [pasteOccurrence(1, 0, sixLines), pasteOccurrence(2, 3, sixLines)]
  assert.equal(captureComposition(draft, overlapping), undefined)
})

test('captureComposition tolerates missing or malformed occurrence lists', () => {
  const draft = 'a\nb'
  for (const value of [undefined, null, {}, 42, 'occurrences']) {
    assert.equal(captureComposition(draft, value), undefined)
  }
  assert.equal(captureComposition(draft, [null]), undefined)
  assert.equal(captureComposition(draft, [42]), undefined)
  assert.equal(captureComposition(draft, [{}]), undefined)
  assert.equal(captureComposition(draft, [{ source: 'paste' }]), undefined)
})

test('captureComposition returns undefined when nothing foldable remains', () => {
  assert.equal(captureComposition('a\nb', []), undefined)
  assert.equal(captureComposition('one line', [pasteOccurrence(1, 0, 'one line')]), undefined)
  assert.equal(captureComposition('', []), undefined)
  const blankPaste = '\n\n'
  const draft = '  ' + blankPaste + '  '
  assert.equal(captureComposition(draft, [pasteOccurrence(1, 2, blankPaste)]), undefined)
})

test('fingerprintText is deterministic, bounded and keeps both edges', () => {
  const text = 'x'.repeat(40) + 'middle' + 'y'.repeat(40)
  const fingerprint = fingerprintText(text)
  assert.equal(fingerprint.length, text.length)
  assert.equal(fingerprint.hash, fingerprintText(text).hash)
  assert.equal(Number.isSafeInteger(fingerprint.hash), true)
  assert.ok(fingerprint.hash >= 0)
  assert.equal(fingerprint.head, text.slice(0, 32))
  assert.equal(fingerprint.tail, text.slice(-32))
  assert.notEqual(fingerprintText('abc').hash, fingerprintText('abd').hash)
})

test('short texts have overlapping head and tail without error', () => {
  const fingerprint = fingerprintText('abc')
  assert.equal(fingerprint.head, 'abc')
  assert.equal(fingerprint.tail, 'abc')
  assert.equal(fingerprintText('').head, '')
  assert.equal(fingerprintText('').tail, '')
})

test('fingerprintMatches verifies length, both edges and the hash', () => {
  const text = 'typed line\n' + sixLines
  const fingerprint = fingerprintText(text)
  assert.equal(fingerprintMatches(fingerprint, text), true)
  assert.equal(fingerprintMatches(fingerprint, text + ' extra'), false)
  assert.equal(fingerprintMatches(fingerprint, text.replace('p1', 'P1')), false)
  assert.equal(fingerprintMatches({ ...fingerprint, hash: fingerprint.hash + 1 }, text), false)
  assert.equal(fingerprintMatches(null, text), false)
  assert.equal(fingerprintMatches({ head: 'x' }, text), false)
})

