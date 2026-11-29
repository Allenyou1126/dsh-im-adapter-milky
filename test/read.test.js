import test from 'node:test'
import assert from 'node:assert/strict'
import { mountBot, ok } from './helpers/mount.js'

/** @param {object} call - recorded call. */
function groupMessage(call) {
  return {
    message_scene: 'group',
    peer_id: 123456,
    message_seq: call.body.message_seq,
    sender_id: 20002,
    time: 1_700_000_000,
    group: { group_id: 123456, group_name: '测试群' },
    group_member: { user_id: 20002, nickname: '小明' },
    segments: [
      { type: 'text', data: { text: '原文' } },
      { type: 'forward', data: { forward_id: 'forward-1' } },
    ],
  }
}

test('getMessage reads one message and expands its merged forward', async (t) => {
  const { bot, dispose, calls, setHandler } = await mountBot()
  t.after(dispose)
  setHandler((call) => {
    if (call.endpoint === 'get_message') return ok({ message: groupMessage(call) })
    if (call.endpoint === 'get_forwarded_messages') {
      return ok({
        messages: [
          { sender_name: '甲', time: 1, segments: [{ type: 'text', data: { text: '一' } }] },
          { sender_name: '乙', time: 2, segments: [{ type: 'text', data: { text: '二' } }] },
        ],
      })
    }
    return ok({})
  })
  const chat = { id: 'group:123456', type: 'group' }
  const message = await bot.getMessage(chat, 'group:123456:7')
  assert.equal(message.id, 'group:123456:7')
  assert.equal(message.chat.id, 'group:123456')
  const forward = message.content.children.find(node => node.type === 'forward')
  assert.equal(forward.attrs.id, 'forward-1')
  assert.equal(forward.children.length, 3)
  assert.equal(forward.children[0].attrs.content, '甲: 一')
  const get = calls.find(call => call.endpoint === 'get_message')
  assert.deepEqual(get.body, { message_scene: 'group', peer_id: 123456, message_seq: 7 })
})

test('getMessage rejects a message from another chat', async (t) => {
  const { bot, dispose, setHandler } = await mountBot()
  t.after(dispose)
  setHandler(call => call.endpoint === 'get_message' ? ok({
    message: {
      message_scene: 'group',
      peer_id: 999,
      message_seq: 7,
      sender_id: 1,
      time: 1,
      segments: [{ type: 'text', data: { text: 'x' } }],
    },
  }) : ok({}))
  await assert.rejects(bot.getMessage({ id: 'group:123456', type: 'group' }, 'group:123456:7'))
})

test('members paginates the group roster by offset', async (t) => {
  const { bot, dispose, setHandler } = await mountBot()
  t.after(dispose)
  setHandler(call => call.endpoint === 'get_group_member_list'
    ? ok({
      members: [
        { user_id: 1, nickname: 'a' },
        { user_id: 2, nickname: 'b', card: 'B', role: 'admin' },
        { user_id: 3, nickname: 'c', role: 'owner' },
      ],
    })
    : ok({}))
  const chat = { id: 'group:123456', type: 'group' }
  const first = await bot.members(chat, undefined, 2)
  assert.deepEqual(first.data, [
    { id: '1', name: 'a' },
    { id: '2', name: 'B', role: 'admin' },
  ])
  assert.equal(first.next, '2')
  const second = await bot.members(chat, first.next, 2)
  assert.deepEqual(second.data, [{ id: '3', name: 'c', role: 'owner' }])
  assert.equal(second.next, undefined)
})

test('members is empty for a direct chat', async (t) => {
  const { bot, dispose } = await mountBot()
  t.after(dispose)
  assert.deepEqual(await bot.members({ id: 'user:40004', type: 'direct' }), { data: [] })
})
