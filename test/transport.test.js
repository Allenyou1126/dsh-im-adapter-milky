import test from 'node:test'
import assert from 'node:assert/strict'
import { Status } from '@deepseek-ai/cordis-plugin-im-core'
import {
  installFakeWebSocket, mountBot, waitFor,
} from './helpers/mount.js'

/** @param {number} seq - message sequence. */
function friendMessage(seq) {
  return {
    time: 1_700_000_000,
    self_id: 10001,
    event_type: 'message_receive',
    data: {
      message_scene: 'friend',
      peer_id: 40004,
      message_seq: seq,
      sender_id: 40004,
      time: 1_700_000_000,
      friend: { user_id: 40004, nickname: '好友' },
      segments: [{ type: 'text', data: { text: `msg-${seq}` } }],
    },
  }
}

test('the SDK event source connects with the token and publishes inbound messages', async (t) => {
  const fake = installFakeWebSocket()
  const { ctx, bot, dispose } = await mountBot({
    initialize: false,
    config: {
      transport: 'ws',
      accessToken: 'secret-token',
      reconnect: { interval: 10, attempts: 'always' },
    },
  })
  t.after(async () => {
    await dispose()
    fake.restore()
  })

  await waitFor(() => fake.sockets.length === 1)
  assert.equal(fake.sockets[0].url, 'http://milky.test/event?access_token=secret-token')
  await waitFor(() => bot.status === Status.ONLINE)

  const received = new Promise(resolve => ctx.on('satori/receive', (session) => {
    if (session.event.type === 'message') resolve(session)
  }))
  fake.sockets[0].emit(friendMessage(1))
  const session = await received
  assert.equal(session.event.message.id, 'friend:40004:1')
  assert.equal(session.event.message.chat.id, 'user:40004')
  assert.equal(bot.selfId, '10001')
})

test('events are handled one at a time and unknown events are ignored', async (t) => {
  const fake = installFakeWebSocket()
  const { ctx, bot, dispose } = await mountBot({
    initialize: false,
    config: { transport: 'ws', reconnect: { interval: 10, attempts: 'always' } },
  })
  t.after(async () => {
    await dispose()
    fake.restore()
  })
  await waitFor(() => fake.sockets.length === 1 && bot.status === Status.ONLINE)

  const order = []
  const original = bot.receive.bind(bot)
  bot.receive = async (session) => {
    if (session.event.type === 'message') order.push(session.event.message.id)
    await new Promise(resolve => setTimeout(resolve, 5))
    await original(session)
  }
  const done = new Promise(resolve => ctx.on('satori/receive', (session) => {
    if (session.event.message?.id === 'friend:40004:2') resolve()
  }))
  fake.sockets[0].emit(friendMessage(1))
  fake.sockets[0].emit(friendMessage(2))
  fake.sockets[0].emit({ time: 1, self_id: 10001, event_type: 'friend_nudge', data: {} })
  await done
  assert.deepEqual(order, ['friend:40004:1', 'friend:40004:2'])
})

test('a malformed frame does not break the stream', async (t) => {
  const fake = installFakeWebSocket()
  const { ctx, bot, dispose } = await mountBot({
    initialize: false,
    config: { transport: 'ws', reconnect: { interval: 10, attempts: 'always' } },
  })
  t.after(async () => {
    await dispose()
    fake.restore()
  })
  await waitFor(() => fake.sockets.length === 1 && bot.status === Status.ONLINE)
  fake.sockets[0].emitRaw('{not json')
  const received = new Promise(resolve => ctx.on('satori/receive', (session) => {
    if (session.event.type === 'message') resolve(session)
  }))
  fake.sockets[0].emit(friendMessage(3))
  const session = await received
  assert.equal(session.event.message.id, 'friend:40004:3')
})

test('bot_offline marks the bot offline and a close reconnects', async (t) => {
  const fake = installFakeWebSocket()
  const { ctx, bot, dispose } = await mountBot({
    initialize: false,
    config: { transport: 'ws', reconnect: { interval: 10, attempts: 'always' } },
  })
  t.after(async () => {
    await dispose()
    fake.restore()
  })
  await waitFor(() => fake.sockets.length === 1 && bot.status === Status.ONLINE)

  fake.sockets[0].emit({
    time: 1,
    self_id: 10001,
    event_type: 'bot_offline',
    data: { reason: 'kicked' },
  })
  await waitFor(() => bot.status === Status.OFFLINE)

  const received = new Promise(resolve => ctx.on('satori/receive', (session) => {
    if (session.event.type === 'message') resolve(session)
  }))
  fake.sockets[0].close(1000, 'test')
  await waitFor(() => fake.sockets.length === 2)
  await waitFor(() => bot.status === Status.ONLINE)
  fake.sockets[1].emit(friendMessage(4))
  const session = await received
  assert.equal(session.event.message.id, 'friend:40004:4')
})
