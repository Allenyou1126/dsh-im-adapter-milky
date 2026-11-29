/**
 * Inbound decoding: Milky events and segments become the IM element
 * vocabulary, never a flattened string, and keep the platform context a
 * quote or a media read needs.
 *
 * The event carries no id, so the dedupe key is the composite
 * `<scene>:<peer>:<seq>` from `ids.js`; the bare sequence travels in
 * `aliases` for replies.
 *
 * @module dsh-im-adapter-milky/decode
 */

import { h, normalize } from '@deepseek-ai/cordis-plugin-im-core'
import { chatId, messageId, numericId } from './ids.js'

/** Scenes Milky may report. */
const SCENES = new Set(['friend', 'group', 'temp'])

/** @param {unknown} value - candidate. @returns {value is Record<string, any>} a plain object. */
function isObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** @param {unknown} value - candidate. @returns {string|undefined} a non-empty string. */
function nonEmpty(value) {
  return typeof value === 'string' && value.trim() ? value : undefined
}

/** @param {unknown} value - candidate. @returns {number|undefined} a finite number, including a numeric string. */
function numberOr(value) {
  const number = typeof value === 'number'
    ? value
    : typeof value === 'string' && value.trim() ? Number(value) : Number.NaN
  return Number.isFinite(number) ? number : undefined
}

/** @param {unknown} value - candidate. @returns {object[]} an array of objects. */
function objectsOf(value) {
  return Array.isArray(value) ? value.filter(isObject) : []
}

/**
 * Display name of one sender.
 *
 * The model-visible `from` must tell one person from another even when two
 * members share a nickname, so the QQ number is always part of it:
 *
 * - with a remark / group card: `alias[QQ] (nickname)`;
 * - without one: `nickname[QQ]`;
 * - with neither (for example a temp session): `[QQ]`.
 *
 * @param {unknown} alias - friend remark or group member card.
 * @param {unknown} nickname - QQ nickname.
 * @param {string|number} id - QQ number.
 * @returns {string} the formatted display name.
 */
export function formatSenderName(alias, nickname, id) {
  const qq = String(id)
  const label = nonEmpty(alias)?.trim()
  const name = nonEmpty(nickname)?.trim()
  if (label) return name ? `${label}[${qq}] (${name})` : `${label}[${qq}]`
  if (name) return `${name}[${qq}]`
  return `[${qq}]`
}

/**
 * Internal URL of one inbound resource, remembering the event's temporary URL
 * as a fast path for the first fetch.
 *
 * @param {object} bot - adapter.
 * @param {object} segment - image/record/video segment.
 * @returns {string} a `satori:` URL or the platform's temporary URL.
 */
function resourceSrc(bot, segment) {
  const resourceId = nonEmpty(segment.resource_id)
  const tempUrl = nonEmpty(segment.temp_url)
  if (resourceId) {
    bot.rememberResourceUrl?.(resourceId, tempUrl)
    return bot.getInternalUrl(`/resource/${encodeURIComponent(resourceId)}`)
  }
  return tempUrl ?? ''
}

/**
 * Internal URL of one inbound file.
 *
 * @param {object} bot - adapter.
 * @param {object} segment - file segment.
 * @param {'friend'|'group'|'temp'} scene - its scene.
 * @param {string} peer - group or user number.
 * @returns {string|undefined} a `satori:` URL.
 */
function fileSrc(bot, segment, scene, peer) {
  const fileId = nonEmpty(segment.file_id)
  if (!fileId) return undefined
  const query = { scene, peer }
  if (nonEmpty(segment.file_hash)) query.hash = segment.file_hash
  return bot.getInternalUrl(`/file/${encodeURIComponent(fileId)}`, query)
}

/**
 * Text of one segment, for a quoted preview or a forwarded entry.
 *
 * @param {object} segment - incoming segment.
 * @returns {string} readable text.
 */
function segmentText(segment) {
  switch (segment.type) {
    case 'text': return String(segment.data?.text ?? '')
    case 'mention': return `@${segment.data?.name ?? segment.data?.user_id ?? ''}`
    case 'mention_all': return '@全体成员'
    case 'image': return '[图片]'
    case 'record': return '[语音]'
    case 'video': return '[视频]'
    case 'file': return `[文件${segment.data?.file_name ? ` ${segment.data.file_name}` : ''}]`
    case 'face':
    case 'market_face': return '[表情]'
    case 'forward': return '[合并转发]'
    case 'light_app': return `[小程序${segment.data?.app_name ? ` ${segment.data.app_name}` : ''}]`
    case 'xml': return '[XML 卡片]'
    case 'markdown': return String(segment.data?.content ?? '')
    default: return ''
  }
}

/**
 * The quoted message of a `reply` segment.
 *
 * @param {object} segment - reply segment.
 * @param {{scene: string, peer: string}} context - current conversation.
 * @returns {object|undefined} `InboundMessage.quote`.
 */
