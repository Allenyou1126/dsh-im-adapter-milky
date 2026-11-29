import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const manifest = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))

test('the package is a DSH bundle with the runtime dependency it uses', () => {
  assert.equal(manifest.type, 'module')
  assert.equal(manifest.main, 'index.js')
  assert.equal(manifest.dsh.bundle.patch, './cordis.patch.yml')
  assert.equal(manifest.engines.dsh, '^0.2.3-alpha.3')
  assert.equal(manifest.dependencies['@saltify/milky-tea'], '^0.2.4')
  assert.ok(manifest.peerDependencies['@deepseek-ai/cordis-plugin-im-core'])
  assert.ok(manifest.files.includes('lib'))
  assert.ok(manifest.files.includes('cordis.patch.yml'))
  assert.ok(manifest.files.includes('icon.svg'))
  assert.equal(manifest.exports['./icon'], './icon.svg')
})

test('the bundle patch inserts one adapter row', () => {
  const patch = readFileSync(new URL('../cordis.patch.yml', import.meta.url), 'utf8')
  assert.match(patch, /id: im-milky/)
  assert.match(patch, /name: 'dsh-im-adapter-milky'/)
  assert.match(patch, /inject:\s*\n\s*- im/)
  assert.match(patch, /isolate:\s*\n\s*http: im/)
})

test('locale files are valid display metadata', () => {
  for (const name of ['en', 'zh']) {
    const locale = JSON.parse(readFileSync(new URL(`../locale/${name}.json`, import.meta.url), 'utf8'))
    assert.ok(locale.meta.title)
    assert.ok(locale.meta.description)
  }
})
