/**
 * The one transport bridge the DSH profile needs.
 *
 * `MilkyClient` is instantiated by `bot.js` directly from
 * `@saltify/milky-tea`; there is no second client here. The SDK accepts a
 * `fetch(Request)` override, and this module supplies it so the SDK uses the
 * profile's `ctx.http` service instead of the process-global `fetch`.
 *
 * That has two effects:
 *
 * - the profile's HTTP proxy, timeout and test interception apply to Milky API
 *   calls;
 * - a non-2xx status or a `{status:"failed"}` envelope reaches
 *   {@link classify} with `status`/`retcode` intact, instead of becoming the
 *   SDK's plain `Error`.
 *
 * @module dsh-im-adapter-milky/fetch
 */

import { MilkyApiError } from './errors.js'

/** @param {Response} response - failure answer. @returns {number|undefined} `Retry-After` in ms. */
function retryAfterOf(response) {
  const value = Number(response.headers.get('retry-after'))
  return Number.isFinite(value) && value > 0 ? value * 1000 : undefined
}

/**
 * Decode a body once, without throwing.
 *
 * @param {string} text - answer body.
 * @returns {unknown} JSON or the raw text.
 */
function parseBody(text) {
  if (!text) return undefined
  try {
    return JSON.parse(text)
  } catch {
    return text
  }
}

/** @param {unknown} body - decoded envelope. @returns {string|undefined} its platform message. */
function platformMessageOf(body) {
  return body && typeof body === 'object' && typeof body.message === 'string' ? body.message : undefined
}

/** @param {unknown} body - decoded envelope. @returns {number|undefined} its retcode. */
function retcodeOf(body) {
  return body && typeof body === 'object' && typeof body.retcode === 'number' ? body.retcode : undefined
}

/**
 * One SDK request translated into a DSH `ctx.http` call.
 *
 * The SDK always posts a JSON object. The status and the protocol envelope are
 * inspected here so a failure reaches the core as a classified
 * {@link MilkyApiError} rather than as the SDK's plain `Error`:
 *
 * - `401`/`404`/`415`/`429`/5xx: HTTP-level failure with its status kept;
 * - `200` with `status: "failed"` or a non-zero `retcode`: protocol refusal
 *   with the platform's own message and retcode;
 * - malformed answers are left to the SDK, which reports them as parse errors.
 *
 * @param {import('@deepseek-ai/cordis-plugin-im-core').Context} ctx - context carrying `http`.
 * @returns {(request: Request) => Promise<Response>} the injected fetch.
 */
export function createDshFetch(ctx) {
  return async function dshFetch(request) {
    const bodyText = await request.text()
    let data
    try {
      data = bodyText ? JSON.parse(bodyText) : {}
    } catch {
      data = bodyText
    }
    const headers = {}
    request.headers.forEach((value, key) => {
      headers[key] = value
    })
    const response = await ctx.http(request.url, {
      method: request.method,
      data,
      headers,
      signal: request.signal,
      responseType: (raw) => raw,
      validateStatus: () => true,
    })

    const method = new URL(request.url).pathname.replace(/^\/api\//, '')
    if (response.status !== 200) {
      let body
      try {
        body = parseBody(await response.clone().text())
      } catch {
        body = undefined
      }
      throw new MilkyApiError(
        `Milky ${method} answered HTTP ${response.status}${platformMessageOf(body) ? `: ${platformMessageOf(body)}` : ''}`,
        {
          status: response.status,
          retcode: retcodeOf(body),
          platformMessage: platformMessageOf(body),
          body,
          retryAfterMs: retryAfterOf(response),
          published: 'no',
        },
      )
    }

    let body
    try {
      body = parseBody(await response.clone().text())
    } catch (error) {
      // A body we cannot read at all is a transport-level uncertainty; leave it
      // to the SDK's parse failure, which classify() maps to unknown.
      return response
    }
    const retcode = retcodeOf(body)
    if (body && typeof body === 'object' && (body.status === 'failed' || (retcode !== undefined && retcode !== 0))) {
      throw new MilkyApiError(
        `Milky ${method} failed${retcode === undefined ? '' : ` with code ${retcode}`}`
          + `${platformMessageOf(body) ? `: ${platformMessageOf(body)}` : ''}`,
        { status: 200, retcode, platformMessage: platformMessageOf(body), body, published: 'no' },
      )
    }
    return response
  }
}
