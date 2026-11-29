/**
 * The sole outgoing mode: Milky's plain text message with rich segments.
 *
 * A draft is either one `send_*_message` body (`{ kind: 'message' }`) or one
 * `upload_*_file` body (`{ kind: 'file' }`), because Milky has no outgoing
 * `file` segment. Text is split at `maxTextChars` code points; mentions and
 * media stay in their original order.
 *
 * @module dsh-im-adapter-milky/modes/text
 */

import { defineMode, ElementRegistry } from '@deepseek-ai/cordis-plugin-im-core'
import { quoteSeq } from '../ids.js'

/** @param {string} text - text. @returns {object} a text segment. */
function text(text) {
  return { type: 'text', data: { text } }
}

/** @param {object} segment - last segment. @returns {boolean} whether it is text. */
function isText(segment) {
  return segment?.type === 'text'
}

/** @param {unknown[]} segments - draft segments. @returns {number} text code points. */
function textLength(segments) {
  let total = 0
  for (const segment of segments) {
    if (isText(segment)) total += Array.from(String(segment.data.text)).length
  }
  return total
}

/** @param {unknown[]} segments - draft segments. @returns {boolean} whether anything visible is left. */
function hasContent(segments) {
  return segments.some(segment => !isText(segment) || String(segment.data.text).trim() !== '')
}

/**
 * Trim paragraph breaks from one edge of a segment run.
 *
 * `<p>` renders a trailing paragraph break; a chat message should not start
 * or end with blank lines, and a media element should not be pushed down by
 * the break of the text run before it.
 *
 * @param {object[]} segments - mutable segment run.
 * @param {'leading'|'trailing'} edge - which side to trim.
 * @returns {void}
 */
function trimEdge(segments, edge) {
  const index = edge === 'leading' ? 0 : segments.length - 1
  const segment = segments[index]
  if (!isText(segment)) return
  segment.data.text = edge === 'leading'
    ? segment.data.text.replace(/^\n+/, '')
    : segment.data.text.replace(/\n+$/, '')
  if (segment.data.text === '') segments.splice(index, 1)
}

/**
 * Split text at a code-point count without breaking a surrogate pair.
 *
 * @param {string} value - text.
 * @param {number} room - maximum code points in the head.
 * @returns {[string, string]} head and remainder.
 */
function splitText(value, room) {
  const points = Array.from(value)
  if (points.length <= room) return [value, '']
  return [points.slice(0, room).join(''), points.slice(room).join('')]
}

/** @param {unknown} value - candidate. @returns {string|undefined} a non-empty string. */
function nonEmpty(value) {
  return typeof value === 'string' && value.trim() ? value : undefined
}

/**
 * File name of a resource source.
 *
 * @param {object} attrs - element attributes.
 * @returns {string} a display name.
 */
function fileNameOf(attrs) {
  if (nonEmpty(attrs.name)) return attrs.name
  try {
    const path = new URL(attrs.src).pathname
    const name = decodeURIComponent(path.split('/').pop() ?? '')
    if (name) return name
  } catch {
    // Not a URL: fall through to the plain string.
  }
  const name = String(attrs.src).split('/').pop()
  return nonEmpty(name) ?? 'file'
}

/**
 * Build the `text` mode.
 *
 * @param {object} settings - mode settings.
 * @param {number} settings.maxTextChars - text per message.
 * @param {number} settings.recallWindowMs - deletion window.
 * @param {boolean} settings.allowAtAll - whether `@all` becomes `mention_all`.
 * @returns {object} the mode.
 */
