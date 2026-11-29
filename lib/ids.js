/**
 * Identity conventions of the Milky adapter.
 *
 * Milky's `message_seq` is unique only inside one conversation, while the IM
 * host keys every message by `${bot.id}|${message.id}` without the chat. A
 * message id therefore carries `scene:peer:seq`; `aliases` carry the bare
 * sequence so a quote can be rendered as `{ type: 'reply', message_seq }`
 * against the target chat.
 *
 * @module dsh-im-adapter-milky/ids
 */

/** Scenes of an incoming Milky message. */
export const SCENES = /** @type {const} */ (['friend', 'group', 'temp'])

/**
 * Format a positive integer id, accepting the string form Milky may produce.
 *
 * @param value - platform id.
 * @param label - what the id names, for the error.
 * @returns the canonical decimal string.
 */
export function numericId(value, label = 'id') {
  const text = typeof value === 'number' ? String(value) : typeof value === 'string' ? value.trim() : ''
  if (!/^\d+$/.test(text) || !Number.isSafeInteger(Number(text)) || Number(text) <= 0) {
    throw new TypeError(`Milky ${label} must be a positive integer, got ${JSON.stringify(value)}`)
  }
  return String(Number(text))
}

/**
 * Platform chat id of one scene.
 *
 * @param scene - `friend` / `group` / `temp`.
 * @param peer - group number or user number.
 * @returns `group:<id>` for groups, `user:<id>` for friend and temp chats.
 */
export function chatId(scene, peer) {
  const id = numericId(peer, 'peer_id')
  return scene === 'group' ? `group:${id}` : `user:${id}`
}

/**
 * Platform message id: `<scene>:<peer>:<seq>`.
 *
 * @param scene - message scene.
 * @param peer - group number or user number.
 * @param seq - Milky `message_seq`.
 * @returns the globally unique message id within one bot.
 */
export function messageId(scene, peer, seq) {
  if (!SCENES.includes(scene)) throw new TypeError(`Milky message scene must be one of ${SCENES.join(', ')}`)
  return `${scene}:${numericId(peer, 'peer_id')}:${numericId(seq, 'message_seq')}`
}

/**
 * Parse a message id, or a bare sequence.
 *
 * @param value - `<scene>:<peer>:<seq>` or `<seq>`.
 * @returns the parts; `scene` and `peer` are absent for a bare sequence.
 */
export function parseMessageId(value) {
  const text = typeof value === 'number' ? String(value) : typeof value === 'string' ? value.trim() : ''
  const composite = /^(group|friend|temp):(\d+):(\d+)$/.exec(text)
  if (composite) {
    return {
      scene: composite[1],
      peer: numericId(composite[2], 'peer_id'),
      messageSeq: numericId(composite[3], 'message_seq'),
    }
  }
  if (/^\d+$/.test(text)) return { messageSeq: numericId(text, 'message_seq') }
  throw new TypeError(`Milky message id must be <scene>:<peer>:<seq> or <seq>, got ${JSON.stringify(value)}`)
}

/**
 * Parse the self-describing chat id of a target.
 *
 * @param chat - `ChatRef` from a target.
 * @returns `{ scene, peer, chatId }`; scene is `group` or `friend`.
 */
export function parseChatTarget(chat) {
  const value = typeof chat?.id === 'string' ? chat.id : ''
  const match = /^(group|user):(\d+)$/.exec(value)
  if (!match) {
    throw new TypeError(`Milky chat id must be group:<id> or user:<id>, got ${JSON.stringify(value)}`)
  }
  return {
    scene: match[1] === 'group' ? 'group' : 'friend',
    peer: numericId(match[2], 'chat id'),
    chatId: value,
  }
}

/**
 * Scene implied by a chat type.
 *
 * @param chat - `ChatRef`.
 * @returns `group` for group chats, `friend` otherwise.
 */
export function sceneOfChat(chat) {
  const value = typeof chat?.id === 'string' ? chat.id : ''
  return value.startsWith('group:') ? 'group' : 'friend'
}

/**
 * The `message_seq` a reply should quote.
 *
 * The host hands back either the first stored alias (a bare sequence) or the
 * message id. Both are accepted; a malformed value yields `undefined` so the
 * send proceeds without a quote instead of failing.
 *
 * @param value - quote id from `SendContext`.
 * @returns the sequence, or `undefined`.
 */
export function quoteSeq(value) {
  if (value === undefined || value === null || value === '') return undefined
  try {
    return parseMessageId(value).messageSeq
  } catch {
    return undefined
  }
}
