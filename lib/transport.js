/**
 * Inbound transport built on `@saltify/milky-tea`'s event source.
 *
 * The SDK owns the WebSocket, the event JSON, and the reconnect policy; this
 * class only:
 *
 * 1. waits for the API identity (`get_login_info`) before opening the stream,
 *    because decoding needs `selfId` and every `satori:` resource URL needs it;
 * 2. serializes `push` events through one promise chain, awaiting
 *    `bot.receive()` before the next event, so durable intake runs in order;
 * 3. retries a failed `receive` a few times, because Milky has no replay or
 *    acknowledgement and a dropped frame cannot be recovered from the socket.
 *
 * @module dsh-im-adapter-milky/transport
 */

import { Status } from '@deepseek-ai/cordis-plugin-im-core'
import { decodeEvent } from './decode.js'

/** Handshake timeout of the SDK event source, independent of the API timeout. */
const EVENT_TIMEOUT_MS = 15_000

/** Attempts for one inbound frame whose durable intake failed. */
const RECEIVE_ATTEMPTS = 3

/**
 * Sleep, rejecting as soon as the signal aborts.
 *
 * @param {number} ms - delay.
 * @param {AbortSignal} signal - cancellation.
 * @returns {Promise<void>} resolves after the delay.
 */
function sleep(ms, signal) {
  if (signal.aborted) return Promise.reject(signal.reason)
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    const onAbort = () => {
      clearTimeout(timer)
      reject(signal.reason)
    }
    signal.addEventListener('abort', onAbort, { once: true })
  })
}

/**
 * Lifecycle of the SDK event source for one bot.
 */
export class MilkyTransport {
  /**
   * @param {import('@deepseek-ai/cordis-plugin-im-core').Context} ctx - adapter context.
   * @param {object} bot - the Milky bot (identity + `receive`).
   */
  constructor(ctx, bot) {
    this.ctx = ctx
    this.bot = bot
    /** @type {AbortController|undefined} */
    this.controller = undefined
    /** @type {import('@saltify/milky-tea').MilkyEventSource|undefined} */
    this.source = undefined
    this.queue = Promise.resolve()
    this.opened = false
    this.bootstrapPromise = undefined
  }

  /** @returns {boolean} whether the transport is not closed. */
  get active() {
    return this.controller !== undefined && !this.controller.signal.aborted
  }

  /**
   * Start identity resolution and, once it succeeds, the event source.
   *
   * The call returns immediately: the identity request follows the endpoint's
   * availability with the configured interval instead of blocking the Loader,
   * and the SDK reconnects the socket on its own after the first open.
   *
   * @returns {Promise<void>} resolves after the bootstrap was started.
   */
  async connect() {
    await this.disconnect()
    const controller = new AbortController()
    this.controller = controller
    this.opened = false
    this.bootstrapPromise = this.bootstrap(controller.signal).catch((error) => {
      this.bot.offline(error)
      this.ctx.logger?.error?.('milky: transport bootstrap failed: %s',
        error instanceof Error ? error.message : String(error))
    })
  }

  /**
   * Resolve the bot identity, then start the stream (or mark a REST-only bot
   * online).
   *
   * @param {AbortSignal} signal - lifecycle cancellation.
   * @returns {Promise<void>} resolves when the source was started or aborted.
   */
  async bootstrap(signal) {
    const { logger } = this.ctx
    for (;;) {
      if (signal.aborted) return
      try {
        await this.bot.initialize()
        break
      } catch (error) {
        this.bot.offline(error)
        if (error?.fatal) {
          logger?.error?.('milky: %s', error instanceof Error ? error.message : String(error))
          return
        }
        logger?.warn?.('milky: identity request failed; retrying in %sms: %s',
          this.bot.config.reconnect.interval, error instanceof Error ? error.message : String(error))
      }
      try {
        await sleep(this.bot.config.reconnect.interval, signal)
      } catch {
        return
      }
    }
    if (signal.aborted) return
    if (this.bot.config.transport === 'none') {
      this.bot.online()
      logger?.info?.('milky: REST-only client is ready as %s', this.bot.id)
      return
    }
    try {
      this.start(signal)
    } catch (error) {
      this.bot.offline(error)
      logger?.error?.('milky: event source could not be created: %s',
        error instanceof Error ? error.message : String(error))
    }
  }