function quoteOf(segment, context) {
  const seq = numberOr(segment.data?.message_seq)
  if (seq === undefined) return undefined
  /** @type {object} */
  const quote = { id: messageId(context.scene, context.peer, seq) }
  const senderId = numberOr(segment.data?.sender_id)
  if (senderId !== undefined) {
    quote.sender = {
      id: String(senderId),
      name: formatSenderName(undefined, segment.data?.sender_name, senderId),
    }
  }
  const segments = objectsOf(segment.data?.segments)
  if (segments.length > 0) {
    const nodes = segments
      .filter(item => item.type !== 'reply' && item.type !== 'forward')
      .map(item => inlineNode(item, context, { quote: false }))
      .filter(Boolean)
    if (nodes.length > 0) {
      const content = normalize(nodes)
      if (content.children.length > 0) quote.content = content
    }
  }
  return quote
}

/**
 * One non-reply segment as an element.
 *
 * @param {object} segment - incoming segment.
 * @param {{scene: string, peer: string}} context - current conversation.
 * @param {{quote?: boolean}} [options] - whether a reply may be consumed.
 * @returns {object|undefined} an element.
 */
function inlineNode(segment, context, options = {}) {
  const data = isObject(segment.data) ? segment.data : {}
  switch (segment.type) {
    case 'text':
      return h.text(String(data.text ?? ''))
    case 'mention': {
      const id = numberOr(data.user_id)
      if (id === undefined) return h.text(`@${data.name ?? ''}`)
      const attrs = { type: 'user', id: String(id) }
      if (nonEmpty(data.name)) attrs.name = data.name
      return h('at', attrs)
    }
    case 'mention_all':
      return h('at', { type: 'all' })
    case 'image': {
      const src = resourceSrc(context.bot, data)
      if (!src) return h.text('[图片]')
      const attrs = { src }
      if (nonEmpty(data.summary)) attrs.alt = data.summary
      const width = numberOr(data.width)
      const height = numberOr(data.height)
      if (width !== undefined) attrs.width = width
      if (height !== undefined) attrs.height = height
      return h('img', attrs)
    }
    case 'record': {
      const src = resourceSrc(context.bot, data)
      if (!src) return h.text('[语音]')
      const attrs = { src }
      const duration = numberOr(data.duration)
      if (duration !== undefined) attrs.duration = duration
      return h('audio', attrs)
    }
    case 'video': {
      const src = resourceSrc(context.bot, data)
      if (!src) return h.text('[视频]')
      const attrs = { src }
      const width = numberOr(data.width)
      const height = numberOr(data.height)
      const duration = numberOr(data.duration)
      if (width !== undefined) attrs.width = width
      if (height !== undefined) attrs.height = height
      if (duration !== undefined) attrs.duration = duration
      return h('video', attrs)
    }
    case 'file': {
      const src = fileSrc(context.bot, data, context.scene, context.peer)
      if (!src) return h.text(`[文件${data.file_name ? ` ${data.file_name}` : ''}]`)
      const attrs = { src }
      if (nonEmpty(data.file_name)) attrs.name = data.file_name
      const size = numberOr(data.file_size)
      if (size !== undefined) attrs.size = size
      return h('file', attrs)
    }
    case 'forward': {
      const id = nonEmpty(data.forward_id)
      return id ? h('forward', { id }) : h.text('[合并转发]')
    }
    case 'face':
      return h('raw', { platform: 'milky', type: 'face', data }, h.text('[表情]'))
    case 'market_face': {
      const url = nonEmpty(data.url)
      if (url) return h('img', { src: url, ...(nonEmpty(data.summary) === undefined ? {} : { alt: data.summary }) })
      return h('raw', { platform: 'milky', type: 'market_face', data }, h.text('[表情]'))
    }
    case 'light_app':
      return h(
        'raw',
        { platform: 'milky', type: 'light_app', data },
        h.text(`[小程序${nonEmpty(data.app_name) ? ` ${data.app_name}` : ''}]`),
      )
    case 'xml':
      return h('raw', { platform: 'milky', type: 'xml', data }, h.text('[XML 卡片]'))
    case 'markdown':
      return h.text(String(data.content ?? ''))
    case 'reply':
      return undefined
    default:
      return h(
        'raw',
        { platform: 'milky', type: `segment:${String(segment.type)}`, data },
        h.text(`[不支持的消息段: ${String(segment.type)}]`),
      )
  }
}

/**
 * Decode one message body.
 *
 * @param {object} bot - adapter (identity + internal URL builder).
 * @param {object} data - `IncomingMessage` fields.
 * @param {number} [now] - clock for the timestamp fallback.
 * @returns {object} `InboundMessage`.
 */
