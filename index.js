/**
 * Milky protocol adapter for the DeepSeek Harness IM bundle.
 *
 * The package's default export is the Cordis plugin (a `Bot` service); the
 * Loader reads `MilkyBot.Config` from the class and validates a profile row
 * before mounting it.
 */

export { MilkyBot as default, MilkyBot } from './lib/bot.js'
export { Config, DEFAULT_BASE_URL, normalizeBaseUrl } from './lib/config.js'
export { createDshFetch } from './lib/fetch.js'
export { MilkyApiError, classify } from './lib/errors.js'
export {
  chatId, messageId, parseChatTarget, parseMessageId, quoteSeq,
} from './lib/ids.js'
export {
  decodeEvent, decodeMessage, formatSenderName, readMilkyReferrer,
} from './lib/decode.js'
export { createTextMode } from './lib/modes/index.js'
export { MilkyTransport } from './lib/transport.js'
