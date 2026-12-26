// SPDX-License-Identifier: LicenseRef-MITNC-1.1
// Rights-Reserved: TDM reserved under EU 2019/790 Art. 4(3), subject to LICENSE
/** Rendering tests for the transcript fold chip: static previews, in-place expansion and line-count fallback (jsdom + React). */
import assert from 'node:assert/strict'
import test from 'node:test'

import { installDom } from './dom.mjs'

installDom()
globalThis.IS_REACT_ACT_ENVIRONMENT = true
const React = await import('react')
const { createRoot } = await import('react-dom/client')
const act = React.act ?? (await import('react-dom/test-utils')).act
const { PasteFoldChip } = await import('../.test-build/client/chat-chip.js')

/** Translate stub mirroring the en dictionary's line labels. */
const t = (key, params = {}) => {
  if (key === 'chip.lines') return params.count + ' lines'
  if (key === 'chip.linesOne') return '1 line'
  return key
}

/** Render one element into a detached container. */
function render(element) {
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  act(() => {
    root.render(element)
  })
  return { container, root }
}

test('non-interactive previews render one static chip with no handlers', () => {
  const { container, root } = render(
    React.createElement(PasteFoldChip, { raw: 'a\nb', node: { data: { lines: 2 } }, interactive: false, t }),
  )
  assert.equal(container.querySelectorAll('button').length, 0)
  assert.match(container.textContent, /2 lines/)
  assert.equal(container.querySelector('.pbFoldText'), null)
  act(() => root.unmount())
})

test('interactive transcript chip expands in place and collapses again', () => {
  const { container, root } = render(
    React.createElement(PasteFoldChip, { raw: 'first\nsecond', node: { data: { lines: 2 } }, interactive: true, t }),
  )
  const button = container.querySelector('button')
  assert.ok(button, 'folded chip is a button')
  assert.equal(button.getAttribute('aria-expanded'), 'false')
  assert.equal(container.querySelector('.pbFoldText'), null)

  act(() => {
    button.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
  })
  const expanded = container.querySelector('.pbFoldText')
  assert.ok(expanded, 'expanded run exists')
  assert.equal(expanded.textContent, 'first\nsecond')
  assert.equal(container.querySelector('button').getAttribute('aria-expanded'), 'true')

  act(() => {
    container.querySelector('button').dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
  })
  assert.equal(container.querySelector('.pbFoldText'), null)
  act(() => root.unmount())
})

test('the line count falls back to the raw text when node data is absent', () => {
  const { container, root } = render(
    React.createElement(PasteFoldChip, { raw: 'x\ny\nz', interactive: false, t }),
  )
  assert.match(container.textContent, /3 lines/)
  act(() => root.unmount())
})
