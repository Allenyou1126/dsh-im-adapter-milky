import test from 'node:test'
import assert from 'node:assert/strict'
import { ResourceRef, ResourceTooLargeError } from '@deepseek-ai/cordis-plugin-im-core'
import { mountBot } from './helpers/mount.js'

test('public URLs pass through to the protocol implementation', async (t) => {
  const { bot, dispose } = await mountBot()
  t.after(dispose)
  const resolved = await bot.upload(new ResourceRef('image', 'https://example.com/a.png'), 'global', {
    fetch: async () => {
      throw new Error('must not fetch a public URL')
    },
    signal: new AbortController().signal,
  })
  assert.deepEqual(resolved, { key: 'https://example.com/a.png' })
})

test('base64 sources become base64:// URIs with a TTL', async (t) => {
  const { bot, dispose } = await mountBot()
  t.after(dispose)
  const resolved = await bot.upload(new ResourceRef('image', 'base64://AAEC'), 'global', {
    fetch: async () => {
      throw new Error('must not fetch inline bytes')
    },
    signal: new AbortController().signal,
  })
  assert.equal(resolved.key, 'base64://AAEC')
  assert.ok(resolved.expiresAt > Date.now())
})

test('host files are fetched and inlined', async (t) => {
  const { bot, dispose } = await mountBot()
  t.after(dispose)
  let asked
  const resolved = await bot.upload(new ResourceRef('file', 'file:///tmp/a.bin'), 'global', {
    fetch: async (src) => {
      asked = src
      return { data: new Uint8Array([1, 2, 3]) }
    },
    signal: new AbortController().signal,
  })
  assert.equal(asked, 'file:///tmp/a.bin')
  assert.equal(resolved.key, `base64://${Buffer.from([1, 2, 3]).toString('base64')}`)
})

test('the byte limit rejects an oversized inline resource', async (t) => {
  const { bot, dispose } = await mountBot({ config: { maxMediaBytes: 2 } })
  t.after(dispose)
  const error = await bot.upload(new ResourceRef('image', 'base64://AAECAwQ='), 'global', {
    fetch: async () => ({ data: new Uint8Array([1, 2, 3, 4, 5]) }),
    signal: new AbortController().signal,
  }).catch(value => value)
  assert.ok(error instanceof ResourceTooLargeError)
  assert.equal(bot.classify(error).kind, 'limit')
  assert.equal(bot.classify(error).published, 'no')
  await assert.rejects(
    bot.upload(new ResourceRef('image', 'file:///tmp/a.bin'), 'global', {
      fetch: async () => ({ data: new Uint8Array([1, 2, 3]) }),
      signal: new AbortController().signal,
    }),
    ResourceTooLargeError,
  )
})

test('resources are cached under a global scope', async (t) => {
  const { bot, dispose } = await mountBot()
  t.after(dispose)
  assert.equal(bot.resourceScope({ chat: { id: 'group:1', type: 'group' } }, 'image'), 'global')
})
