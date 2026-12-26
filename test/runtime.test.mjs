// SPDX-License-Identifier: LicenseRef-MITNC-1.1
// Rights-Reserved: TDM reserved under EU 2019/790 Art. 4(3), subject to LICENSE
/** Unit tests for the paste runtime: chip insertion, plain-text degradation and structured draft rewrites. */
import assert from 'node:assert/strict'
import test from 'node:test'

const { createPasteRuntime } = await import('../.test-build/client/runtime.js')

/** Build a runtime with a scripted Session input machine. */
function runtime(options = {}) {
  const calls = { insertReference: [], insertText: [], setDraft: [], notify: [] }
  const input = {
    insertReference: (reference, span) => {
      calls.insertReference.push({ reference, span })
      return options.chip === true
    },
    setDraft: (text) => {
      calls.setDraft.push(text)
      if (options.setDraftThrows === true) throw new Error('setDraft failed')
    },
    notify: (level, text) => calls.notify.push({ level, text }),
  }
  const sessions = { scope: (id) => (options.noScope === true || id !== 's1' ? undefined : { sessionId: id }) }
  const conversation = {
    input: {
      for: () => {
        if (options.forThrows === true) throw new Error('not retained')
        return input
      },
    },
  }
  const actions = {
    captureInsertion: () => ({ start: 0, end: 0, draftRev: 7 }),
    insertText: (text, span) => {
      calls.insertText.push({ text, span })
      return options.plain === true
    },
    setDraft: () => {},
  }
  return { runtime: createPasteRuntime({ sessions, conversation }), calls, actions, input }
}

test('insertFolded prefers the official chip and bakes the clipboard projection', () => {
  const script = runtime({ chip: true })
  assert.equal(script.runtime.insertFolded('s1', script.actions, 'a\nb', '2 lines'), true)
  assert.equal(script.calls.insertReference.length, 1)
  assert.deepEqual(script.calls.insertReference[0].reference, {
    source: 'paste',
    ref: 'a\nb',
    label: '2 lines',
    clipboardText: 'a\nb',
  })
  assert.deepEqual(script.calls.insertReference[0].span, { start: 0, end: 0, draftRev: 7 })
  assert.equal(script.calls.insertText.length, 0)
})

test('insertFolded degrades to plain text when the chip path refuses', () => {
  const script = runtime({ chip: false, plain: true })
  assert.equal(script.runtime.insertFolded('s1', script.actions, 'a\nb', '2 lines'), true)
  assert.equal(script.calls.insertReference.length, 1)
  assert.equal(script.calls.insertText.length, 1)
  assert.equal(script.calls.insertText[0].text, 'a\nb')
})

test('insertFolded reports failure so the caller keeps the default paste', () => {
  const script = runtime({ chip: false, plain: false })
  assert.equal(script.runtime.insertFolded('s1', script.actions, 'a\nb', '2 lines'), false)
  assert.equal(script.calls.insertText.length, 2, 'two fresh-span attempts')
})

test('insertFolded survives a missing scope or a throwing resolver', () => {
  const noScope = runtime({ noScope: true, plain: true })
  assert.equal(noScope.runtime.insertFolded('s1', noScope.actions, 'a\nb', '2 lines'), true)
  assert.equal(noScope.calls.insertReference.length, 0)
  assert.equal(noScope.calls.insertText.length, 1)

  const throwing = runtime({ forThrows: true, plain: true })
  assert.equal(throwing.runtime.insertFolded('s1', throwing.actions, 'a\nb', '2 lines'), true)
  assert.equal(throwing.calls.insertText.length, 1)
})

