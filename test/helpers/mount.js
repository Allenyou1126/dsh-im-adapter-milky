/**
 * Offline mount of the adapter: a real Cordis context with the real Satori,
 * HTTP and Markdown plugins, a scripted `http/fetch`, and either the REST-only
 * transport or a fake `WebSocket`.
 */

import { Context, Satori } from '@deepseek-ai/cordis-plugin-im-core'
import Http from '@deepseek-ai/cordis-plugin-http'
import * as Markdown from '@deepseek-ai/cordis-plugin-im-markdown'
import MilkyBot, { Config } from '../../index.js'

/** Bot QQ used by the harness when the test does not pin another one. */
export const SELF_ID = 10001

/**
 * JSON answer.
 *
 * @param {unknown} data - body.
 * @param {number} [status] - HTTP status.
 * @returns {Response} the response.
 */
export function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

/**
 * Successful Milky envelope.
 *
 * @param {object} [data] - route data.
 * @returns {Response} the response.
 */
export function ok(data = {}) {
  return json({ status: 'ok', retcode: 0, data })
}

/**
 * Failed Milky envelope (HTTP 200).
 *
 * @param {number} retcode - retcode.
 * @param {string} message - platform message.
 * @returns {Response} the response.
 */
export function failed(retcode = -400, message = 'failed') {
  return json({ status: 'failed', retcode, message })
}

/**
 * Default route of the harness.
 *
 * @param {object} call - recorded call.
 * @param {number} seq - sequence to answer next.
 * @returns {Response} the response.
 */
function defaultRoute(call, seq) {
  switch (call.endpoint) {
    case 'get_login_info':
      return ok({ uin: SELF_ID, nickname: 'test bot' })
    case 'get_impl_info':
      return ok({ impl_name: 'test', impl_version: '1.0.0', milky_version: '1.3' })
    case 'send_group_message':
    case 'send_private_message':
      return ok({ message_seq: seq, time: 1_700_000_000 })
    case 'upload_group_file':
    case 'upload_private_file':
      return ok({ file_id: 'file-1' })
    default:
      return ok({})
  }
}

/**
 * Mount the adapter.
 *
 * @param {object} [options] - mount options.
 * @param {object} [options.config] - configuration overrides.
 * @param {(call: object) => Response|Promise<Response>} [options.handler] - scripted route.
 * @param {boolean} [options.initialize] - await identity before returning.
 * @returns {Promise<{ctx: Context, bot: MilkyBot, calls: object[], setHandler: Function, dispose: Function}>} mount.
 */
export async function mountBot(options = {}) {
  const ctx = new Context()
  await ctx.plugin(Http)
  await ctx.plugin(Satori)
  await ctx.plugin(Markdown)

  /** @type {object[]} */
  const calls = []
  let handler = options.handler
  let seq = 100
  ctx.on('http/fetch', async (url, init) => {
    const endpoint = url.pathname.replace(/^\/api\//, '')
    let body = init?.data
    if (body === undefined && typeof init?.body === 'string' && init.body) {
      try {
        body = JSON.parse(init.body)
      } catch {
        body = init.body
      }
    }
    const call = {
      url: String(url),
      pathname: url.pathname,
      endpoint,
      method: init?.method ?? 'GET',
      headers: init?.headers ?? {},
      body,
    }
    calls.push(call)
    if (handler) {
      const custom = await handler(call)
      if (custom !== undefined) return custom
    }
    const answer = defaultRoute(call, seq)
    if (call.endpoint.startsWith('send_')) seq += 1
    return answer
  })

  const config = Config({
    baseUrl: 'http://milky.test',
    userId: SELF_ID,
    transport: 'none',
    requestTimeoutMs: 2_000,
    ...options.config,
  })
  await ctx.plugin(MilkyBot, config)
  const bot = ctx.bots[0]
  if (options.initialize !== false) await bot.initialize()
  return {
    ctx,
    bot,
    calls,
    setHandler(next) {
      handler = next
    },
    dispose: () => ctx.fiber.dispose(),
  }
}

/**
 * Replace the global WebSocket with a scripted transport and restore it later.
 *
 * @returns {{sockets: object[], restore: Function, latest: Function}} fake transport controls.
 */
export function installFakeWebSocket() {
  const sockets = []
  const previous = globalThis.WebSocket

  class FakeWebSocket extends EventTarget {
    static CONNECTING = 0
    static OPEN = 1
    static CLOSING = 2
    static CLOSED = 3

    CONNECTING = 0
    OPEN = 1
    CLOSING = 2
    CLOSED = 3

    /**
     * @param {string|URL} url - socket URL.
     */
    constructor(url) {
      super()
      this.url = String(url)
      this.readyState = 0
      this.sent = []
      this.closed = false
      sockets.push(this)
      queueMicrotask(() => {
        if (this.closed || this.readyState !== 0) return
        this.readyState = 1
        this.dispatchEvent(new Event('open'))
      })
    }

    /** @param {unknown} data - frame. */
    send(data) {
      this.sent.push(data)
    }

    /** @param {number} [code] - close code. @param {string} [reason] - close reason. */
    close(code, reason) {
      if (this.closed) return
      this.closed = true
      this.readyState = 3
      this.closeCode = code
      this.closeReason = reason
      queueMicrotask(() => this.dispatchEvent(new Event('close')))
    }

    /** @param {object} event - Milky event. */
    emit(event) {
      this.dispatchEvent(new MessageEvent('message', { data: JSON.stringify(event) }))
    }

    /** @param {string} text - malformed frame. */
    emitRaw(text) {
      this.dispatchEvent(new MessageEvent('message', { data: text }))
    }
  }

  globalThis.WebSocket = FakeWebSocket
  return {
    sockets,
    restore() {
      globalThis.WebSocket = previous
    },
    latest() {
      return sockets[sockets.length - 1]
    },
  }
}

/**
 * Wait until a predicate accepts, with a short timeout.
 *
 * @param {() => boolean} predicate - condition.
 * @param {number} [timeout] - maximum wait in ms.
 * @returns {Promise<void>} resolves once true.
 */
export async function waitFor(predicate, timeout = 2_000) {
  const started = Date.now()
  while (!predicate()) {
    if (Date.now() - started > timeout) throw new Error('waitFor timed out')
    await new Promise(resolve => setTimeout(resolve, 5))
  }
}
