import test from 'node:test'
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { h } from '@deepseek-ai/cordis-plugin-im-core'
import {
  expectGolden, renderCorpus, runConformance,
} from '@deepseek-ai/cordis-plugin-im-core/testing'
import { mountBot } from './helpers/mount.js'

const TARGET = { chat: { id: 'group:123456', type: 'group' } }
const GOLDENS = fileURLToPath(new URL('./goldens', import.meta.url))

test('the text mode passes conformance', async (t) => {
  const { bot, dispose } = await mountBot()
  t.after(dispose)
  bot.upload = async ref => ({ key: `resolved:${ref.kind}:${ref.src}` })
  const result = await runConformance(bot, 'text', { target: TARGET })
  assert.equal(result.ok, true, JSON.stringify(result.problems, null, 2))
})

test('the text mode keeps its payload golden', async (t) => {
  const { bot, dispose } = await mountBot()
  t.after(dispose)
  bot.upload = async ref => ({ key: `resolved:${ref.kind}:${ref.src}` })
  const payloads = await renderCorpus(bot, 'text', { target: TARGET })
  expectGolden('text', payloads, { dir: GOLDENS })
})

test('long text is split into messages of maxTextChars', async (t) => {
  const { bot, dispose } = await mountBot({ config: { maxTextChars: 5 } })
  t.after(dispose)
  const { payloads } = await bot.render(TARGET, [h.text('abcdefghijkl')])
  assert.equal(payloads.length, 3)
  const texts = payloads.map(payload => payload.segments.map(segment => segment.data.text ?? '').join(''))
  assert.deepEqual(texts, ['abcde', 'fghij', 'kl'])
  for (const text of texts) assert.ok([...text].length <= 5)
})

test('@all is opt-in', async (t) => {
  const off = await mountBot()
  t.after(off.dispose)
  const refused = await off.bot.render(TARGET, [h('at', { type: 'all' })])
  assert.deepEqual(refused.payloads[0].segments, [{
    type: 'text',
    data: { text: '@全体成员' },
  }])

  const on = await mountBot({ config: { allowAtAll: true } })
  t.after(on.dispose)
  const allowed = await on.bot.render(TARGET, [h('at', { type: 'all' })])
  assert.deepEqual(allowed.payloads[0].segments, [{ type: 'mention_all', data: {} }])
})

test('a root quote becomes the first reply segment of part 0 only', async (t) => {
  const { bot, dispose } = await mountBot({ config: { maxTextChars: 3 } })
  t.after(dispose)
  const content = h('message', {}, h('quote', { id: 'group:123456:42' }), h.text('abcdef'))
  const { payloads } = await bot.render(TARGET, content)
  assert.equal(payloads.length, 2)
  assert.deepEqual(payloads[0].segments[0], { type: 'reply', data: { message_seq: 42 } })
  assert.ok(payloads[1].segments.every(segment => segment.type !== 'reply'))
})

test('links keep their label and href', async (t) => {
  const { bot, dispose } = await mountBot()
  t.after(dispose)
  const { payloads } = await bot.render(TARGET, [
    h('a', { href: 'https://example.com/docs' }, '文档'),
  ])
  assert.equal(payloads[0].segments[0].data.text, '文档 (https://example.com/docs)')
})

test('a file element becomes an upload draft', async (t) => {
  const { bot, dispose } = await mountBot()
  t.after(dispose)
  bot.upload = async ref => ({ key: `resolved:${ref.kind}:${ref.src}` })
  const { payloads } = await bot.render(TARGET, [
    h('file', { src: 'https://example.com/a.pdf', name: 'a.pdf' }),
  ])
  assert.deepEqual(payloads, [{
    kind: 'file',
    uri: 'dryrun:file:https://example.com/a.pdf',
    name: 'a.pdf',
  }])
})
