/**
 * `satori:` internal routes for inbound media and files.
 *
 * The host's media fetcher accepts `satori:` URLs only from the bot that
 * received the message; the route resolves the fresh platform URL with the
 * adapter's own credentials and redirects to it. This keeps expiring
 * `temp_url`s out of stored content while still letting `im_read_image` and
 * `im_read_file` work later.
 *
 * @module dsh-im-adapter-milky/resources
 */

/** @param {unknown} value - candidate. @returns {boolean} whether it is an http(s) URL. */
function isHttpUrl(value) {
  if (typeof value !== 'string') return false
  try {
    const url = new URL(value)
    return url.protocol === 'http:' || url.protocol === 'https:'
  } catch {
    return false
  }
}

/** @param {Response} _response - unused. @param {unknown} error - failure. @returns {Response} a 502. */
function failure(error) {
  const message = error instanceof Error ? error.message : String(error)
  return new Response(`Milky resource unavailable: ${message}`, {
    status: 502,
    headers: { 'content-type': 'text/plain; charset=utf-8' },
  })
}

/** @param {string} value - route parameter. @returns {string} the decoded id. */
function decodeParam(value) {
  try {
    return decodeURIComponent(value)
  } catch {
    return value
  }
}

/**
 * Register the resource routes on one bot.
 *
 * @param {object} bot - adapter with `client`, `defineInternalRoute`, `getInternalUrl`.
 * @returns {void}
 */
export function registerResourceRoutes(bot) {
  bot.defineInternalRoute('/resource/:id', async (request) => {
    const resourceId = decodeParam(request.params.id)
    try {
      let url
      try {
        const answer = await bot.client.message.getResourceTempUrl({ resource_id: resourceId })
        url = answer?.url
        if (isHttpUrl(url)) bot.rememberResourceUrl(resourceId, url)
      } catch (error) {
        // Some implementations do not provide get_resource_temp_url; the
        // temp_url carried by the original event is the fallback.
        url = bot.resourceUrl(resourceId)
        if (!isHttpUrl(url)) throw error
      }
      if (!isHttpUrl(url)) url = bot.resourceUrl(resourceId)
      if (!isHttpUrl(url)) return new Response('Milky resource has no URL', { status: 502 })
      return Response.redirect(url, 302)
    } catch (error) {
      return failure(error)
    }
  })

  bot.defineInternalRoute('/file/:id', async (request) => {
    const fileId = decodeParam(request.params.id)
    const scene = request.query.get('scene')
    const peer = request.query.get('peer')
    const hash = request.query.get('hash') ?? ''
    try {
      let answer
      if (scene === 'group') {
        answer = await bot.client.file.getGroupFileDownloadUrl({
          group_id: Number(peer),
          file_id: fileId,
        })
      } else {
        answer = await bot.client.file.getPrivateFileDownloadUrl({
          user_id: Number(peer),
          file_id: fileId,
          file_hash: hash,
        })
      }
      const url = answer?.download_url
      if (!isHttpUrl(url)) return new Response('Milky file has no download URL', { status: 502 })
      return Response.redirect(url, 302)
    } catch (error) {
      return failure(error)
    }
  })
}
