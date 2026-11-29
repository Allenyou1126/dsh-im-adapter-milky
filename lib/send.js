/**
 * The network stage of the Milky adapter: message/file publication and recall.
 *
 * Modes serialize only the request body; this stage owns the target chat, the
 * reply segment and the platform id bookkeeping (the message id is
 * `scene:peer:seq`, the bare seq is an alias).
 *
 * @module dsh-im-adapter-milky/send
 */

import { PlatformError } from '@deepseek-ai/cordis-plugin-im-core'
import { MilkyApiError } from './errors.js'
import { messageId, parseChatTarget, parseMessageId } from './ids.js'

/**
 * Target chat of one send, as a `PlatformError` on a malformed id.
 *
 * @param {object} bot - adapter.
 * @param {object} target - send target.
 * @returns {{scene: 'group'|'friend', peer: string}} the address.
 */
function addressOf(bot, target) {
  try {
    return parseChatTarget(target.chat)
  } catch (error) {
    throw new PlatformError('invalid', `${bot.id}: ${error instanceof Error ? error.message : String(error)}`, {
      published: 'no',
      cause: error,
    })
  }
}

/** @param {unknown} payload - mode payload. @returns {object} a shallow copy. */
function asPayload(payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new PlatformError('invalid', 'milky: sendPayload expects one message or file payload', { published: 'no' })
  }
  return payload
}

/**
 * Publish one message or file payload.
 *
 * @param {object} bot - adapter.
 * @param {unknown} payload - serialized payload.
 * @param {object} target - target chat.
 * @param {object} _ctx - send context (quote is already in the payload).
 * @returns {Promise<object>} the published part.
 */
export async function sendPayload(bot, payload, target, _ctx) {
  const body = asPayload(payload)
  const { scene, peer } = addressOf(bot, target)
  if (body.kind === 'file') {
    const fileName = typeof body.name === 'string' && body.name ? body.name : 'file'
    const answer = scene === 'group'
      ? await bot.client.file.uploadGroupFile({
        group_id: Number(peer), parent_folder_id: '/', file_uri: body.uri, file_name: fileName,
      })
      : await bot.client.file.uploadPrivateFile({ user_id: Number(peer), file_uri: body.uri, file_name: fileName })
    const fileId = typeof answer?.file_id === 'string' ? answer.file_id : String(answer?.file_id ?? '')
    if (!fileId) {
      throw new MilkyApiError('Milky file upload returned no file_id', { published: 'unknown' })
    }
    return { id: `file:${scene}:${peer}:${fileId}`, kind: 'file', time: Date.now() }
  }

  const segments = Array.isArray(body.segments) ? body.segments : []
  const answer = scene === 'group'
    ? await bot.client.message.sendGroupMessage({ group_id: Number(peer), message: segments })
    : await bot.client.message.sendPrivateMessage({ user_id: Number(peer), message: segments })
  const seq = Number(answer?.message_seq)
  if (!Number.isSafeInteger(seq) || seq <= 0) {
    throw new MilkyApiError('Milky send returned no message_seq', { published: 'unknown' })
  }
  const id = messageId(scene, peer, seq)
  const seconds = Number(answer?.time)
  return {
    id,
    kind: 'message',
    time: Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : Date.now(),
    aliases: [String(seq)],
    referrer: { scene, peerId: peer, messageSeq: String(seq) },
  }
}

/**
 * Recall one published message.
 *
 * @param {object} bot - adapter.
 * @param {object} part - published part.
 * @param {object} handle - message handle carrying the target.
 * @returns {Promise<void>} resolves after the platform accepted the recall.
 */
export async function deletePart(bot, part, handle) {
  if (part?.kind !== 'message') {
    throw new PlatformError('invalid', `${bot.id}: Milky cannot recall a ${part?.kind ?? 'unknown'} part`, {
      published: 'no',
    })
  }
  let parsed
  try {
    parsed = parseMessageId(part.id)
  } catch (error) {
    throw new PlatformError('invalid', `${bot.id}: ${error instanceof Error ? error.message : String(error)}`, {
      published: 'no',
      cause: error,
    })
  }
  const { scene, peer } = addressOf(bot, handle.target)
  if (parsed.scene !== undefined && (parsed.scene !== scene || parsed.peer !== peer)) {
    throw new PlatformError('invalid', `${bot.id}: message ${part.id} does not belong to ${handle.target?.chat?.id}`, {
      published: 'no',
    })
  }
  if (scene === 'group') {
    await bot.client.message.recallGroupMessage({ group_id: Number(peer), message_seq: Number(parsed.messageSeq) })
  } else {
    await bot.client.message.recallPrivateMessage({ user_id: Number(peer), message_seq: Number(parsed.messageSeq) })
  }
}
