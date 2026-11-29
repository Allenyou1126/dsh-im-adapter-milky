import test from 'node:test'
import assert from 'node:assert/strict'
import { mountBot } from './helpers/mount.js'

test('the SDK client sends the bearer token through the DSH http bridge', async (t) => {
  const { bot, calls, dispose } = await mountBot({ config: { accessToken: 'secret' } })
  t.after(dispose)
  const call = calls.find(item => item.endpoint === 'get_login_info')
  assert.equal(call.headers.get('authorization'), 'Bearer secret')
  assert.equal(call.headers.get('content-type'), 'application/json')
  assert.equal(call.method, 'POST')
  assert.deepEqual(call.body, {})
  assert.equal(bot.selfId, '10001')
})