export function createTextMode(settings) {
  const maxChars = Math.max(1, settings.maxTextChars)

  const elements = new ElementRegistry()
    .register('text', element => text(String(element.attrs.content ?? '')))
    .register('p', (element, ctx) => [...ctx.render(element.children), text('\n\n')])
    .register('br', () => text('\n'))
    .register('at', (element) => {
      if (element.attrs.type === 'all') {
        return settings.allowAtAll ? { type: 'mention_all', data: {} } : text('@全体成员')
      }
      if (element.attrs.type === 'user') {
        const id = Number(element.attrs.id)
        if (Number.isSafeInteger(id) && id > 0) return { type: 'mention', data: { user_id: id } }
      }
      return text(`@${nonEmpty(element.attrs.name) ?? String(element.attrs.id ?? '')}`)
    }, { variants: ['user', 'all'] })
    .register('img', (element, ctx) => {
      const attrs = element.attrs
      const meta = {}
      if (nonEmpty(attrs.alt)) meta.name = attrs.alt
      if (typeof attrs.width === 'number') meta.width = attrs.width
      if (typeof attrs.height === 'number') meta.height = attrs.height
      const data = { uri: ctx.resource('image', attrs.src, meta), sub_type: 'normal' }
      if (nonEmpty(attrs.alt)) data.summary = attrs.alt
      return { type: 'image', data }
    }, { variants: ['inline'] })
    .register('audio', (element, ctx) => {
      const attrs = element.attrs
      const meta = {}
      if (nonEmpty(attrs.name)) meta.name = attrs.name
      if (typeof attrs.duration === 'number') meta.duration = attrs.duration
      return { type: 'record', data: { uri: ctx.resource('audio', attrs.src, meta) } }
    })
    .register('video', (element, ctx) => {
      const attrs = element.attrs
      const meta = {}
      if (nonEmpty(attrs.name)) meta.name = attrs.name
      if (typeof attrs.duration === 'number') meta.duration = attrs.duration
      return { type: 'video', data: { uri: ctx.resource('video', attrs.src, meta) } }
    })
    .register('file', (element, ctx) => {
      const attrs = element.attrs
      const name = fileNameOf(attrs)
      const ref = ctx.resource('file', attrs.src, { name })
      return { type: 'file', data: { ref, name } }
    })
    .register('a', (element, ctx) => {
      const label = ctx.text(element.children).trim()
      const href = nonEmpty(element.attrs.href)
      if (!label) return text(href ?? '')
      return text(href && href !== label ? `${label} (${href})` : label)
    })

  return defineMode()({
    id: 'text',
    elements,
    limits: {
      'limit.text.chars': maxChars,
      'limit.delete.window': settings.recallWindowMs,
    },
    assemble(nodes) {
      const drafts = []
      let segments = []
      const flush = () => {
        trimEdge(segments, 'leading')
        trimEdge(segments, 'trailing')
        if (segments.length > 0 && hasContent(segments)) drafts.push({ kind: 'message', segments })
        segments = []
      }
      for (const node of nodes) {
        if (node?.type === 'file') {
          flush()
          drafts.push({ kind: 'file', ref: node.data.ref, name: node.data.name })
          continue
        }
        if (node?.type !== 'text') {
          trimEdge(segments, 'trailing')
          segments.push(node)
          continue
        }
        let value = String(node.data.text)
        while (value.length > 0) {
          const room = maxChars - textLength(segments)
          if (room <= 0) {
            flush()
            continue
          }
          const [head, rest] = splitText(value, room)
          const last = segments[segments.length - 1]
          if (isText(last)) last.data.text += head
          else segments.push(text(head))
          value = rest
          if (value.length > 0) flush()
        }
      }
      flush()
      if (drafts.length === 0) drafts.push({ kind: 'message', segments: [text('')] })
      return drafts
    },
    serialize(prepared, ctx) {
      const draft = prepared.draft
      if (draft.kind === 'file') {
        const resolved = prepared.resolved.get(draft.ref)
        return { kind: 'file', uri: resolved?.key ?? '', name: draft.name }
      }
      const segments = draft.segments.map((segment) => {
        const data = segment.data ?? {}
        if (segment.type === 'image' || segment.type === 'record' || segment.type === 'video') {
          const resolved = prepared.resolved.get(data.uri)
          const copy = { ...data }
          if (resolved) copy.uri = resolved.key
          return { type: segment.type, data: copy }
        }
        return { type: segment.type, data: { ...data } }
      }).filter(segment => segment.type !== 'file')
      if (ctx.index === 0 && ctx.quote !== undefined) {
        const seq = quoteSeq(ctx.quote)
        if (seq !== undefined) segments.unshift({ type: 'reply', data: { message_seq: Number(seq) } })
      }
      return { kind: 'message', segments }
    },
  })
}
