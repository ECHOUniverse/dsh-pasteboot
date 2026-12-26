// SPDX-License-Identifier: LicenseRef-MITNC-1.1
// Rights-Reserved: TDM reserved under EU 2019/790 Art. 4(3), subject to LICENSE
/** Localization tests: installed-plugin metadata, JSON/runtime key parity, fallback translation and label formatting. */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

const { dictionaries, fallbackTranslator, formatLineLabel } = await import('../.test-build/client/locale.js')

const en = JSON.parse(readFileSync(new URL('../locale/en.json', import.meta.url), 'utf8'))
const zh = JSON.parse(readFileSync(new URL('../locale/zh.json', import.meta.url), 'utf8'))

test('installed-plugin metadata carries title, description and a detail path', () => {
  for (const locale of [en, zh]) {
    assert.equal(typeof locale.meta.title, 'string')
    assert.ok(locale.meta.title.length > 0)
    assert.equal(typeof locale.meta.description, 'string')
    assert.equal(locale.meta.detail, 'docs/design.md')
  }
})

test('every locale JSON ui key is registered at runtime and vice versa', () => {
  const jsonEn = Object.keys(en.ui).sort()
  const jsonZh = Object.keys(zh.ui).sort()
  const runtimeEn = Object.keys(dictionaries.en).sort()
  const runtimeZh = Object.keys(dictionaries.zh).sort()
  assert.deepEqual(jsonEn, runtimeEn)
  assert.deepEqual(jsonZh, runtimeEn)
  assert.deepEqual(jsonEn, jsonZh)
})

test('the Chinese dictionary translates every key (no English leftovers)', () => {
  for (const key of Object.keys(dictionaries.en)) {
    assert.notEqual(dictionaries.zh[key], dictionaries.en[key], key + ' is untranslated')
    assert.ok(dictionaries.zh[key].length > 0)
  }
})
test('formatLineLabel delegates to the bound translator with the line count', () => {
  const calls = []
  const t = (key, params) => {
    calls.push([key, params])
    return key + ':' + params.count
  }
  assert.equal(formatLineLabel(t, 5), 'chip.lines:5')
  assert.equal(formatLineLabel(t, 1), 'chip.linesOne:1')
  assert.deepEqual(calls, [['chip.lines', { count: 5 }], ['chip.linesOne', { count: 1 }]])
})

test('the fallback translator covers every key without leaking raw names', () => {
  for (const key of Object.keys(dictionaries.en)) {
    assert.notEqual(fallbackTranslator(key), key, key + ' is not covered by the fallback')
  }
  assert.equal(fallbackTranslator('chip.lines', { count: 3 }), '3 行')
  assert.equal(fallbackTranslator('unknown.key'), 'unknown.key')
})
