/**
 * Configuration of the Milky protocol adapter.
 *
 * The adapter never reads the environment itself: a profile row carries
 * `!!js process.env.DSH_MILKY_*` expressions into these fields.
 *
 * @module dsh-im-adapter-milky/config
 */

import z from '@deepseek-ai/schemastery'

/** Default protocol endpoint: a Milky implementation listening on this host. */
export const DEFAULT_BASE_URL = 'http://127.0.0.1:3000'

/** Reconnect policy passed to `@saltify/milky-tea`'s event source. */
export const ReconnectConfig = z.object({
  interval: z.natural().role('ms').default(5_000)
    .description('断线后重新连接事件的间隔。'),
  attempts: z.union([z.natural(), z.const('always')]).default('always')
    .description('最多重连次数；always 表示一直重连。'),
}).description('Milky 事件源重连设置')

/** Adapter configuration. */
export const Config = z.object({
  baseUrl: z.string().role('url').default(DEFAULT_BASE_URL)
    .description('Milky 协议端根地址（不含 /api）。'),
  accessToken: z.string().role('secret')
    .description('可选的 access_token；以 Authorization: Bearer 发送。'),
  userId: z.natural().default(0)
    .description('机器人 QQ 号；0 表示连接后从 get_login_info 自动获取。'),
  transport: z.union(['ws', 'none']).default('ws')
    .description('入站传输方式；none 为仅出站的 REST 客户端。'),
  reconnect: ReconnectConfig,
  requestTimeoutMs: z.natural().role('ms').default(60_000)
    .description('单次 Milky API 请求的超时时间。'),
  maxTextChars: z.natural().default(4_000)
    .description('单条消息的文本上限；超出时拆成多条发送。'),
  maxMediaBytes: z.natural().default(10 * 1024 * 1024)
    .description('本地读取并内联到 base64:// 的单个媒体大小上限。'),
  allowAtAll: z.boolean().default(false)
    .description('是否允许把 <at type="all"> 渲染为 @全体成员。'),
  recallWindowMs: z.natural().role('ms').default(2 * 60 * 1000)
    .description('允许撤回已发送消息的时间窗；Milky 未规定，取 QQ 客户端的 2 分钟经验值。'),
}).description('Milky 协议适配器设置')

/**
 * Normalize a configured base URL: no trailing slash, http(s) only.
 *
 * @param value - configured root.
 * @returns the root without trailing slashes.
 */
export function normalizeBaseUrl(value) {
  const url = new URL(value)
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new TypeError(`Milky baseUrl must be http(s), got ${JSON.stringify(value)}`)
  }
  return url.href.replace(/\/+$/, '')
}
