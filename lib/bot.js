/**
 * The Milky adapter shell: identity, SDK client, mode table, location of the
 * network stages, and the optional read hooks.
 *
 * Everything protocol-specific lives in the modules this class delegates to.
 * The Milky client itself is `@saltify/milky-tea`; this class only supplies
 * the DSH `http` bridge, the event-source lifecycle and the element mapping.
 *
 * @module dsh-im-adapter-milky/bot
 */

import { Adapter } from '@deepseek-ai/cordis-plugin-im-core'
import { createMilkyClient } from '@saltify/milky-tea'
import { Config, normalizeBaseUrl } from './config.js'
import { classify as classifyError } from './errors.js'
import { createDshFetch } from './fetch.js'
import { numericId } from './ids.js'
import { createTextMode } from './modes/index.js'
import { getMessage as readMessage, members as readMembers } from './read.js'
import { registerResourceRoutes } from './resources.js'
import { deletePart as recallPart, sendPayload as publishPayload } from './send.js'
import { MilkyTransport } from './transport.js'
import { resourceScope, uploadResource } from './upload.js'

/** Cache bound for `resource_id -> temporary URL`. */
const RESOURCE_URL_CACHE = 256

/**
 * Milky protocol adapter (`platform: 'milky'`, bot id `milky:<uin>`).
 */
export class MilkyBot extends Adapter {
  /** Loader-validated row configuration. */
  static Config = Config

  /** The core bot needs the `satori` service and every network call uses `http`. */
  static inject = ['satori', 'http']

  /** One mode: rich plain-text segments. */
  modeOrder = ['text']

  /**
   * @param {import('@deepseek-ai/cordis-plugin-im-core').Context} ctx - plugin context.
   * @param {object} config - validated configuration.
   */
  constructor(ctx, config) {
    const configured = config.userId > 0 ? `milky:${config.userId}` : 'milky:pending'
    super(ctx, config, { id: configured, platform: 'milky' })
    // A pinned QQ number is the identity before get_login_info confirms it; an
    // unpinned one is learned in initialize() before any event is decoded.
    if (config.userId > 0) this.selfId = String(config.userId)
    /** The SDK's own `MilkyClient`; all protocol calls go through it. */
    this.client = createMilkyClient({
      baseURL: normalizeBaseUrl(config.baseUrl),
      ...config.accessToken === undefined ? {} : { token: config.accessToken },
      timeout: config.requestTimeoutMs > 0 ? config.requestTimeoutMs : false,
      // The adapter decodes the protocol itself; strict mode would drop a
      // message merely because a newer implementation added a field, and it
      // would pull in the optional zod peer.
      strict: false,
      fetch: createDshFetch(ctx),
    })
    this.transport = new MilkyTransport(ctx, this)
    this.resourceUrls = new Map()
    this._identityReady = false
    this._initializing = undefined
    this._implLogged = false
    this._modes = { text: createTextMode({
      maxTextChars: config.maxTextChars,
      recallWindowMs: config.recallWindowMs,
      allowAtAll: config.allowAtAll,
    }) }
    registerResourceRoutes(this)
  }

  /** @returns {object} the mode table. */
  get modes() {
    return this._modes
  }

  /**
   * Resolve the bot identity once.
   *
   * The event transport calls this before opening the stream, so `selfId` and
   * every `satori:` URL are valid before the first event.
   *
   * @returns {Promise<void>} resolves once `selfId`, `id` and `user` are set.
   */
  async initialize() {
    if (this._identityReady) return
    this._initializing ??= this.resolveIdentity().finally(() => {
      this._initializing = undefined
    })
    return await this._initializing
  }

  /** @returns {Promise<void>} the one identity round trip. */
  async resolveIdentity() {
    const login = await this.client.system.getLoginInfo()
    const uin = numericId(login?.uin, 'uin')
    if (this.config.userId > 0 && String(this.config.userId) !== uin) {
      const error = new Error(`Milky is logged in as ${uin}, but the profile pins userId ${this.config.userId}`)
      // A pinned identity that disagrees with the endpoint cannot heal by
      // retrying; the operator has to fix the config or the account.
      error.fatal = true
      throw error
    }
    this.selfId = uin
    this.id = `milky:${uin}`
    this.user = {
      id: uin,
      ...(typeof login?.nickname === 'string' && login.nickname ? { name: login.nickname } : {}),
    }
    this._identityReady = true
    // The optional implementation banner must not hold the event stream open.
    void this.logImplementation()
  }