export function decodeMessage(bot, data, now = Date.now()) {
  if (!isObject(data)) throw new TypeError('Milky message must be an object')
  const scene = data.message_scene
  if (!SCENES.has(scene)) throw new TypeError(`Milky message scene must be one of friend, group, temp, got ${String(scene)}`)
  const senderId = numericId(data.sender_id, 'sender_id')
  const peerId = numericId(data.peer_id, 'peer_id')
  const seq = numericId(data.message_seq, 'message_seq')
  // A temp session has no send API of its own and its peer_id is not defined
  // separately by the spec; the conversation key is the sender, replies use
  // the private-message route.
  const peer = scene === 'temp' ? senderId : peerId
  const chat = {
    id: chatId(scene, peer),
    type: scene === 'group' ? 'group' : 'direct',
  }
  const name = scene === 'group'
    ? nonEmpty(data.group?.group_name)
    : nonEmpty(data.friend?.remark) ?? nonEmpty(data.friend?.nickname)
  if (name) chat.name = name

  const member = isObject(data.group_member) ? data.group_member : undefined
  const friend = isObject(data.friend) ? data.friend : undefined
  const senderAlias = scene === 'group' ? member?.card : friend?.remark
  const senderNickname = scene === 'group' ? member?.nickname : friend?.nickname
  /** @type {object} */
  const sender = {
    id: senderId,
    name: formatSenderName(senderAlias, senderNickname, senderId),
    isBot: senderId === bot.selfId,
  }
  const role = member?.role
  if (role === 'owner' || role === 'admin' || role === 'member') sender.role = role

  const context = { bot, scene, peer, chatId: chat.id }
  const nodes = []
  const mentions = { self: false, all: false, users: [] }
  let quote
  for (const segment of objectsOf(data.segments)) {
    if (segment.type === 'mention') {
      const id = numberOr(segment.data?.user_id)
      if (id === undefined) continue
      const userId = String(id)
      if (userId === bot.selfId) mentions.self = true
      else {
        const user = { id: userId }
        if (nonEmpty(segment.data?.name)) user.name = segment.data.name
        mentions.users.push(user)
      }
    } else if (segment.type === 'mention_all') {
      mentions.all = true
    } else if (segment.type === 'reply') {
      quote ??= quoteOf(segment, context)
      continue
    }
    const node = inlineNode(segment, context)
    if (node) nodes.push(node)
  }
  if (chat.type === 'direct') mentions.self = true
  if (nodes.length === 0) {
    nodes.push(h('raw', { platform: 'milky', type: 'empty' }, h.text('[空消息]')))
  }
  let content = normalize(nodes)
  if (content.children.length === 0) {
    content = normalize(h('raw', { platform: 'milky', type: 'empty' }, h.text('[空消息]')))
  }

  const seconds = numberOr(data.time)
  const time = seconds !== undefined && seconds > 0 ? seconds * 1000 : now
  /** @type {object} */
  const message = {
    id: messageId(scene, peer, seq),
    aliases: [String(seq)],
    chat,
    sender,
    content,
    mentions,
    time,
    referrer: {
      scene,
      peerId,
      senderId,
      messageSeq: seq,
      chatId: chat.id,
      receivedAt: now,
    },
  }
  if (quote) message.quote = quote
  return message
}

/**
 * Decode one event into the sessions it publishes.
 *
 * @param {object} bot - adapter.
 * @param {object} event - Milky event.
 * @param {number} [now] - clock.
 * @returns {object[]} zero or one `Session`.
 */
export function decodeEvent(bot, event, now = Date.now()) {
  if (!isObject(event) || event.event_type !== 'message_receive') return []
  if (event.self_id !== undefined && String(event.self_id) !== bot.selfId) {
    bot.ctx.logger?.warn?.('milky: event self_id %s differs from the logged-in %s', event.self_id, bot.selfId)
  }
  let message
  try {
    message = decodeMessage(bot, event.data, now)
  } catch (error) {
    bot.ctx.logger?.warn?.('milky: undecodable message_receive: %s', error instanceof Error ? error.message : String(error))
    return []
  }
  return [bot.session({ type: 'message', id: message.id, timestamp: message.time, message })]
}

/**
 * Expand forwarded entries into a `<forward>` element.
 *
 * Milky returns a flat list without parent links; each entry becomes one
 * indented line, and the host replaces the placeholder that the event carried.
 *
 * @param {object} bot - adapter.
 * @param {string} forwardId - container id.
 * @param {object[]} entries - `IncomingForwardedMessage[]`.
 * @returns {object} the `<forward>` element.
 */
export function decodeForwardEntries(bot, forwardId, entries) {
  const children = []
  for (const entry of entries) {
    if (!isObject(entry)) continue
    if (children.length > 0) children.push(h('br'))
    const name = nonEmpty(entry.sender_name) ?? '未知发送者'
    const text = objectsOf(entry.segments).map(segmentText).join('')
    children.push(h.text(`${name}: ${text}`))
  }
  return h('forward', { id: forwardId }, ...children)
}

/**
 * Narrow an adapter-private referrer.
 *
 * @param {unknown} value - `Target.referrer`.
 * @returns {object|undefined} the referrer when it is one of ours.
 */
export function readMilkyReferrer(value) {
  if (!isObject(value)) return undefined
  const scene = value.scene
  if (scene !== 'friend' && scene !== 'group' && scene !== 'temp') return undefined
  const chat = nonEmpty(value.chatId)
  const seq = typeof value.messageSeq === 'number' ? value.messageSeq : Number(value.messageSeq)
  if (!chat || !Number.isFinite(seq)) return undefined
  return value
}
