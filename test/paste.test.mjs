// SPDX-License-Identifier: LicenseRef-MITNC-1.1
// Rights-Reserved: TDM reserved under EU 2019/790 Art. 4(3), subject to LICENSE
/** Unit tests for the paste interceptor: suppression order, pass-through matrix and disposability (jsdom). */
import assert from 'node:assert/strict'
import test from 'node:test'

import { installDom, pasteEvent } from './dom.mjs'

installDom()
const { installPasteInterceptor } = await import('../.test-build/client/paste.js')

/** Build one composer DOM subtree and return its parts. */
function composer() {
  document.body.innerHTML = ''
  const content = document.createElement('div')
  content.setAttribute('data-conversation-content', '')
  const editor = document.createElement('div')
  editor.setAttribute('data-composer-input', '')
  const card = document.createElement('div')
  card.appendChild(editor)
  content.appendChild(card)
  document.body.appendChild(content)
  return { content, editor }
}

/** Options factory with a settable phase and insertion outcome. */
function interceptor(overrides = {}) {
  const state = { phase: 'plain', inserted: true, text: null, calls: 0, sessionId: 's1' }
  const session = { content: null, editor: null }
  const dispose = installPasteInterceptor({
    getSession: () => ({
      sessionId: state.sessionId,
      actions: { captureInsertion: () => ({ start: 0, end: 0, draftRev: 1 }), insertText: () => false, setDraft: () => {} },
      phase: state.phase,
      container: overrides.container === undefined ? session.content : overrides.container,
    }),
    tryFold: (text) => {
      state.calls += 1
      state.text = text
      return typeof overrides.tryFold === 'function' ? overrides.tryFold(text) : state.inserted
    },
  })
  return { state, session, dispose }
}

test('a successful fold suppresses the official paste handler', () => {
  const { editor, content } = composer()
  const { state, session, dispose } = interceptor()
  session.content = content
  let officialRan = false
  editor.addEventListener('paste', () => {
    officialRan = true
  })
  const event = pasteEvent('first\nsecond')
  editor.dispatchEvent(event)
  assert.equal(state.calls, 1)
  assert.equal(state.text, 'first\nsecond')
  assert.equal(event.defaultPrevented, true)
  assert.equal(officialRan, false, 'stopImmediatePropagation must keep the default paste out')
  dispose()
})

test('a failed fold leaves the event untouched so the official paste still runs', () => {
  const { editor, content } = composer()
  const { state, session, dispose } = interceptor({ tryFold: () => false })
  session.content = content
  let officialRan = false
  editor.addEventListener('paste', () => {
    officialRan = true
  })
  const event = pasteEvent('first\nsecond')
  editor.dispatchEvent(event)
  assert.equal(state.calls, 1)
  assert.equal(event.defaultPrevented, false)
  assert.equal(officialRan, true)
  dispose()
})

test('single-line text, files, frozen phases and foreign composers pass through', () => {
  const { editor, content } = composer()
  const { state, session, dispose } = interceptor()
  session.content = content

  editor.dispatchEvent(pasteEvent('one line only'))
  assert.equal(state.calls, 0)

  editor.dispatchEvent(pasteEvent('a\nb', { hasFiles: true }))
  assert.equal(state.calls, 0)

  state.phase = 'sending'
  editor.dispatchEvent(pasteEvent('a\nb'))
  assert.equal(state.calls, 0)

  state.phase = 'plain'
  const foreign = document.createElement('div')
  foreign.setAttribute('data-composer-input', '')
  document.body.appendChild(foreign)
  foreign.dispatchEvent(pasteEvent('a\nb'))
  assert.equal(state.calls, 0, 'the dock only intercepts its own conversation body')

  dispose()
})

test('the interceptor is removable', () => {
  const { editor, content } = composer()
  const { state, session, dispose } = interceptor()
  session.content = content
  dispose()
  editor.dispatchEvent(pasteEvent('a\nb'))
  assert.equal(state.calls, 0)
})
