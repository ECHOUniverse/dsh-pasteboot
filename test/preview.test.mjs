// SPDX-License-Identifier: LicenseRef-MITNC-1.1
// Rights-Reserved: TDM reserved under EU 2019/790 Art. 4(3), subject to LICENSE
/** Unit tests for the preview store and the chip click anchor tracker (jsdom). */
import assert from 'node:assert/strict'
import test from 'node:test'

import { installDom } from './dom.mjs'

installDom()
const { createPreviewStore } = await import('../.test-build/client/preview-store.js')
const { createChipAnchorTracker } = await import('../.test-build/client/chip-anchor.js')

test('preview store publishes one identity-stable request until it changes', () => {
  const store = createPreviewStore()
  let changes = 0
  const unsubscribe = store.subscribe(() => {
    changes += 1
  })
  assert.equal(store.getSnapshot(), null)
  const anchor = { left: 1, top: 2, right: 3, bottom: 4, width: 2, height: 2 }
  store.open('s1', 'a\nb', anchor, 0)
  const first = store.getSnapshot()
  assert.deepEqual(first, { sessionId: 's1', ref: 'a\nb', anchor, chipIndex: 0, seq: 1 })
  assert.equal(store.getSnapshot(), first)
  store.open('s1', 'c\nd', null, 2)
  assert.equal(store.getSnapshot().seq, 2)
  assert.equal(store.getSnapshot().chipIndex, 2)
  store.close()
  assert.equal(store.getSnapshot(), null)
  store.close()
  assert.equal(changes, 3)
  unsubscribe()
})

test('chip anchor tracker measures the clicked paste chip and consumes the click', () => {
  const content = document.createElement('div')
  content.setAttribute('data-conversation-content', '')
  const first = document.createElement('span')
  first.setAttribute('data-composer-chip', 'paste')
  const second = document.createElement('span')
  second.setAttribute('data-composer-chip', 'paste')
  const other = document.createElement('span')
  other.setAttribute('data-composer-chip', 'file')
  content.append(first, second, other)
  document.body.appendChild(content)

  const tracker = createChipAnchorTracker()
  const uninstall = tracker.install()
  second.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
  const anchor = tracker.take()
  assert.ok(anchor)
  assert.equal(anchor.index, 1)
  assert.equal(typeof anchor.rect.left, 'number')
  assert.equal(tracker.take(), null)
  other.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
  assert.equal(tracker.take(), null, 'foreign chips are ignored')
  uninstall()
})