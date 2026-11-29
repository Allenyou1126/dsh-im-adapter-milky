/**
 * Resource resolution for outgoing messages.
 *
 * Milky accepts `file://`, `http(s)://` and `base64://` URIs. The adapter:
 *
 * - passes a public http(s) URL through (the protocol implementation fetches
 *   it, which keeps large media out of this process);
 * - turns inline bytes, host files and `satori:` resources into `base64://`
 *   with a byte bound, because a `file://` path names the protocol host, not
 *   necessarily this process.
 *
 * @module dsh-im-adapter-milky/upload
 */

import { ResourceTooLargeError } from '@deepseek-ai/cordis-plugin-im-core'

/** How long an inline base64 key stays in the core resource cache. */
const INLINE_TTL_MS = 5 * 60 * 1000

/** @param {string} src - resource source. @returns {boolean} whether it is a public URL. */
function isHttp(src) {
  return /^https?:\/\//i.test(src)
}

/**
 * Normalize a `base64:` source to Milky's `base64://` form.
 *
 * @param {string} src - resource source.
 * @returns {string|undefined} the URI, or undefined when the source is not base64.
 */
function inlineBase64(src) {
  const match = /^base64:(?:\/\/)?([\s\S]*)$/.exec(src)
  if (!match) return undefined
  return `base64://${match[1].replace(/\s+/g, '')}`
}

/**
 * Resolve one resource.
 *
 * @param {object} bot - adapter.
 * @param {import('@deepseek-ai/cordis-plugin-im-core').ResourceRef} ref - resource placeholder.
 * @param {string} _scope - cache scope (unused: URIs are global).
 * @param {import('@deepseek-ai/cordis-plugin-im-core').PrepareContext} ctx - prepare context.
 * @returns {Promise<import('@deepseek-ai/cordis-plugin-im-core').ResolvedResource>} the key.
 */
export async function uploadResource(bot, ref, _scope, ctx) {
  const src = String(ref.src ?? '')
  if (isHttp(src)) return { key: src }

  const base64 = inlineBase64(src)
  if (base64 !== undefined) {
    if (bot.config.maxMediaBytes > 0) {
      const decoded = Buffer.from(base64.slice('base64://'.length), 'base64').byteLength
      if (decoded > bot.config.maxMediaBytes) {
        throw new ResourceTooLargeError(bot.config.maxMediaBytes, decoded,
          `Milky media "${src.slice(0, 80)}" is ${decoded} bytes, over the ${bot.config.maxMediaBytes}-byte limit`)
      }
    }
    return { key: base64, expiresAt: Date.now() + INLINE_TTL_MS }
  }

  const fetched = await ctx.fetch(src, ctx.signal)
  if (bot.config.maxMediaBytes > 0 && fetched.data.byteLength > bot.config.maxMediaBytes) {
    throw new ResourceTooLargeError(bot.config.maxMediaBytes, fetched.data.byteLength,
      `Milky media "${src.slice(0, 80)}" is ${fetched.data.byteLength} bytes, over the ${bot.config.maxMediaBytes}-byte limit`)
  }
  return {
    key: `base64://${Buffer.from(fetched.data).toString('base64')}`,
    expiresAt: Date.now() + INLINE_TTL_MS,
  }
}

/**
 * Resource scope. Milky URIs are not scoped to a chat, so one cache entry per
 * adapter is enough; the cache key still includes the bot id.
 *
 * @returns {string} the scope.
 */
export function resourceScope() {
  return 'global'
}
