import test from 'node:test'
import assert from 'node:assert/strict'
import {
  PartialSendError, PlatformError, h,
} from '@deepseek-ai/cordis-plugin-im-core'
import { mountBot, failed, ok } from './helpers/mount.js'

const GROUP = { chat: { id: 'group:123456', type: 'group' } }
const DIRECT = { chat: { id: 'user:20002', type: 'direct' } }

test('a group message is sent through send_group_message and carries a composite id', async (t) => {
  let answerSeq = 77
  const { bot, dispose, calls, setHandler } = await mountBot()
  t.after(dispose)
  setHandler((call) => {
    if (call.endpoint === 'send_group_message') return ok({ message_seq: answerSeq++, time: 1_700_000_000 })
    return ok({})
  })
  const result = await bot.send(GROUP, [h.text('你好')])
  const call = calls.find(item => item.endpoint === 'send_group_message')
  assert.deepEqual(call.body, {
    group_id: 123456,
    message: [{ type: 'text', data: { text: '你好' } }],
  })
  assert.equal(result.handle.parts[0].id, 'group:123456:77')
  assert.deepEqual(result.handle.parts[0].aliases, ['77'])
  assert.equal(result.handle.parts[0].time, 1_700_000_000_000)
})

test('a direct message is sent through send_private_message', async (t) => {
  const { bot, dispose, calls, setHandler } = await mountBot()
  t.after(dispose)
  setHandler(call => call.endpoint === 'send_private_message'
    ? ok({ message_seq: 9, time: 1 })
    : ok({}))
  const result = await bot.send(DIRECT, [h.text('hi')])
  const call = calls.find(item => item.endpoint === 'send_private_message')
  assert.deepEqual(call.body, {
    user_id: 20002,
    message: [{ type: 'text', data: { text: 'hi' } }],
  })
  assert.equal(result.handle.parts[0].id, 'friend:20002:9')
})

test('a quote becomes the first reply segment', async (t) => {
  const { bot, dispose, calls, setHandler } = await mountBot()
  t.after(dispose)
  setHandler(call => call.endpoint === 'send_group_message' ? ok({ message_seq: 1, time: 1 }) : ok({}))
  const content = h('message', {}, h('quote', { id: 'group:123456:42' }), h.text('回复'))
  await bot.send(GROUP, content)
  const call = calls.find(item => item.endpoint === 'send_group_message')
  assert.deepEqual(call.body.message[0], { type: 'reply', data: { message_seq: 42 } })
})

test('a file is uploaded through the file API', async (t) => {
  const { bot, dispose, calls, setHandler } = await mountBot()
  t.after(dispose)
  setHandler(call => call.endpoint === 'upload_group_file' ? ok({ file_id: 'file-9' }) : ok({}))
  const result = await bot.send(GROUP, [
    h('file', { src: 'https://example.com/a.pdf', name: 'a.pdf' }),
  ])
  const call = calls.find(item => item.endpoint === 'upload_group_file')
  assert.deepEqual(call.body, {
    group_id: 123456,
    parent_folder_id: '/',
    file_uri: 'https://example.com/a.pdf',
    file_name: 'a.pdf',
  })
  assert.equal(result.handle.parts[0].id, 'file:group:123456:file-9')
  assert.equal(result.handle.parts[0].kind, 'file')
})

test('recall goes through the scene-specific API', async (t) => {
  const { bot, dispose, calls, setHandler } = await mountBot()
  t.after(dispose)
  setHandler((call) => {
    if (call.endpoint === 'send_group_message') return ok({ message_seq: 5, time: 1 })
    if (call.endpoint === 'recall_group_message') return ok({})
    return ok({})
  })
  const result = await bot.send(GROUP, [h.text('撤')])
  await bot.delete(result.handle)
  assert.deepEqual(calls.find(item => item.endpoint === 'recall_group_message').body, {
    group_id: 123456,
    message_seq: 5,
  })
})

test('a protocol refusal is classified as published=no', async (t) => {
  const { bot, dispose, setHandler } = await mountBot()
  t.after(dispose)
  setHandler(() => failed(-400, '参数错误'))
  await assert.rejects(
    bot.send(GROUP, [h.text('bad')]),
    (error) => {
      assert.ok(error instanceof PlatformError)
      assert.equal(error.kind, 'invalid')
      assert.equal(error.published, 'no')
      return true
    },
  )
})

test('a failure after a published part is a PartialSendError', async (t) => {
  let sent = 0
  const { bot, dispose, setHandler } = await mountBot({ config: { maxTextChars: 3 } })
  t.after(dispose)
  setHandler((call) => {
    if (call.endpoint !== 'send_group_message') return ok({})
    sent += 1
    return sent === 1 ? ok({ message_seq: 1, time: 1 }) : failed(-400, 'second part refused')
  })
  await assert.rejects(
    bot.send(GROUP, [h.text('abcdef')]),
    (error) => {
      assert.ok(error instanceof PartialSendError)
      assert.equal(error.handle.parts.length, 1)
      return true
    },
  )
})

test('HTTP 401 is a permission refusal that published nothing', async (t) => {
  const { bot, dispose, setHandler } = await mountBot()
  t.after(dispose)
  setHandler(call => call.endpoint === 'send_group_message'
    ? new Response('unauthorized', { status: 401 })
    : undefined)
  await assert.rejects(
    bot.send(GROUP, [h.text('x')]),
    (error) => {
      assert.ok(error instanceof PlatformError)
      assert.equal(error.kind, 'permission')
      assert.equal(error.published, 'no')
      return true
    },
  )
})

test('HTTP 5xx stays retryable but uncertain', async (t) => {
  const { bot, dispose, setHandler } = await mountBot()
  t.after(dispose)
  setHandler(call => call.endpoint === 'send_group_message'
    ? new Response('boom', { status: 500 })
    : undefined)
  await assert.rejects(
    bot.send(GROUP, [h.text('x')]),
    (error) => {
      assert.ok(error instanceof PlatformError)
      assert.equal(error.kind, 'retryable')
      assert.equal(error.published, 'unknown')
      return true
    },
  )
})