test('rewrite replaces one chip inside the structured draft snapshot', () => {
  const script = runtime()
  const live = {
    draft: 'x a\nb y',
    phase: 'plain',
    occurrences: [
      { occurrenceId: 4, source: 'paste', ref: 'a\nb', offset: 2, length: 3, label: '2 lines', clipboardText: 'a\nb' },
    ],
  }
  const ok = script.runtime.rewrite('s1', live, 4, {
    kind: 'replace',
    replacement: { ref: 'c\nd\ne', label: '3 lines', clipboardText: 'c\nd\ne' },
  })
  assert.equal(ok, true)
  assert.equal(script.calls.setDraft.length, 1)
  assert.deepEqual(script.calls.setDraft[0], {
    text: 'x c\nd\ne y',
    references: [
      { source: 'paste', ref: 'c\nd\ne', offset: 2, length: 5, label: '3 lines', clipboardText: 'c\nd\ne' },
    ],
  })
})

test('rewrite expands one chip into plain text and keeps the other chips', () => {
  const script = runtime()
  const live = {
    draft: 'a bb c dd',
    phase: 'plain',
    occurrences: [
      { occurrenceId: 1, source: 'paste', ref: 'bb', offset: 2, length: 2, label: '2 lines', clipboardText: 'bb' },
      { occurrenceId: 2, source: 'paste', ref: 'dd', offset: 7, length: 2, label: '2 lines', clipboardText: 'dd' },
    ],
  }
  assert.equal(script.runtime.rewrite('s1', live, 1, { kind: 'expand' }), true)
  assert.deepEqual(script.calls.setDraft[0], {
    text: 'a bb c dd',
    references: [{ source: 'paste', ref: 'dd', offset: 7, length: 2, label: '2 lines', clipboardText: 'dd' }],
  })
})

test('rewrite refuses stale projections and throwing hosts', () => {
  const script = runtime()
  const stale = {
    draft: 'x CHANGED y',
    phase: 'plain',
    occurrences: [
      { occurrenceId: 4, source: 'paste', ref: 'a\nb', offset: 2, length: 3, label: '2 lines', clipboardText: 'a\nb' },
    ],
  }
  assert.equal(script.runtime.rewrite('s1', stale, 4, { kind: 'expand' }), false)
  assert.equal(script.calls.setDraft.length, 0)

  const throwing = runtime({ setDraftThrows: true })
  const live = { draft: 'a\nb', phase: 'plain', occurrences: [] }
  assert.equal(throwing.runtime.rewrite('s1', live, 1, { kind: 'expand' }), false)
})

/** Minimal in-memory localStorage stand-in. */
function memoryStorage() {
  const data = new Map()
  return {
    data,
    getItem: (key) => (data.has(key) ? data.get(key) : null),
    setItem: (key, value) => {
      data.set(key, value)
    },
  }
}

/** Runtime deps without any Session scope resolution. */
function bareDeps(storage) {
  return {
    sessions: { scope: () => undefined },
    conversation: { input: { for: () => ({ insertReference: () => false, setDraft: () => {} }) } },
    ...(storage === undefined ? {} : { storage }),
  }
}

test('the runtime exposes a fold store that persists across instances', () => {
  const storage = memoryStorage()
  const first = createPasteRuntime(bareDeps(storage))
  const text = 'typed\np1\np2\np3'
  first.folds.remember({ text, spans: [{ start: 6, end: text.length }] })
  assert.equal(first.folds.size(), 1)
  assert.deepEqual(first.folds.lookup(text), [{ start: 6, end: text.length }])

  const second = createPasteRuntime(bareDeps(storage))
  assert.deepEqual(second.folds.lookup(text), [{ start: 6, end: text.length }])
  second.folds.clear()
  assert.equal(createPasteRuntime(bareDeps(storage)).folds.size(), 0)
})

test('the runtime works without a storage override', () => {
  const script = runtime()
  script.runtime.folds.remember({ text: 'aa\nbb', spans: [{ start: 0, end: 5 }] })
  assert.deepEqual(script.runtime.folds.lookup('aa\nbb'), [{ start: 0, end: 5 }])
  assert.equal(typeof script.runtime.preview.subscribe, 'function')
  script.runtime.folds.clear()
})
