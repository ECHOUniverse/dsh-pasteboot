// SPDX-License-Identifier: LicenseRef-MITNC-1.1
// Rights-Reserved: TDM reserved under EU 2019/790 Art. 4(3), subject to LICENSE
/** Unit tests for the composition store: persistence, length-indexed lookup, corruption tolerance and quota degradation. */
import assert from 'node:assert/strict'
import test from 'node:test'

const { FOLD_STORAGE_KEY, MAX_FOLD_RECORDS, createFoldStore } = await import('../.test-build/client/fold-store.js')
const { fingerprintText } = await import('../.test-build/shared/fold-record.js')

/** Minimal in-memory stand-in for localStorage. */
function memoryStorage(initial) {
  const data = new Map()
  if (initial !== undefined) data.set(FOLD_STORAGE_KEY, initial)
  return {
    data,
    getItem: (key) => (data.has(key) ? data.get(key) : null),
    setItem: (key, value) => {
      data.set(key, value)
    },
  }
}

/** Build one persisted row from a text (the store must accept it back). */
function rowFrom(text) {
  const fingerprint = fingerprintText(text)
  return {
    h: fingerprint.hash,
    n: fingerprint.length,
    head: fingerprint.head,
    tail: fingerprint.tail,
    spans: [[0, text.length]],
  }
}

/** Captures with the same shape but distinct content (and identical length for single digits). */
function uniqueCapture(index) {
  const text = 'line a' + index + '\nline b' + index
  return { text, spans: [{ start: 0, end: text.length }] }
}

test('records survive a reload from the same storage', () => {
  const storage = memoryStorage()
  const first = createFoldStore({ storage })
  const text = 'typed\np1\np2\np3'
  first.remember({ text, spans: [{ start: 6, end: text.length }] })
  assert.equal(first.size(), 1)
  assert.deepEqual(first.lookup(text), [{ start: 6, end: text.length }])

  const second = createFoldStore({ storage })
  assert.equal(second.size(), 1)
  assert.deepEqual(second.lookup(text), [{ start: 6, end: text.length }])

  const payload = JSON.parse(storage.data.get(FOLD_STORAGE_KEY))
  assert.equal(payload.v, 1)
  assert.equal(payload.items.length, 1)
  assert.equal(payload.items[0].n, text.length)
  assert.equal(typeof payload.items[0].h, 'number')
  assert.equal(payload.items[0].head, text.slice(0, 32))
  assert.equal(payload.items[0].tail, text.slice(-32))
  assert.deepEqual(payload.items[0].spans, [[6, text.length]])
})

test('lookup rejects same-length texts with a different fingerprint', () => {
  const storage = memoryStorage()
  const store = createFoldStore({ storage })
  store.remember({ text: 'aaa\nbbb', spans: [{ start: 0, end: 7 }] })
  assert.deepEqual(store.lookup('aaa\nbbb'), [{ start: 0, end: 7 }])
  assert.equal(store.lookup('aaa\nccc'), undefined)
  assert.equal(store.lookup('aaa\nbbb more'), undefined)
  assert.equal(store.lookup(''), undefined)
})

test('remember replaces the record with the same fingerprint', () => {
  const storage = memoryStorage()
  const store = createFoldStore({ storage })
  const text = 'aa\nbb\ncc\ndd'
  store.remember({ text, spans: [{ start: 0, end: 5 }] })
  store.remember({ text, spans: [{ start: 3, end: text.length }] })
  assert.equal(store.size(), 1)
  assert.deepEqual(store.lookup(text), [{ start: 3, end: text.length }])
  assert.equal(JSON.parse(storage.data.get(FOLD_STORAGE_KEY)).items.length, 1)
})

test('remember ignores malformed captures instead of throwing', () => {
  const store = createFoldStore({ storage: memoryStorage() })
  store.remember(null)
  store.remember({ text: '', spans: [] })
  store.remember({ text: 'a\nb', spans: [] })
  store.remember({ text: 'a\nb', spans: [{ start: 2, end: 1 }] })
  store.remember({ text: 'a\nb', spans: [{ start: 0, end: 9 }] })
  store.remember({ text: 'a\nb', spans: [{ start: 0.5, end: 2 }] })
  store.remember({ text: 'a\nb', spans: [{ start: 0, end: 2 }] })
  assert.equal(store.size(), 0)
  store.remember({ text: 'a\nb', spans: [{ start: 0, end: 3 }] })
  assert.equal(store.size(), 1)
})

test('corrupt persisted data is ignored without throwing', () => {
  const raws = [
    'not json',
    'null',
    '[]',
    '{"v":2,"items":[]}',
    '{"v":1,"items":{}}',
    '{"v":1,"items":[null,42,"x"]}',
  ]
  for (const raw of raws) {
    const store = createFoldStore({ storage: memoryStorage(raw) })
    assert.equal(store.size(), 0)
  }
})