  /** Read and log the optional `get_impl_info` metadata without blocking identity. */
  async logImplementation() {
    try {
      const impl = await this.client.system.getImplInfo()
      if (!this._implLogged) {
        this._implLogged = true
        this.ctx.logger?.info?.('milky: connected to %s %s (Milky %s)',
          impl?.impl_name ?? 'unknown implementation',
          impl?.impl_version ?? '?',
          impl?.milky_version ?? '?')
        const major = Number.parseInt(String(impl?.milky_version ?? '1'), 10)
        if (Number.isFinite(major) && major !== 1) {
          this.ctx.logger?.warn?.('milky: implementation reports protocol %s; this adapter targets Milky 1.x',
            impl.milky_version)
        }
      }
    } catch (error) {
      this.ctx.logger?.debug?.('milky: get_impl_info failed: %s', error instanceof Error ? error.message : String(error))
    }
  }

  /** Start identity resolution and the event source. */
  async connect() {
    await this.transport.connect()
  }

  /** Close the SDK event source. */
  async disconnect() {
    await this.transport.disconnect()
  }

  /**
   * Resolve one resource for publication.
   *
   * @param {object} ref - resource placeholder.
   * @param {string} scope - cache scope.
   * @param {object} ctx - prepare context.
   * @returns {Promise<object>} the resolved key.
   */
  async upload(ref, scope, ctx) {
    return await uploadResource(this, ref, scope, ctx)
  }

  /**
   * Resource cache scope.
   *
   * @param {object} target - send target.
   * @param {string} kind - resource kind.
   * @returns {string} the scope.
   */
  resourceScope(target, kind) {
    return resourceScope(target, kind)
  }

  /**
   * Publish one serialized payload.
   *
   * @param {unknown} payload - mode payload.
   * @param {object} target - chat target.
   * @param {object} ctx - send context.
   * @returns {Promise<object>} the sent part.
   */
  async sendPayload(payload, target, ctx) {
    return await publishPayload(this, payload, target, ctx)
  }

  /**
   * Recall one published part.
   *
   * @param {object} part - sent part.
   * @param {object} handle - message handle.
   * @returns {Promise<void>} resolves after the recall.
   */
  async deletePart(part, handle) {
    return await recallPart(this, part, handle)
  }

  /**
   * Read one message.
   *
   * @param {object} chat - chat the caller is allowed to read.
   * @param {string} id - stored message id.
   * @returns {Promise<object>} the decoded message.
   */
  async getMessage(chat, id) {
    return await readMessage(this, chat, id)
  }

  /**
   * One page of members.
   *
   * @param {object} chat - chat to list.
   * @param {string} [cursor] - offset cursor.
   * @param {number} [limit] - page size.
   * @returns {Promise<{data: object[], next?: string}>} the page.
   */
  async members(chat, cursor, limit) {
    return await readMembers(this, chat, cursor, limit)
  }

  /**
   * Remember the temporary URL of one resource.
   *
   * @param {string} resourceId - platform resource id.
   * @param {string} [url] - temporary URL.
   * @returns {void}
   */
  rememberResourceUrl(resourceId, url) {
    if (!resourceId || typeof url !== 'string' || !url) return
    this.resourceUrls.delete(resourceId)
    this.resourceUrls.set(resourceId, url)
    while (this.resourceUrls.size > RESOURCE_URL_CACHE) {
      const oldest = this.resourceUrls.keys().next()
      if (oldest.done) break
      this.resourceUrls.delete(oldest.value)
    }
  }

  /**
   * Cached temporary URL of one resource.
   *
   * @param {string} resourceId - platform resource id.
   * @returns {string|undefined} the URL.
   */
  resourceUrl(resourceId) {
    const url = this.resourceUrls.get(resourceId)
    if (url === undefined) return undefined
    this.resourceUrls.delete(resourceId)
    this.resourceUrls.set(resourceId, url)
    return url
  }

  /**
   * Classify one platform failure.
   *
   * @param {unknown} error - failure.
   * @returns {import('@deepseek-ai/cordis-plugin-im-core').PlatformError} the classified failure.
   */
  classify(error) {
    return classifyError(error)
  }
}
