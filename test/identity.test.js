import test from 'node:test'
import assert from 'node:assert/strict'
import { Status } from '@deepseek-ai/cordis-plugin-im-core'
import {
  mountBot, waitFor,
} from './helpers/mount.js'

test('a pinned userId sets the bot id before the connection', async (t) => {
  const { bot, dispose } = await mountBot({ initialize: false })
  t.after(dispose)
  assert.equal(bot.id, 'milky:10001')
  assert.equal(bot.selfId, '10001')
  await bot.initialize()
  assert.equal(bot.id, 'milky:10001')
  assert.equal(bot.user.id, '10001')
  assert.equal(bot.user.name, 'test bot')
})

test('userId 0 learns the bot id from get_login_info', async (t) => {
  const { bot, dispose } = await mountBot({ config: { userId: 0 }, initialize: false })
  t.after(dispose)
  assert.equal(bot.id, 'milky:pending')
  assert.equal(bot.selfId, '')
  await bot.initialize()
  assert.equal(bot.id, 'milky:10001')
  assert.equal(bot.selfId, '10001')
})

test('a pinned userId that disagrees with the login is refused', async (t) => {
  const { bot, dispose } = await mountBot({ config: { userId: 99999 }, initialize: false })
  t.after(dispose)
  await assert.rejects(bot.initialize(), /pins userId 99999/)
})

test('the REST-only transport comes online after identity', async (t) => {
  const { bot, dispose } = await mountBot({ initialize: false })
  t.after(dispose)
  await bot.initialize()
  await waitFor(() => bot.status === Status.ONLINE)
})
