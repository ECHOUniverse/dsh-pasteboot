// SPDX-License-Identifier: LicenseRef-MITNC-1.1
// Rights-Reserved: TDM reserved under EU 2019/790 Art. 4(3), subject to LICENSE
/** Integration tests for the built client artifact: module-loader envelope, apply registrations and the dock paste path (jsdom). */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import test from 'node:test'
import vm from 'node:vm'

import { installDom, pasteEvent } from './dom.mjs'

installDom()
globalThis.IS_REACT_ACT_ENVIRONMENT = true

const requireImpl = createRequire(import.meta.url)

/** Load the built Client artifact into this realm and return its exports. */
function loadBundle() {
  const code = readFileSync(new URL('../lib/client.js', import.meta.url), 'utf8')
  assert.ok(code.startsWith('window.__ModuleLoader__.load('), 'artifact must use the module-loader envelope')
  assert.ok(code.includes('factory'), 'artifact must expose a factory')
  assert.ok(code.includes('require("react/jsx-runtime")'), 'React must stay external')
  assert.ok(!code.includes('react.production.min'), 'no second React copy may be bundled')
  const captured = []
  globalThis.window.__ModuleLoader__ = { load: (descriptor) => captured.push(descriptor) }
  vm.runInThisContext(code, { filename: 'lib/client.js' })
  assert.equal(captured.length, 1)
  const descriptor = captured[0]
  assert.equal(descriptor.id, '@hanxu131/dsh-pasteboot')
  assert.equal(typeof descriptor.factory, 'function')
  return descriptor.factory(requireImpl)
}

/** Build a recording fake Client context. */
function fakeCtx() {
  const records = { locale: [], effects: [], sources: [], rules: [], slotInjects: [], slots: [], slotDisposers: [] }
  const ctx = {
    locale: {
      register: (namespace, dicts) => {
        records.locale.push({ namespace, dicts })
        return () => {}
      },
      bind: () => (key) => key,
    },
    slots: {
      inject: (key, callback) => {
        records.slotInjects.push(key)
        records.slotDisposers.push(callback())
        return () => {}
      },
      register: (options, component) => {
        records.slots.push({ options, component })
        return () => {}
      },
    },
    uiConversation: {
      userText: {
        register: (rule) => {
          records.rules.push(rule)
          return () => {}
        },
      },
    },
    inputTriggers: {
      registerSource: (source) => {
        records.sources.push(source)
        return () => {}
      },
    },
    conversation: {
      input: {
        for: () => ({ insertReference: () => false, setDraft: () => {}, notify: () => {} }),
      },
    },
    sessions: { scope: () => undefined },
    effect: (callback, label) => {
      const disposer = callback()
      records.effects.push({ disposer, label })
      return disposer
    },
  }
  return { ctx, records }
}

const exports = loadBundle()

test('the bundle exports the plugin apply/inject pair', () => {
  assert.equal(typeof exports.apply, 'function')
  assert.deepEqual(exports.inject, ['locale', 'slots', 'uiConversation', 'inputTriggers', 'conversation', 'sessions'])
})

test('apply registers locale, the @ source, the transcript rule and both slots', () => {
  const { ctx, records } = fakeCtx()
  exports.apply(ctx)
  assert.equal(records.locale.length, 1)
  assert.equal(records.locale[0].namespace, 'pasteboot')
  assert.equal(records.effects.length, 7)

  assert.equal(records.sources.length, 1)
  const source = records.sources[0]
  assert.equal(source.trigger, '@')
  assert.equal(source.name, 'paste')
  assert.equal(source.showGroupTitle, false)
  assert.equal(typeof source.order, 'number')
  assert.deepEqual(Array.from(source.candidates({ sessionId: 's1' }, {})), [])

  assert.equal(records.rules.length, 1)
  assert.equal(records.rules[0].id, 'paste-fold')
  assert.equal(records.rules[0].order, 100)

  assert.deepEqual(records.slotInjects, ['conversation.user.text.node', 'conversation.input.dock'])
  const [chipSlot, dockSlot] = records.slots
  assert.equal(chipSlot.options.name, 'conversation.user.text.node')
  assert.equal(chipSlot.options.key, 'paste-fold')
  assert.equal(chipSlot.options.priority, 100)
  assert.equal(chipSlot.options.locale, 'pasteboot')
  assert.equal(dockSlot.options.name, 'conversation.input.dock')
  assert.equal(dockSlot.options.id, 'pasteboot.input-dock')
  assert.equal(dockSlot.options.locale, 'pasteboot')
  assert.equal(typeof dockSlot.options.inject, 'function')

  for (const { disposer } of records.effects) {
    assert.equal(typeof disposer, 'function')
    disposer()
  }
})

test('the paste-listener host stays on conversation.input.dock (never composer.dock)', () => {
  const { ctx, records } = fakeCtx()
  exports.apply(ctx)
  const dockSlot = records.slots[1]
  // Regression guard: `conversation.composer.dock` is only rendered when
  // `variant === 'composer' && input !== undefined && sessionId !== undefined`.
  // Registering the listener there silently skips the hero/blank-session view,
  // where multi-line pastes then fall back to the official default paste.
  assert.equal(dockSlot.options.name, 'conversation.input.dock')
  assert.ok(!records.slotInjects.includes('conversation.composer.dock'))
})

test('the source codec serializes a chip back to the exact original text', async () => {
  const { ctx, records } = fakeCtx()
  exports.apply(ctx)
  const source = records.sources[0]
  const original = 'line one\nline two\n  indented'
  assert.equal(source.codec.clipboardText(original), original)
  assert.equal(await source.codec.serialize(original, new AbortController().signal), original)
})

