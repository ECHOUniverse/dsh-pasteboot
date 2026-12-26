// SPDX-License-Identifier: LicenseRef-MITNC-1.1
// Rights-Reserved: TDM reserved under EU 2019/790 Art. 4(3), subject to LICENSE
/**
 * Minimal jsdom bootstrap for the Client-half tests.
 *
 * The plugin code reads `document`/`window` lazily, so installing the globals
 * before importing the compiled modules is enough. Some names (`navigator`) are
 * pre-defined getters on newer Node versions, so every global is installed with
 * `defineProperty` instead of plain assignment.
 */
import { JSDOM } from 'jsdom'

/**
 * Install a fresh jsdom document on globalThis.
 * @param html - initial document markup.
 * @returns the jsdom instance (call `dom.window.close()` in teardown).
 */
export function installDom(html = '<!doctype html><html><body></body></html>') {
  const dom = new JSDOM(html, { pretendToBeVisual: true, url: 'http://localhost/' })
  const values = {
    window: dom.window,
    document: dom.window.document,
    navigator: dom.window.navigator,
    HTMLElement: dom.window.HTMLElement,
    HTMLTextAreaElement: dom.window.HTMLTextAreaElement,
    Element: dom.window.Element,
    Node: dom.window.Node,
    Event: dom.window.Event,
    MouseEvent: dom.window.MouseEvent,
    KeyboardEvent: dom.window.KeyboardEvent,
    CustomEvent: dom.window.CustomEvent,
    getComputedStyle: dom.window.getComputedStyle.bind(dom.window),
    requestAnimationFrame: dom.window.requestAnimationFrame.bind(dom.window),
    cancelAnimationFrame: dom.window.cancelAnimationFrame.bind(dom.window),
  }
  for (const [name, value] of Object.entries(values)) {
    Object.defineProperty(globalThis, name, { value, configurable: true, writable: true })
  }
  return dom
}

/**
 * Build one synthetic paste event carrying plain text.
 * @param text - `text/plain` payload.
 * @param options - file flag override.
 * @returns a cancelable bubbling Event with a `clipboardData` shim.
 */
export function pasteEvent(text, options = {}) {
  const event = new globalThis.Event('paste', { bubbles: true, cancelable: true })
  const items = options.hasFiles === true ? [{ kind: 'file', getAsFile: () => null }] : []
  Object.defineProperty(event, 'clipboardData', {
    value: {
      files: options.hasFiles === true ? [{}] : [],
      items,
      getData: (type) => (type === 'text/plain' ? text : ''),
    },
  })
  return event
}
