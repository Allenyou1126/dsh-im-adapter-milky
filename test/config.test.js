import test from 'node:test'
import assert from 'node:assert/strict'
import { Config, DEFAULT_BASE_URL, normalizeBaseUrl } from '../lib/config.js'

test('configuration defaults', () => {
  const config = Config({})
  assert.equal(config.baseUrl, DEFAULT_BASE_URL)
  assert.equal(config.userId, 0)
  assert.equal(config.transport, 'ws')
  assert.deepEqual(config.reconnect, { interval: 5_000, attempts: 'always' })
  assert.equal(config.requestTimeoutMs, 60_000)
  assert.equal(config.maxTextChars, 4_000)
  assert.equal(config.maxMediaBytes, 10 * 1024 * 1024)
  assert.equal(config.allowAtAll, false)
  assert.equal(config.recallWindowMs, 120_000)
})

test('configuration accepts a pinned bot and a numeric retry cap', () => {
  const config = Config({
    baseUrl: 'http://10.0.0.2:8080/',
    userId: 10001,
    accessToken: 'secret',
    transport: 'none',
    reconnect: { interval: 1_000, attempts: 3 },
  })
  assert.equal(config.userId, 10001)
  assert.equal(config.accessToken, 'secret')
  assert.equal(config.transport, 'none')
  assert.equal(config.reconnect.attempts, 3)
})

test('configuration rejects an unknown transport and a negative retry cap', () => {
  assert.throws(() => Config({ transport: 'sse' }))
  assert.throws(() => Config({ reconnect: { attempts: -1 } }))
})

test('base URL normalization keeps the path and drops trailing slashes', () => {
  assert.equal(normalizeBaseUrl('http://milky.test:3000/'), 'http://milky.test:3000')
  assert.equal(normalizeBaseUrl('https://milky.test/base/'), 'https://milky.test/base')
  assert.throws(() => normalizeBaseUrl('ftp://milky.test'))
})