test('openReference accepts the chip preview and refuses empty/foreign requests', () => {
  const { ctx, records } = fakeCtx()
  exports.apply(ctx)
  const source = records.sources[0]
  assert.equal(source.openReference({ sessionId: 's1' }, { ref: 'a\nb' }), true)
  assert.equal(source.openReference({ sessionId: '' }, { ref: 'a\nb' }), false)
  assert.equal(source.openReference({ sessionId: 's1' }, { ref: '' }), false)
})

/** Remove the persisted fold table when the test realm provides a real localStorage. */
function clearFoldStorage() {
  try {
    if (typeof globalThis.localStorage === 'undefined' || globalThis.localStorage === null) return
    globalThis.localStorage.removeItem('pasteboot.transcript-folds.v1')
  } catch {
    // Storage may be unavailable or read-only; the in-memory store is enough.
  }
}

test('the transcript rule folds only pasted spans recorded at send time', () => {
  const { ctx, records } = fakeCtx()
  exports.apply(ctx)
  const rule = records.rules[0]
  const dockSlot = records.slots[1]
  const { runtime } = dockSlot.options.inject()
  clearFoldStorage()
  runtime.folds.clear()
  try {
    assert.equal(rule.match('a\nb', 0), undefined, 'a message without a record stays unfolded')
    assert.equal(rule.match('single', 0), undefined)

    const typed = 'typed line\n'
    const text = typed + 'p1\np2\np3\np4\np5\np6'
    runtime.folds.remember({ text, spans: [{ start: typed.length, end: text.length }] })
    assert.deepEqual(rule.match(text, 0), { id: 'paste-fold', start: typed.length, end: text.length, data: { lines: 6 } })
    assert.equal(rule.match('a\nb', 0), undefined, 'another message has no record')
  } finally {
    runtime.folds.clear()
    clearFoldStorage()
  }
})

test('the dock records the send composition when the input phase becomes sending', () => {
  const { ctx, records } = fakeCtx()
  exports.apply(ctx)
  const dockSlot = records.slots[1]
  const { runtime } = dockSlot.options.inject()
  const rule = records.rules[0]
  clearFoldStorage()
  runtime.folds.clear()

  const typed = 'typed line\n'
  const paste = 'p1\np2\np3\np4\np5\np6'
  const draft = typed + paste
  const occurrences = [
    {
      occurrenceId: 1,
      source: 'paste',
      ref: paste,
      offset: typed.length,
      length: paste.length,
      label: '6 lines',
      clipboardText: paste,
    },
  ]
  let state = { draft, occurrences, phase: 'plain' }
  const useInput = (selector) => selector(state)
  const inputActions = {
    captureInsertion: () => ({ start: 0, end: 0, draftRev: 1 }),
    insertText: () => true,
    setDraft: () => {},
  }
  const React = requireImpl('react')
  const { createRoot } = requireImpl('react-dom/client')
  const act = React.act ?? requireImpl('react-dom/test-utils').act
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  const render = () =>
    root.render(React.createElement(dockSlot.component, { sessionId: 's1', useInput, inputActions, t: (key) => key, runtime }))
  try {
    act(() => render())
    assert.equal(runtime.folds.size(), 0, 'nothing is recorded while the message is still being edited')
    act(() => {
      state = { ...state, phase: 'sending' }
      render()
    })
    const sentText = draft.trimStart().trimEnd()
    assert.equal(sentText, draft)
    assert.equal(runtime.folds.size(), 1)
    assert.deepEqual(runtime.folds.lookup(sentText), [{ start: typed.length, end: draft.length }])
    assert.deepEqual(rule.match(sentText, 0), {
      id: 'paste-fold',
      start: typed.length,
      end: draft.length,
      data: { lines: 6 },
    })
    assert.equal(rule.match('typed line only', 0), undefined)
  } finally {
    act(() => root.unmount())
    container.remove()
    runtime.folds.clear()
    clearFoldStorage()
  }
})

test('the input-dock occupant intercepts a multi-line paste and suppresses the default', () => {
  const { ctx, records } = fakeCtx()
  exports.apply(ctx)
  const dockSlot = records.slots[1]
  const { runtime } = dockSlot.options.inject()

  const content = document.createElement('div')
  content.setAttribute('data-conversation-content', '')
  const editor = document.createElement('div')
  editor.setAttribute('data-composer-input', '')
  content.appendChild(editor)
  document.body.appendChild(content)

  const inserted = []
  const inputActions = {
    captureInsertion: () => ({ start: 0, end: 0, draftRev: 1 }),
    insertText: (text) => {
      inserted.push(text)
      return true
    },
    setDraft: () => {},
  }
  const React = requireImpl('react')
  const { createRoot } = requireImpl('react-dom/client')
  const act = React.act ?? requireImpl('react-dom/test-utils').act
  const container = document.createElement('div')
  content.appendChild(container)
  const root = createRoot(container)
  act(() => {
    root.render(
      React.createElement(dockSlot.component, {
        sessionId: 's1',
        useInput: (selector) => selector({ draft: '', occurrences: [], phase: 'plain' }),
        inputActions,
        t: (key) => key,
        runtime,
      }),
    )
  })
  const event = pasteEvent('first\nsecond')
  act(() => {
    editor.dispatchEvent(event)
  })
  assert.deepEqual(inserted, ['first\nsecond'])
  assert.equal(event.defaultPrevented, true)
  act(() => root.unmount())
})