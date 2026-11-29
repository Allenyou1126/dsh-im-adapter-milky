# dsh-im-adapter-milky

把 [Milky 协议](https://milky.ntqqrev.org/)（QQ 的非官方 Bot 协议）接入 DeepSeek Harness 的 IM Bundle。适配器是一个 DSH Host bundle，向 `@deepseek-ai/cordis-plugin-im-core` 注册一个 `Bot`，由 IM 宿主负责准入、入库、会话托管、`im/message` 派发与 `im_*` 工具。

Milky 客户端使用 [`@saltify/milky-tea`](https://github.com/SaltifyDev/milky-tea)：适配器直接 `createMilkyClient()` 得到 SDK 的 `MilkyClient`，API 调用走 `client.system/message/file/...`，事件走 `client.event('websocket', …)`，重连和协议类型都由 SDK 提供。本包只做 DSH 侧适配：把 SDK 的 `fetch(Request)` 接到 `ctx.http`、在 `satori/receive` 前顺序投递事件、元素映射、媒体/文件与 ID 约定。

## 功能

- 群聊、好友单聊；临时会话按发送者映射为单聊尽力处理。
- 入站：文本、@、@全体、引用、图片、语音、视频、文件、合并转发占位、表情、市场表情、小程序、XML 卡片、Markdown 段；未知段转成可读的 `<raw>` 降级。
- 出站：文本、@ 用户、@全体（默认关闭）、图片、语音、视频、文件、引用回复。
- 读取：`im_read` 走 `get_message`；合并转发在读取时展开；`im_members` 分页列出群成员。
- 媒体：入站用 `satori:` 内部路由按需换取新的临时 URL；出站公网 URL 透传给协议端，本地/内联字节转 `base64://`。
- WebSocket 事件由 SDK 自动重连；`transport: none` 可只做出站 REST 客户端。

## 前置条件

1. 目标 profile 已挂载 `@deepseek-ai/dsh-im-bundle`（提供 `im-http`、`im-core`、`im` 与 `im-session-commands`）。
2. 已有一个运行中的 Milky 协议端（Lagrange.Milky、Yogurt 等），并知道：
   - 根地址，如 `http://127.0.0.1:3000`；
   - 可选的 `access_token`；
   - 机器人 QQ 号（可以留空让适配器登录后自动发现）。
3. 本 bundle 不安装 IM 宿主、不配置 `sources`/`defaultDispatch`，也不创建会话。
4. DSH 运行在带全局 `WebSocket` 的 Node（当前 DSH 要求的 Node 24 满足）。`im-milky` 行默认启用；没有协议端时会按 `reconnect.interval` 重连并打印 warn，不需要时设 `disabled: true`，或把 `transport` 改为 `none`。

## 安装

在 Plugin Manager 的 **Plugins → Add plugin** 选择本目录，或让 `plugin_manager` 的 `install_bundle` 指向本目录。安装后 profile 的 bundle patch 会插入一行 `im-milky`。

如果以 `link:`/本地目录方式手工接入且没有让包管理器安装依赖，请先在本目录执行 `npm install`，确保 `@saltify/milky-tea` 能被解析。本包面向 DSH `0.2.3-alpha.3`（`engines.dsh: ^0.2.3-alpha.3`）与 IM core `5.0.1-alpha.2`。

也可以手动把本目录加入 profile 依赖，并在 `cordis.patch.yml` 覆盖该行：

```yaml
- id: im-milky
  config:
    baseUrl: http://127.0.0.1:3000
    accessToken: !!js process.env.DSH_MILKY_ACCESS_TOKEN
    userId: 10001
```

`config` 的覆盖会**整体替换** bundle 默认配置，不会深合并；需要保留的字段要一起写。默认值为：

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

### 环境变量

| 变量 | 对应字段 | 说明 |
|---|---|---|
| `DSH_MILKY_BASE_URL` | `baseUrl` | 协议端根地址，不含 `/api` |
| `DSH_MILKY_ACCESS_TOKEN` | `accessToken` | 可选；API 发 `Authorization: Bearer`，事件连接由 SDK 放入 query |
| `DSH_MILKY_USER_ID` | `userId` | 机器人 QQ；`0`/不设置表示连接后从 `get_login_info` 自动获取 |

## 配置字段

| 字段 | 默认 | 含义 |
|---|---|---|
| `baseUrl` | `http://127.0.0.1:3000` | 协议端根地址；必须是 http(s) |
| `accessToken` | 无 | 可选的鉴权令牌 |
| `userId` | `0` | 机器人 QQ；`0` 表示自动发现 |
| `transport` | `ws` | `ws` 建事件连接；`none` 只发出站请求 |
| `reconnect.interval` | `5000` | SDK 事件源重连间隔（ms） |
| `reconnect.attempts` | `always` | 重连次数；数字或 `always` |
| `requestTimeoutMs` | `60000` | 单次 API 请求超时；也作为 SDK 事件握手超时的上限 |
| `maxTextChars` | `4000` | 单条消息文本上限，超出拆成多条 |
| `maxMediaBytes` | `10485760` | 本地读取/内联到 `base64://` 的媒体上限 |
| `allowAtAll` | `false` | 是否允许模型的 `<at type="all">` 真正 @全体 |
| `recallWindowMs` | `120000` | 允许撤回的时间窗（Milky 未规定，取 QQ 客户端经验值） |

## 接入 IM 宿主

### Bot ID、Chat ID 与消息 ID

| 对象 | 格式 | 示例 |
|---|---|---|
| `bot.id` | `milky:<uin>` | `milky:10001` |
| 群聊 | `group:<group_id>` | `group:123456` |
| 好友/临时会话 | `user:<QQ>` | `user:40004` |
| 消息 id | `<scene>:<peer>:<seq>` | `group:123456:42` |
| 消息 alias | 裸 `<seq>` | `42` |
| `sources[].users` | 发送者 QQ | `20002` |

`message_seq` 只在单个会话内唯一；DSH 的消息键是 `bot|messageId`，不含 chat。因此适配器把 `scene:peer` 编进消息 id，并把裸 seq 放在 `aliases` 中供引用回复使用。

发送者显示名（模型在 `<im-message from="…">` 里看到的值）始终带 QQ 号：

- 有好友备注或群昵称：`备注＜QQ号＞ (QQ昵称)`
- 没有备注：`QQ昵称＜QQ号＞`
- 两者都没有（例如临时会话）：`＜QQ号＞`

这里使用全角尖括号 `＜`/`＞`，因此 DSH 的 XML 属性转义不会把它改成 `&lt;`/`&gt;`，模型看到的 `from` 保持上述字面格式。引用消息的 `quote-from` 使用 `名字＜QQ号＞`；没有名字时使用 `＜QQ号＞`。

### sources 与 defaultDispatch

```yaml
- id: im
  config:
    sources:
      - id: milky-groups
        bot: 'milky:10001'
        chats:
          - 'group:123456'
        users: []
        writable: true
        store: all
      - id: milky-direct
        bot: 'milky:10001'
        chats:
          - 'user:40004'
        writable: true
    defaultDispatch:
      agentPreset: standard
      provider: deepseek-account
      model: deepseek-flash
      cwd: /absolute/workspace
```

- `bot` 必须是 `milky:<uin>`；未固定 `userId` 时，`uin` 在连接后才会出现在日志里。也可以填 `*`。
- 省略 `chats` 会接纳该 bot 的所有会话；此时务必用 `users` 收紧发送者。
- 群消息会全部到达协议端，是否回复由 `addressed`（显式 @bot）决定；`@全体` 本身不算 addressed。
- 不配置 `defaultDispatch` 时，需要一个监听 `im/message` 的路由插件，否则消息只入库并记为 `ignored`。

## 能力与限制

### 入站

- 群、好友消息完整支持；临时会话没有 `send_temp_message` API，适配器按 `user:<sender_id>` 私聊回复，属于 best effort。
- 合并转发事件只带容器；`im_read`/`im_read_file` 通过 `get_forwarded_messages` 展开一层（Milky 返回扁平列表）。
- 引用消息使用 `reply` 段携带的 `message_seq`、发送者与内容；没有回读能力的旧协议端只能保留 id。
- 语音不转写；视频不抽帧；它们按文件交给模型。QQ 侧要求语音 SILK、视频 MP4 才能原生播放。
- 未知消息段保留为 `<raw platform="milky" type="segment:…">` 并附可读标签。

### 出站

- 只有一个 `text` 模式：Milky 没有出站 markdown/XML 段，富文本会降级为纯文本。
- `<img>`/`<audio>`/`<video>` 映射到 `image`/`record`/`video` 段；`<file>` 走 `upload_group_file`/`upload_private_file`。
- 文件消息没有 `message_seq`，不能引用或撤回；群文件是否出现在聊天时间线取决于协议端实现。
- 引用回复在第一条消息前插入 `{ "type": "reply", "message_seq": … }`。
- 没有 `editPayload`/`streamDriver`，因此不支持就地编辑或流式输出。
- 没有 reaction、`getMessageList`；这些能力在 DSH 工具层会显示为不可用。

### 媒体

- 入站媒体元素使用 `satori:milky/<uin>/resource/<resource_id>`（文件为 `/file/<file_id>?scene=…&peer=…`）。宿主取用时，适配器调用 `get_resource_temp_url` 或文件下载 API，再 302 到新的平台 URL；`temp_url` 只作为内存缓存加速，不写入消息。
- 出站 `http(s)` 源直接交给协议端拉取；`file:`、`satori:`、`data:`、`base64:` 由适配器读取并转成 `base64://`，受 `maxMediaBytes` 限制。
- 协议端必须能访问你传入的公网 URL；否则请用本地文件/附件，让适配器内联。

### 传输与重试

- WebSocket 由 `milky-tea` 创建，token 通过 `?access_token=` 传递（SDK 行为）；API 请求仍用 `Authorization` 头。
- SDK 按 `reconnect` 重连；适配器在身份解析成功后才打开事件流。
- 未实现 SSE 与 WebHook；`transport: none` 可用于只发不收的部署。
- Milky 没有事件 id、重放或平台去重；适配器按 `scene:peer:seq` 生成去重键，断线期间的消息无法补发。
- 适配器不实现 `idempotentSend`：网络中断保持 `published: 'unknown'`，宁可让宿主标记 uncertain，也不自动重发。

## 安全

- 协议端应部署在内网或用防火墙限制访问；`access_token` 不要太简单。
- WebSocket 的 token 出现在 URL 中，可能进入代理日志；在不可信网络中请使用 TLS/内网。
- IM 宿主已经对 `sources`、`writable` 和引用做准入检查；本适配器不额外放宽。

## 开发与测试

```bash
npm install --cache ./.npm-cache
npm test
npm run check
IM_GOLDENS=update npm test   # 有意更新 payload golden 时
```

测试全部离线：真实 Cordis Context + Satori/Http/Markdown 插件、脚本化 `http/fetch`、替换 `globalThis.WebSocket` 的假事件源。覆盖配置、ID、错误分类、解码、模式 conformance/golden、发送/撤回、上传、传输重连、读取、内部资源路由与身份。

### 手工 smoke（需要真实协议端）

1. 安装 IM Bundle 与本 bundle，配置 `sources`/`defaultDispatch`。
2. `dsh --profile <profile> --dump-config` 确认 `im-milky` 与 `im` 行。
3. 重启 profile，确认日志出现 `milky: connected to …` 与 `event stream connected`。
4. 群里 @bot 发文字 → 模型收到 `<im-chat>`/`<im-message>`；回复可达。
5. 发图片/文件 → 模型可读；`im_send_file` 发送图片/文件。
6. 引用一条消息回复 → 平台显示引用；`im_read #seq` 能回读。
7. 停掉协议端 → 适配器重连；恢复后继续收发（断线期间不补发）。

## 已知限制

- 临时会话、文件消息的聊天时间线表现取决于协议端；不是所有实现都支持 `get_forwarded_messages`、`get_resource_temp_url` 或私聊文件 API。
- 出站文件/语音/视频的格式由协议端与 QQ 决定；不满足格式时可能变成文件卡片或发送失败。
- 富文本、按钮、表格、表单等元素会降级为文本；`RenderReport` 会记录降级。
- `maxTextChars` 是保守值，Milky 没有规定单条长度；过长时适配器会拆成多条，每条都可能消耗协议端/QQ 的频率额度。

## 许可

MIT。Milky 协议与 `@saltify/milky-tea` 由其各自作者维护；本包不包含其源代码。
