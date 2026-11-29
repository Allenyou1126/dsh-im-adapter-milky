import test from 'node:test'
import assert from 'node:assert/strict'
import { failed, mountBot, ok } from './helpers/mount.js'

/** @param {object} call - recorded call. */
function routes(call) {
  if (call.endpoint === 'get_resource_temp_url') return ok({ url: 'http://cdn.test/tmp.png' })
  if (call.endpoint === 'get_group_file_download_url') return ok({ download_url: 'http://cdn.test/group.bin' })
  if (call.endpoint === 'get_private_file_download_url') return ok({ download_url: 'http://cdn.test/private.bin' })
  return undefined
}

test('a satori resource URL resolves a fresh platform URL and redirects', async (t) => {
  const { ctx, bot, dispose } = await mountBot({
    handler: (call) => {
      if (call.endpoint === 'get_resource_temp_url') return ok({ url: 'http://cdn.test/tmp.png' })
      if (call.url === 'http://cdn.test/tmp.png') {
        return new Response(new Uint8Array([1, 2, 3]), { headers: { 'content-type': 'image/png' } })
      }
      return undefined
    },
  })
  t.after(dispose)
  const response = await ctx.http.get(bot.getInternalUrl('/resource/res-1'), { responseType: raw => raw })
  assert.equal(response.status, 200)
  assert.deepEqual(new Uint8Array(await response.arrayBuffer()), new Uint8Array([1, 2, 3]))
  assert.equal(bot.resourceUrl('res-1'), 'http://cdn.test/tmp.png')
})

test('group and private file routes use the scene-specific download API', async (t) => {
  const { ctx, bot, dispose, calls } = await mountBot({
    handler: (call) => {
      const answer = routes(call)
      if (answer) return answer
      if (call.url === 'http://cdn.test/group.bin' || call.url === 'http://cdn.test/private.bin') {
        return new Response('bytes')
      }
      return undefined
    },
  })
  t.after(dispose)
  await ctx.http.get(bot.getInternalUrl('/file/f1', { scene: 'group', peer: '123456' }), { responseType: raw => raw })
  assert.deepEqual(calls.find(call => call.endpoint === 'get_group_file_download_url').body, {
    group_id: 123456,
    file_id: 'f1',
  })
  await ctx.http.get(bot.getInternalUrl('/file/f2', { scene: 'friend', peer: '40004', hash: 'h' }), {
    responseType: raw => raw,
  })
  assert.deepEqual(calls.find(call => call.endpoint === 'get_private_file_download_url').body, {
    user_id: 40004,
    file_id: 'f2',
    file_hash: 'h',
  })
})

test('a failed URL lookup becomes a 502 for the media layer', async (t) => {
  const { ctx, bot, dispose } = await mountBot({
    handler: call => call.endpoint === 'get_resource_temp_url' ? failed(-404, 'gone') : undefined,
  })
  t.after(dispose)
  await assert.rejects(
    ctx.http.get(bot.getInternalUrl('/resource/missing'), { responseType: raw => raw }),
  )
})