  /**
   * Create the SDK event source and wire its lifecycle events.
   *
   * @param {AbortSignal} signal - lifecycle cancellation.
   * @returns {void}
   */
  start(signal) {
    const config = this.bot.config
    const source = this.bot.client.event('websocket', {
      timeout: Math.min(config.requestTimeoutMs, EVENT_TIMEOUT_MS),
      reconnect: {
        interval: config.reconnect.interval,
        attempts: config.reconnect.attempts,
      },
    })
    this.source = source
    const { logger } = this.ctx

    source.on('open', () => {
      if (signal.aborted) return
      this.opened = true
      this.bot.online()
      logger?.info?.('milky: event stream connected to %s', config.baseUrl)
    })
    source.on('error', (error) => {
      if (signal.aborted) return
      logger?.warn?.('milky: event stream error: %s', error instanceof Error ? error.message : String(error))
      // The SDK keeps reconnecting. `CONNECTING` means the socket is gone;
      // `OPEN` means the stream is still up (for example a malformed frame
      // was reported as an error), so the login itself stays online.
      if (source.readyState !== source.OPEN) this.bot.offline(error)
    })
    source.on('push', (event) => {
      if (signal.aborted) return
      this.queue = this.queue
        .then(() => this.handle(event, signal))
        .catch((error) => {
          logger?.warn?.('milky: inbound event failed: %s', error instanceof Error ? error.message : String(error))
        })
    })
    source.on('bot_offline', (event) => {
      if (signal.aborted) return
      const reason = event?.data?.reason ?? 'the protocol implementation reports the account offline'
      logger?.warn?.('milky: account offline: %s', reason)
      this.bot.offline(new Error(`Milky account offline: ${reason}`))
    })
  }

  /**
   * Decode one event and hand its sessions to durable intake.
   *
   * @param {object} event - SDK event.
   * @param {AbortSignal} signal - lifecycle cancellation.
   * @returns {Promise<void>} resolves after every session was received.
   */
  async handle(event, signal) {
    if (signal.aborted) return
    if (event?.event_type !== 'message_receive') return
    // A message after `bot_offline` proves the account is usable again; the
    // socket never closed, so no new `open` event will do it.
    if (this.bot.status !== Status.ONLINE) this.bot.online()
    const sessions = decodeEvent(this.bot, event)
    for (const session of sessions) await this.receive(session, signal)
  }

  /**
   * Await one durable intake, retrying a storage failure.
   *
   * @param {import('@deepseek-ai/cordis-plugin-im-core').Session} session - event envelope.
   * @param {AbortSignal} signal - lifecycle cancellation.
   * @returns {Promise<void>} resolves once the session was accepted or lost.
   */
  async receive(session, signal) {
    let last
    for (let attempt = 1; attempt <= RECEIVE_ATTEMPTS; attempt++) {
      if (signal.aborted) return
      try {
        await this.bot.receive(session)
        return
      } catch (error) {
        last = error
        if (attempt < RECEIVE_ATTEMPTS) {
          try {
            await sleep(1_000 * 2 ** (attempt - 1), signal)
          } catch {
            return
          }
        }
      }
    }
    this.ctx.logger?.error?.('milky: inbound message %s could not be stored and is lost: %s',
      session?.event?.id, last instanceof Error ? last.message : String(last))
  }

  /** Close the SDK source and wait for the in-flight event chain. */
  async disconnect() {
    this.controller?.abort(new Error('adapter stopped'))
    this.controller = undefined
    const source = this.source
    this.source = undefined
    source?.close()
    if (this.bootstrapPromise) {
      await this.bootstrapPromise.catch(() => {})
      this.bootstrapPromise = undefined
    }
    await this.queue.catch(() => {})
  }

  /** @returns {Status} current bot status implied by the transport (diagnostics only). */
  get status() {
    if (this.opened) return Status.ONLINE
    return Status.CONNECT
  }
}
