import test from 'node:test'
import assert from 'node:assert/strict'
import {
  chatId, messageId, parseChatTarget, parseMessageId, quoteSeq, sceneOfChat,
} from '../lib/ids.js'

test('chat ids are self-describing', () => {
  assert.equal(chatId('group', 123456), 'group:123456')
  assert.equal(chatId('friend', 20002), 'user:20002')
  assert.equal(chatId('temp', 20002), 'user:20002')
  assert.deepEqual(parseChatTarget({ id: 'group:123456' }), {
    scene: 'group', peer: '123456', chatId: 'group:123456',
  })
  assert.deepEqual(parseChatTarget({ id: 'user:20002' }), {
    scene: 'friend', peer: '20002', chatId: 'user:20002',
  })
  assert.equal(sceneOfChat({ id: 'group:1' }), 'group')
  assert.equal(sceneOfChat({ id: 'user:1' }), 'friend')
})

test('message ids are globally unique inside one bot', () => {
  const id = messageId('group', 123456, 42)
  assert.equal(id, 'group:123456:42')
  assert.deepEqual(parseMessageId(id), {
    scene: 'group', peer: '123456', messageSeq: '42',
  })
  assert.deepEqual(parseMessageId('42'), { messageSeq: '42' })
  assert.equal(quoteSeq(id), '42')
  assert.equal(quoteSeq('42'), '42')
  assert.equal(quoteSeq('not-an-id'), undefined)
})

test('malformed ids are refused', () => {
  assert.throws(() => chatId('group', 'abc'), TypeError)
  assert.throws(() => parseChatTarget({ id: 'temp:1' }), TypeError)
  assert.throws(() => parseMessageId('group:1'), TypeError)
  assert.throws(() => messageId('video', 1, 2), TypeError)
})
