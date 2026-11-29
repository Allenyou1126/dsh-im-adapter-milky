import test from 'node:test'
import assert from 'node:assert/strict'
import { PlatformError } from '@deepseek-ai/cordis-plugin-im-core'
import { MilkyApiError, classify } from '../lib/errors.js'

/** @param {number} status - HTTP status. */
function http(status) {
  return new MilkyApiError(`HTTP ${status}`, { status, published: 'no' })
}

test('HTTP statuses map to the core taxonomy', () => {
  assert.equal(classify(http(401)).kind, 'permission')
  assert.equal(classify(http(404)).kind, 'invalid')
  assert.equal(classify(http(415)).kind, 'invalid')
  assert.equal(classify(http(429)).kind, 'rate-limit')
  const server = classify(http(500))
  assert.equal(server.kind, 'retryable')
  assert.equal(server.published, 'unknown')
  for (const status of [401, 404, 415, 429]) assert.equal(classify(http(status)).published, 'no')
})

test('protocol retcodes map to the core taxonomy', () => {
  assert.equal(classify(new MilkyApiError('bad', { status: 200, retcode: -400 })).kind, 'invalid')
  assert.equal(classify(new MilkyApiError('offline', { status: 200, retcode: -403 })).kind, 'permission')
  assert.equal(classify(new MilkyApiError('missing', { status: 200, retcode: -404 })).kind, 'not-found')
  const other = classify(new MilkyApiError('other', { status: 200, retcode: -9 }))
  assert.equal(other.kind, 'fatal')
  assert.equal(other.published, 'no')
})

test('transport failures and aborts stay uncertain', () => {
  const network = classify(new TypeError('fetch failed'))
  assert.equal(network.kind, 'retryable')
  assert.equal(network.published, 'unknown')
  const abort = new Error('aborted')
  abort.name = 'AbortError'
  const cancelled = classify(abort)
  assert.equal(cancelled.kind, 'fatal')
  assert.equal(cancelled.published, 'unknown')
})

test('an existing PlatformError passes through', () => {
  const original = new PlatformError('limit', 'too long', { published: 'no' })
  assert.equal(classify(original), original)
})

test('malformed envelopes are retryable but uncertain', () => {
  const malformed = classify(new MilkyApiError('bad envelope', { malformed: true, published: 'unknown' }))
  assert.equal(malformed.kind, 'retryable')
  assert.equal(malformed.published, 'unknown')
})
