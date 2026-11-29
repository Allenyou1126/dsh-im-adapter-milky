# dsh-im-adapter-milky

Connect a [Milky protocol](https://milky.ntqqrev.org/) endpoint (QQ) to the DeepSeek Harness IM bundle. The adapter is a DSH Host bundle: it registers one `Bot` with `@deepseek-ai/cordis-plugin-im-core`, and the IM host owns admission, storage, hosted sessions, the `im/message` waterfall and the `im_*` tools.

The Milky client is [`@saltify/milky-tea`](https://github.com/SaltifyDev/milky-tea): the adapter calls `createMilkyClient()` directly to get the SDK's `MilkyClient`, uses `client.system/message/file/...` for APIs and `client.event('websocket', …)` for events; the SDK owns reconnection and protocol types. This package only supplies the DSH-side glue: bridging the SDK's `fetch(Request)` to `ctx.http`, ordering events before `satori/receive`, element mapping, media/file handling and id conventions.

## Features

- Groups and direct chats; temp sessions are handled best-effort as direct chats keyed by their sender.
- Inbound: text, mentions, `@all`, replies, images, voice, video, files, merged-forward placeholders, faces, market faces, mini apps, XML cards, markdown segments; unknown segments degrade to a readable `<raw>` element.
- Outbound: text, user mentions, `@all` (off by default), images, voice, video, files and quoted replies.
- Reads: `im_read` uses `get_message`; merged forwards are expanded on read; `im_members` pages the group roster.
- Media: inbound elements use `satori:` internal routes that resolve a fresh platform URL; outbound public URLs pass through to the protocol endpoint and local/inline bytes become `base64://`.
- WebSocket events reconnect through the SDK; `transport: none` runs a send-only REST client.

## Requirements

1. The profile mounts `@deepseek-ai/dsh-im-bundle` (which provides `im-http`, `im-core`, `im` and `im-session-commands`).
2. A running Milky implementation (Lagrange.Milky, Yogurt, …) and:
   - its root URL, such as `http://127.0.0.1:3000`;
   - an optional `access_token`;
   - the bot QQ number, or `0` to discover it from `get_login_info`.
3. This bundle does not install the IM host and does not configure `sources` or `defaultDispatch`.
4. DSH must run on a Node with a global `WebSocket` (DSH's Node 24 requirement satisfies this). The `im-milky` row is enabled by default; without an endpoint it logs reconnect warnings at `reconnect.interval`. Set `disabled: true` or `transport: none` when unused.

## Install

Use Plugin Manager's **Plugins → Add plugin** and choose this directory, or point `plugin_manager`'s `install_bundle` at it. The bundle patch inserts one `im-milky` row.

When wiring the directory manually with `link:`/a local path and the package manager did not install its dependencies, run `npm install` here first so `@saltify/milky-tea` resolves. The package targets DSH `0.2.3-alpha.3` (`engines.dsh: ^0.2.3-alpha.3`) and IM core `5.0.1-alpha.2`.

To configure it from a profile patch:

```yaml
- id: im-milky
  config:
    baseUrl: http://127.0.0.1:3000
    accessToken: !!js process.env.DSH_MILKY_ACCESS_TOKEN
    userId: 10001
```

A matching override replaces the whole `config` object, never deep-merges it. Defaults:

```yaml
baseUrl: http://127.0.0.1:3000
userId: 0
transport: ws
reconnect:
  interval: 5000
  attempts: always
requestTimeoutMs: 60000
maxTextChars: 4000
maxMediaBytes: 10485760
allowAtAll: false
recallWindowMs: 120000
```

### Environment

| Variable | Field | Meaning |
|---|---|---|
| `DSH_MILKY_BASE_URL` | `baseUrl` | endpoint root, without `/api` |
| `DSH_MILKY_ACCESS_TOKEN` | `accessToken` | optional; API uses `Authorization: Bearer`, the SDK puts it in the event URL query |
| `DSH_MILKY_USER_ID` | `userId` | bot QQ; `0` discovers it from `get_login_info` |

## Configuration

| Field | Default | Meaning |
|---|---|---|
| `baseUrl` | `http://127.0.0.1:3000` | protocol endpoint root (http(s)) |
| `accessToken` | none | optional token |
| `userId` | `0` | bot QQ; `0` = discover after login |
| `transport` | `ws` | `ws` opens the event stream; `none` is send-only |
| `reconnect.interval` | `5000` | SDK event-source reconnect interval (ms) |
| `reconnect.attempts` | `always` | numeric cap or `always` |
| `requestTimeoutMs` | `60000` | per-request timeout, also caps the event handshake timeout |
| `maxTextChars` | `4000` | text per message; longer answers are split |
| `maxMediaBytes` | `10485760` | local/inline media limit |
| `allowAtAll` | `false` | whether `<at type="all">` becomes a real `mention_all` |
| `recallWindowMs` | `120000` | recall window (Milky does not define one) |

## Wire it into the IM host

### IDs

| Object | Format | Example |
|---|---|---|
| `bot.id` | `milky:<uin>` | `milky:10001` |
| group chat | `group:<group_id>` | `group:123456` |
| direct/temp chat | `user:<QQ>` | `user:40004` |
| message id | `<scene>:<peer>:<seq>` | `group:123456:42` |
| message alias | bare `<seq>` | `42` |
| `sources[].users` | sender QQ | `20002` |

Milky's `message_seq` is unique only inside one conversation, while the host keys messages as `bot|messageId`. The adapter therefore embeds `scene:peer` in the message id and exposes the bare seq as an alias for quotes.

The sender display name (the `from` the model sees on `<im-message>`) always carries the QQ number:

- with a friend remark or group card: `remark＜QQ＞ (nickname)`
- without one: `nickname＜QQ＞`
- with neither (for example a temp session): `＜QQ＞`

The brackets are full-width `＜`/`＞`, so DSH's XML attribute escaping leaves them intact instead of turning them into `&lt;`/`&gt;`; the model sees the literal format above. A quoted message's `quote-from` uses `name＜QQ＞`, or `＜QQ＞` when the event carried no name.

### sources and defaultDispatch

```yaml
- id: im
  config:
    sources:
      - id: milky-groups
        bot: 'milky:10001'
        chats: ['group:123456']
        users: []
        writable: true
        store: all
      - id: milky-direct
        bot: 'milky:10001'
        chats: ['user:40004']
        writable: true
    defaultDispatch:
      agentPreset: standard
      provider: deepseek-account
      model: deepseek-flash
      cwd: /absolute/workspace
```

- `bot` must be `milky:<uin>`; with `userId: 0` the uin appears in the log after login. `*` also works.
- Omitting `chats` admits every chat of that bot; tighten `users` in that case.
- Group messages all reach the endpoint; only an explicit mention is `addressed` (`@all` alone is not).
- Without `defaultDispatch`, an `im/message` router plugin is required; otherwise messages are stored as `ignored`.

## Capabilities and limits

### Inbound

- Groups and direct chats are complete. Temp sessions have no `send_temp_message` API; the adapter replies with `send_private_message` to the sender, best-effort.
- A merged forward event carries only its container. `im_read`/`im_read_file` expands one level through `get_forwarded_messages` (Milky returns a flat list).
- Quotes come from the `reply` segment's `message_seq`, sender and content.
- Voice is not transcribed and video is not sampled; both are delivered as files. QQ itself needs SILK voice and MP4 video for native playback.
- Unknown segments become `<raw platform="milky" type="segment:…">` with a readable label.

### Outbound

- One `text` mode: Milky has no outgoing markdown/XML segment, so rich text degrades to text.
- `<img>`/`<audio>`/`<video>` become `image`/`record`/`video`; `<file>` uses `upload_group_file`/`upload_private_file`.
- File messages have no `message_seq`, so they cannot be quoted or recalled; whether a group file appears in the chat timeline depends on the implementation.
- Quotes are inserted as the first segment of the first message: `{ "type": "reply", "message_seq": … }`.
- No `editPayload`/`streamDriver`: no in-place edits or streaming output.
- No reactions or `getMessageList`; the corresponding DSH tools report unavailable.

### Media

- Inbound media uses `satori:milky/<uin>/resource/<resource_id>` (files use `/file/<file_id>?scene=…&peer=…`). On fetch, the adapter calls `get_resource_temp_url` or the file-download API and redirects to the fresh URL; `temp_url` is only a bounded in-memory fast path.
- Outbound `http(s)` sources are handed to the endpoint; `file:`, `satori:`, `data:` and `base64:` are read and inlined as `base64://`, bounded by `maxMediaBytes`.
- The endpoint must be able to reach a public URL you pass; otherwise use a local file/attachment so the adapter inlines it.

### Transport and retry

- The WebSocket is created by `milky-tea`; the token travels as `?access_token=` (SDK behaviour). API requests use the `Authorization` header.
- The SDK reconnects according to `reconnect`; the adapter opens the stream only after identity resolution.
- SSE and WebHook are not wired; `transport: none` gives a send-only deployment.
- Milky defines no event id, replay or platform dedupe. Dedupe keys are `scene:peer:seq`; messages missed while disconnected cannot be replayed.
- The adapter does not implement `idempotentSend`: a network failure stays `published: 'unknown'` rather than risking a duplicate resend.

## Security

- Keep the endpoint on a private network or behind a firewall; use a strong `access_token`.
- The SDK puts the token in the event URL, which may reach proxy logs; use TLS/private networking on untrusted links.
- The IM host still enforces `sources`, `writable` and quotes; the adapter does not relax them.

## Development

```bash
npm install --cache ./.npm-cache
npm test
npm run check
IM_GOLDENS=update npm test   # only when a payload change is intended
```

The suite is offline: real Cordis Context + Satori/Http/Markdown plugins, a scripted `http/fetch`, and a fake `globalThis.WebSocket` event source. It covers config, ids, error classification, decoding, mode conformance/golden, send/recall, upload, transport reconnect, reads, internal resource routes and identity.

### Manual smoke test (needs a real endpoint)

1. Install the IM bundle and this bundle; configure `sources`/`defaultDispatch`.
2. `dsh --profile <profile> --dump-config` shows `im-milky` and `im`.
3. Restart; the log shows `milky: connected to …` and `event stream connected`.
4. Mention the bot in a group → the model receives `<im-chat>`/`<im-message>`; a reply arrives.
5. Send an image/file → the model can read it; `im_send_file` publishes an image/file.
6. Quote a message → the platform shows the quote; `im_read #seq` reads it back.
7. Stop the endpoint → the adapter reconnects; after recovery it continues (no backfill).

## Known limitations

- Temp sessions and file timeline placement depend on the implementation; not every endpoint supports `get_forwarded_messages`, `get_resource_temp_url` or private-file APIs.
- Outgoing file/voice/video formats are decided by the endpoint and QQ; unsupported formats may become file cards or fail.
- Rich text, buttons, tables and forms degrade to text; `RenderReport` records the degradations.
- `maxTextChars` is conservative; Milky defines no hard limit. Long answers are split, and each part may consume the endpoint/QQ rate budget.

## License

MIT. Milky and `@saltify/milky-tea` are maintained by their own authors; this package does not include their source.