test('bad rows are dropped while duplicate and valid rows load', () => {
  const storage = memoryStorage()
  const seed = createFoldStore({ storage })
  seed.remember({ text: 'aa\nbb', spans: [{ start: 0, end: 5 }] })
  const payload = JSON.parse(storage.data.get(FOLD_STORAGE_KEY))
  payload.items.unshift(
    null,
    'x',
    { h: 'x', n: 5, head: 'aa\nbb', tail: 'aa\nbb', spans: [[0, 5]] },
    { h: 1, n: -1, head: '', tail: '', spans: [] },
    { h: 1, n: 5, head: 'aa', tail: 'bb', spans: [[0, 5]] },
    { h: 1, n: 5, head: 'aa\nbb', tail: 'aa\nbb', spans: [[3, 2]] },
    { h: 1, n: 5, head: 'aa\nbb', tail: 'aa\nbb', spans: [[0, 9]] },
    { h: 1, n: 5, head: 'aa\nbb', tail: 'aa\nbb', spans: [] },
  )
  payload.items.push(payload.items[payload.items.length - 1])
  storage.data.set(FOLD_STORAGE_KEY, JSON.stringify(payload))
  const reloaded = createFoldStore({ storage })
  assert.equal(reloaded.size(), 1)
  assert.deepEqual(reloaded.lookup('aa\nbb'), [{ start: 0, end: 5 }])
})

test('a permanently failing backend degrades once instead of shrinking memory repeatedly', () => {
  const storage = {
    getItem: () => null,
    setItem: () => {
      throw new Error('QuotaExceededError')
    },
  }
  const store = createFoldStore({ storage })
  const captures = []
  for (let index = 0; index < 5; index += 1) {
    const capture = uniqueCapture(index)
    captures.push(capture)
    store.remember(capture)
  }
  assert.equal(store.size(), 5, 'degraded memory keeps every record instead of halving it on each write')
  for (const capture of captures) {
    assert.deepEqual(store.lookup(capture.text), [{ start: 0, end: capture.text.length }])
  }
  assert.doesNotThrow(() => store.clear())
  assert.equal(store.size(), 0)
})

test('a throwing setItem keeps the store usable in memory', () => {
  const storage = {
    getItem: () => null,
    setItem: () => {
      throw new Error('quota exceeded')
    },
  }
  const store = createFoldStore({ storage })
  store.remember({ text: 'aa\nbb', spans: [{ start: 0, end: 5 }] })
  assert.equal(store.size(), 1)
  assert.deepEqual(store.lookup('aa\nbb'), [{ start: 0, end: 5 }])
  store.clear()
  assert.equal(store.size(), 0)
})

test('a failed write shrinks once and keeps the newest records', () => {
  const persisted = new Map()
  const storage = {
    getItem: () => null,
    setItem: (key, value) => {
      const parsed = JSON.parse(value)
      if (parsed.items.length > 2) throw new Error('quota exceeded')
      persisted.set(key, value)
    },
  }
  const store = createFoldStore({ storage })
  store.remember(uniqueCapture(0))
  store.remember(uniqueCapture(1))
  assert.equal(store.size(), 2)
  store.remember(uniqueCapture(2))
  assert.equal(store.size(), 2)
  assert.equal(store.lookup(uniqueCapture(0).text), undefined)
  assert.deepEqual(store.lookup(uniqueCapture(1).text), [{ start: 0, end: uniqueCapture(1).text.length }])
  assert.deepEqual(store.lookup(uniqueCapture(2).text), [{ start: 0, end: uniqueCapture(2).text.length }])
  assert.equal(JSON.parse(persisted.get(FOLD_STORAGE_KEY)).items.length, 2)
})

test('the store keeps at most the newest records', () => {
  const texts = []
  for (let index = 0; index < MAX_FOLD_RECORDS + 1; index += 1) texts.push(uniqueCapture(index).text)
  const storage = memoryStorage(JSON.stringify({ v: 1, items: texts.map(rowFrom) }))
  const store = createFoldStore({ storage })
  assert.equal(store.size(), MAX_FOLD_RECORDS)
  assert.equal(store.lookup(texts[0]), undefined, 'the oldest row is dropped')
  assert.deepEqual(store.lookup(texts[1]), [{ start: 0, end: texts[1].length }])
  assert.deepEqual(store.lookup(texts[texts.length - 1]), [{ start: 0, end: texts[texts.length - 1].length }])

  store.remember(uniqueCapture(MAX_FOLD_RECORDS + 1))
  assert.equal(store.size(), MAX_FOLD_RECORDS)
  assert.equal(store.lookup(texts[1]), undefined)
  assert.equal(JSON.parse(storage.data.get(FOLD_STORAGE_KEY)).items.length, MAX_FOLD_RECORDS)
})

test('clear drops memory and persisted records', () => {
  const storage = memoryStorage()
  const store = createFoldStore({ storage })
  store.remember({ text: 'aa\nbb', spans: [{ start: 0, end: 5 }] })
  store.clear()
  assert.equal(store.size(), 0)
  assert.equal(store.lookup('aa\nbb'), undefined)
  assert.deepEqual(JSON.parse(storage.data.get(FOLD_STORAGE_KEY)), { v: 1, items: [] })
  assert.equal(createFoldStore({ storage }).size(), 0)
})

test('a null storage backend keeps the store memory-only', () => {
  const store = createFoldStore({ storage: null })
  store.remember({ text: 'aa\nbb', spans: [{ start: 0, end: 5 }] })
  assert.equal(store.size(), 1)
  assert.deepEqual(store.lookup('aa\nbb'), [{ start: 0, end: 5 }])
  store.clear()
  assert.equal(store.size(), 0)
})

test('the default backend degrades when localStorage is unavailable', () => {
  const store = createFoldStore()
  store.remember({ text: 'aa\nbb', spans: [{ start: 0, end: 5 }] })
  assert.deepEqual(store.lookup('aa\nbb'), [{ start: 0, end: 5 }])
  store.clear()
  assert.equal(store.size(), 0)
})
