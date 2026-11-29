/**
 * Optional read capabilities: one message by id, merged-forward expansion and
 * group member pages.
 *
 * @module dsh-im-adapter-milky/read
 */

import { decodeForwardEntries, decodeMessage } from './decode.js'
import { messageId, parseChatTarget, parseMessageId, sceneOfChat } from './ids.js'

/**
 * Resolve the scene/peer/seq of one stored message id for a chat.
 *
 * @param {object} chat - chat the caller is allowed to read.
 * @param {string} id - stored message id.
 * @returns {{scene: 'friend'|'group'|'temp', peer: string, messageSeq: string}} the address.
 */
function addressOf(chat, id) {
  const target = parseChatTarget(chat)
  const parsed = parseMessageId(id)
  const scene = parsed.scene ?? sceneOfChat(chat)
  const peer = parsed.peer ?? target.peer
  const expected = scene === 'group' ? 'group' : 'user'
  if (chat.id !== `${expected}:${target.peer}`) {
    throw new Error(`Milky message ${id} does not belong to ${chat.id}`)
  }
  if (scene === 'group' && peer !== target.peer) {
    throw new Error(`Milky group message ${id} does not belong to ${chat.id}`)
  }
  return { scene, peer, messageSeq: parsed.messageSeq }
}

/**
 * Visit every element of a tree.
 *
 * @param {object} node - root element.
 * @param {(node: object) => void} visit - callback.
 */
function walk(node, visit) {
  visit(node)
  for (const child of node.children ?? []) walk(child, visit)
}

/**
 * Fill every unexpanded `<forward>` with the entries the platform returns.
 *
 * @param {object} bot - adapter.
 * @param {object} content - message content.
 * @returns {Promise<void>} resolves after all expansions.
 */
async function expandForwards(bot, content) {
  const forwards = []
  walk(content, (node) => {
    if (node.type === 'forward' && (node.children ?? []).length === 0) forwards.push(node)
  })
  for (const node of forwards) {
    const forwardId = node.attrs?.id
    if (typeof forwardId !== 'string' || !forwardId) continue
    try {
      const answer = await bot.client.message.getForwardedMessages({ forward_id: forwardId })
      const entries = Array.isArray(answer?.messages) ? answer.messages : []
      const expanded = decodeForwardEntries(bot, forwardId, entries)
      node.children = expanded.children
    } catch (error) {
      bot.ctx.logger?.warn?.('milky: forward %s could not be expanded: %s',
        forwardId, error instanceof Error ? error.message : String(error))
    }
  }
}

/**
 * Read one message.
 *
 * @param {object} bot - adapter.
 * @param {object} chat - chat the caller is allowed to read.
 * @param {string} id - stored message id.
 * @returns {Promise<object>} the decoded `InboundMessage`.
 */
export async function getMessage(bot, chat, id) {
  const { scene, peer, messageSeq } = addressOf(chat, id)
  const answer = await bot.client.message.getMessage({
    message_scene: scene,
    peer_id: Number(peer),
    message_seq: Number(messageSeq),
  })
  const message = decodeMessage(bot, answer?.message, Date.now())
  if (message.chat.id !== chat.id) {
    throw new Error(`Milky message ${id} belongs to ${message.chat.id}, not ${chat.id}`)
  }
  await expandForwards(bot, message.content)
  // Re-decode after replacing forward placeholders so `id`/aliases stay the
  // canonical composite form even when the platform returned a raw seq.
  message.id = messageId(scene, peer, messageSeq)
  message.aliases = [messageSeq]
  return message
}

/**
 * One page of group members. The platform has no pagination, so the full list
 * is read once and sliced by an offset cursor.
 *
 * @param {object} bot - adapter.
 * @param {object} chat - chat to list.
 * @param {string} [cursor] - offset cursor from the previous page.
 * @param {number} [limit] - page size, default 200.
 * @returns {Promise<{data: object[], next?: string}>} one page.
 */
export async function members(bot, chat, cursor, limit = 200) {
  if (sceneOfChat(chat) !== 'group') return { data: [] }
  const { peer } = parseChatTarget(chat)
  const answer = await bot.client.system.getGroupMemberList({ group_id: Number(peer) })
  const all = Array.isArray(answer?.members) ? answer.members : []
  const offset = Number.isSafeInteger(Number(cursor)) && Number(cursor) >= 0 ? Number(cursor) : 0
  const size = Math.max(1, Math.min(Number(limit) || 200, 1_000))
  const page = all.slice(offset, offset + size)
  const data = page.map((member) => {
    const user = { id: String(member.user_id) }
    const name = typeof member.card === 'string' && member.card.trim()
      ? member.card
      : typeof member.nickname === 'string' && member.nickname.trim() ? member.nickname : undefined
    if (name) user.name = name
    if (member.role === 'owner' || member.role === 'admin' || member.role === 'member') user.role = member.role
    return user
  })
  const next = offset + page.length < all.length ? String(offset + page.length) : undefined
  return next === undefined ? { data } : { data, next }
}
