import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  decodeEvent, formatSenderName, readMilkyReferrer,
} from '../lib/decode.js'
import { mountBot } from './helpers/mount.js'

/** @param {string} name - fixture name. */
function fixture(name) {
  return JSON.parse(readFileSync(new URL(`./fixtures/${name}.json`, import.meta.url), 'utf8'))
}

/** @param {object} node - element. @param {(node: object) => void} visit - callback. */
function walk(node, visit) {
  visit(node)
  for (const child of node.children ?? []) walk(child, visit)
}

/** @param {object} content - message content. @returns {object[]} every element. */
function nodesOf(content) {
  const nodes = []
  walk(content, node => nodes.push(node))
  return nodes
}

test('a group message decodes text, mentions, quote, media, forward and cards', async (t) => {
  const { bot, dispose } = await mountBot()
  t.after(dispose)
  const [session] = decodeEvent(bot, fixture('group-message'))
  const message = session.event.message

  assert.equal(message.id, 'group:123456:42')
  assert.deepEqual(message.aliases, ['42'])
  assert.deepEqual(message.chat, { id: 'group:123456', type: 'group', name: '测试群' })
  assert.equal(message.sender.id, '20002')
  assert.equal(message.sender.name, '小明同学[20002] (小明)')
  assert.equal(message.sender.role, 'member')
  assert.deepEqual(message.mentions, {
    self: true,
    all: true,
    users: [{ id: '30003', name: '小红' }],
  })
  assert.equal(message.time, 1_700_000_000_000)

  assert.equal(message.quote.id, 'group:123456:41')
  assert.deepEqual(message.quote.sender, { id: '30003', name: '小红[30003]' })
  assert.equal(message.quote.content.children[0].children[0].attrs.content, '原消息')

  const nodes = nodesOf(message.content)
  const types = nodes.map(node => node.type)
  assert.ok(types.includes('at'))
  assert.ok(types.includes('img'))
  assert.ok(types.includes('audio'))
  assert.ok(types.includes('video'))
  assert.ok(types.includes('file'))
  assert.ok(types.includes('forward'))
  assert.ok(types.includes('raw'))

  const image = nodes.find(node => node.type === 'img')
  assert.equal(image.attrs.src, 'satori:milky/10001/resource/res-1')
  assert.equal(image.attrs.alt, '图片预览')
  assert.equal(image.attrs.width, 640)
  assert.equal(image.attrs.height, 480)

  const audio = nodes.find(node => node.type === 'audio')
  assert.equal(audio.attrs.src, 'satori:milky/10001/resource/res-2')
  assert.equal(audio.attrs.duration, 3)

  const video = nodes.find(node => node.type === 'video')
  assert.equal(video.attrs.src, 'satori:milky/10001/resource/res-3')
  assert.equal(video.attrs.duration, 12)

  const file = nodes.find(node => node.type === 'file')
  assert.equal(file.attrs.name, '报告.pdf')
  assert.equal(file.attrs.size, 1024)
  assert.match(file.attrs.src, /^satori:milky\/10001\/file\/file-1\?scene=group&peer=123456$/)

  const forward = nodes.find(node => node.type === 'forward')
  assert.equal(forward.attrs.id, 'forward-1')
  assert.equal(forward.children.length, 0)

  assert.equal(message.referrer.scene, 'group')
  assert.equal(message.referrer.messageSeq, '42')
  assert.equal(readMilkyReferrer(message.referrer)?.chatId, 'group:123456')
})

test('a friend message is a direct chat named by the remark', async (t) => {
  const { bot, dispose } = await mountBot()
  t.after(dispose)
  const [session] = decodeEvent(bot, fixture('friend-message'))
  const message = session.event.message
  assert.equal(message.id, 'friend:40004:7')
  assert.deepEqual(message.chat, { id: 'user:40004', type: 'direct', name: '好友备注' })
  assert.equal(message.sender.name, '好友备注[40004] (好友昵称)')
  assert.equal(message.mentions.self, true)
  assert.equal(message.time, 1_700_000_001_000)
})

test('a temp message becomes a direct chat keyed by its sender', async (t) => {
  const { bot, dispose } = await mountBot()
  t.after(dispose)
  const [session] = decodeEvent(bot, fixture('temp-message'))
  const message = session.event.message
  assert.equal(message.id, 'temp:50005:9')
  assert.deepEqual(message.chat, { id: 'user:50005', type: 'direct' })
  assert.equal(message.sender.id, '50005')
  assert.equal(message.sender.name, '[50005]')
  assert.equal(message.mentions.self, true)
  assert.equal(message.referrer.scene, 'temp')
  assert.equal(message.referrer.peerId, '123456')
})

test('an empty segment list still yields one element', async (t) => {
  const { bot, dispose } = await mountBot()
  t.after(dispose)
  const [session] = decodeEvent(bot, {
    event_type: 'message_receive',
    time: 1,
    self_id: 10001,
    data: {
      message_scene: 'friend',
      peer_id: 40004,
      message_seq: 1,
      sender_id: 40004,
      time: 1,
      segments: [],
    },
  })
  const nodes = nodesOf(session.event.message.content)
  const raw = nodes.find(node => node.type === 'raw')
  assert.equal(raw.attrs.type, 'empty')
  assert.equal(raw.children[0].attrs.content, '[空消息]')

  const [blank] = decodeEvent(bot, {
    event_type: 'message_receive',
    time: 1,
    self_id: 10001,
    data: {
      message_scene: 'friend',
      peer_id: 40004,
      message_seq: 2,
      sender_id: 40004,
      time: 1,
      segments: [{ type: 'text', data: { text: '' } }],
    },
  })
  const blankRaw = nodesOf(blank.event.message.content).find(node => node.type === 'raw')
  assert.equal(blankRaw.attrs.type, 'empty')
})

test('unrelated and malformed events decode to no session', async (t) => {
  const { bot, dispose } = await mountBot()
  t.after(dispose)
  assert.deepEqual(decodeEvent(bot, { event_type: 'message_recall', data: {} }), [])
  assert.deepEqual(decodeEvent(bot, { event_type: 'message_receive', data: { message_scene: 'nope' } }), [])
  assert.deepEqual(decodeEvent(bot, {}), [])
})

test('the referrer guard refuses foreign shapes', () => {
  assert.equal(readMilkyReferrer({ scene: 'group' }), undefined)
  assert.equal(readMilkyReferrer({ scene: 'group', chatId: 'group:1', messageSeq: 2 })?.chatId, 'group:1')
})

test('sender names always carry the QQ number and use the remark when present', () => {
  assert.equal(formatSenderName('备注', '昵称', 123), '备注[123] (昵称)')
  assert.equal(formatSenderName(undefined, '昵称', 123), '昵称[123]')
  assert.equal(formatSenderName('备注', undefined, 123), '备注[123]')
  assert.equal(formatSenderName(undefined, undefined, 123), '[123]')
})

test('a sender without a remark uses the QQ nickname and number', async (t) => {
  const { bot, dispose } = await mountBot()
  t.after(dispose)
  const [session] = decodeEvent(bot, {
    event_type: 'message_receive',
    time: 1,
    self_id: 10001,
    data: {
      message_scene: 'group',
      peer_id: 123456,
      message_seq: 11,
      sender_id: 20002,
      time: 1,
      group: { group_id: 123456, group_name: '群' },
      group_member: { user_id: 20002, nickname: '只有昵称' },
      segments: [{ type: 'text', data: { text: 'x' } }],
    },
  })
  assert.equal(session.event.message.sender.name, '只有昵称[20002]')
})
