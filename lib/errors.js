/**
 * Milky failures and their mapping onto the IM core taxonomy.
 *
 * Every HTTP call either succeeds with `{ status: 'ok', retcode: 0, data }`
 * or fails as a {@link MilkyApiError}. `classify()` turns that, a transport
 * failure or an abort into the `PlatformError` the core retries by.
 *
 * @module dsh-im-adapter-milky/errors
 */

import {
  PlatformError, ResourceTimeoutError, ResourceTooLargeError,
} from '@deepseek-ai/cordis-plugin-im-core'

/**
 * One failed Milky request.
 *
 * `status` is the HTTP status (undefined for a transport failure); `retcode`
 * is the protocol envelope's code (undefined when no envelope arrived).
 */
export class MilkyApiError extends Error {
  /**
   * @param {string} message - actionable description.
   * @param {object} [init] - failure details.
   * @param {number} [init.status] - HTTP status.
   * @param {number} [init.retcode] - envelope retcode.
   * @param {string} [init.platformMessage] - envelope `message`.
   * @param {unknown} [init.body] - decoded envelope (or raw text).
   * @param {number} [init.retryAfterMs] - `Retry-After` in milliseconds.
   * @param {'no'|'unknown'} [init.published] - publication verdict override.
   * @param {boolean} [init.malformed] - the answer was not a Milky envelope.
   * @param {unknown} [init.cause] - underlying error.
   */
  constructor(message, init = {}) {
    super(message, init.cause === undefined ? undefined : { cause: init.cause })
    this.name = 'MilkyApiError'
    this.status = init.status
    this.retcode = init.retcode
    this.platformMessage = init.platformMessage
    this.body = init.body
    this.retryAfterMs = init.retryAfterMs
    this.published = init.published
    this.malformed = init.malformed ?? false
  }
}

/** @param {unknown} error - anything a caller caught. @returns {string} a readable message. */
function messageOf(error) {
  return error instanceof Error ? error.message : String(error)
}

/** @param {unknown} error - anything a caller caught. @returns {boolean} whether it is an abort. */
function isAbort(error) {
  return error instanceof Error && (error.name === 'AbortError' || error.name === 'TimeoutError')
}

/**
 * Map one adapter failure onto the core error taxonomy.
 *
 * `published` stays `'no'` only when the platform explicitly refused the
 * request; transport failures and 5xx answers remain `'unknown'`, so the core
 * never auto-resends a message whose fate is unclear. Milky has no platform
 * dedupe, which is why the adapter does not implement `idempotentSend`.
 *
 * @param {unknown} error - failure to classify.
 * @returns {PlatformError} the classified failure.
 */
export function classify(error) {
  if (PlatformError.is(error)) return error
  if (error instanceof ResourceTooLargeError) {
    return new PlatformError('limit', error.message, { published: 'no', cause: error })
  }
  if (error instanceof ResourceTimeoutError) {
    return new PlatformError('retryable', error.message, { published: 'unknown', cause: error })
  }
  if (error instanceof MilkyApiError) {
    const code = error.retcode
    const init = {
      cause: error,
      ...error.retryAfterMs === undefined ? {} : { retryAfterMs: error.retryAfterMs },
      ...error.published === undefined ? {} : { published: error.published },
    }
    if (error.status === 401) {
      return new PlatformError('permission', `${error.message} (invalid access_token)`, { ...init, published: 'no' })
    }
    if (error.status === 429) {
      return new PlatformError('rate-limit', error.message, { ...init, published: 'no' })
    }
    if (error.status === 404 || error.status === 415) {
      return new PlatformError('invalid', error.message, { ...init, published: 'no' })
    }
    if (error.status !== undefined && error.status >= 500) {
      return new PlatformError('retryable', error.message, { ...init, published: 'unknown' })
    }
    if (error.status !== undefined && error.status >= 400) {
      return new PlatformError('invalid', error.message, { ...init, published: 'no' })
    }
    if (error.malformed) {
      return new PlatformError('retryable', error.message, { ...init, published: 'unknown' })
    }
    if (code === -400) return new PlatformError('invalid', error.message, { ...init, published: 'no' })
    if (code === -403) return new PlatformError('permission', `${error.message} (protocol end is not logged in)`, { ...init, published: 'no' })
    if (code === -404) return new PlatformError('not-found', error.message, { ...init, published: 'no' })
    if (code !== undefined) return new PlatformError('fatal', error.message, { ...init, published: 'no' })
    return new PlatformError('fatal', error.message, { ...init, published: error.published ?? 'unknown' })
  }
  if (isAbort(error)) {
    return new PlatformError('fatal', `Milky request aborted: ${messageOf(error)}`, {
      cause: error,
      published: 'unknown',
    })
  }
  return new PlatformError('retryable', `Milky transport failed: ${messageOf(error)}`, {
    cause: error,
    published: 'unknown',
  })
}
