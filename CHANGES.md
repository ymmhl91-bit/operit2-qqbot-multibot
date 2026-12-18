# 与上游的差异（CHANGES）

上游: [AAswordman/Operit2](https://github.com/AAswordman/Operit2)
上游基线: plugins/packages/external/qqbot @ 1.4.2, plugins/packages/external/connector_hub @ 1.1.0
许可证: AGPL-3.0（未变更）

## plugins/packages/external/qqbot（1.4.2 -> 1.5.18）

### 1.5.18

- `channel.v1` 的 `send` 支持 `accountId` 严格选号
  - 控制台选定的 appId 必须真实存在，否则直接报错，不再回退默认机器人
  - 原因：回退会用错 token，QQ 返回 11255，操作者只看到「已发送」而对方收不到
  - `accounts` 投影新增 `botId`，供调用方把场景、openid 和发送账号一一对应
- manifest.json: 版本 1.5.18

### 1.5.17

- `channel.v1` 的 `history` 新增 `inboundOnly`
  - 根因：`history()` 把机器人自己的发送合并进最新窗口。手动发几条后窗口被出站消息填满，
    真实成员被挤出去；而出站消息又不可能成为 @ 目标，于是成员名单变空
  - 关键：排除必须在**切片之前**，事后过滤没用（窗口已经被占满）
  - `channel-store.history()` 新增 `inboundOnly` 参数，在取 `slice(-limit)` 前就排除 `outgoing`
- manifest.json: 版本 1.5.17

### 1.5.16

- 修发送记录显示 `[Markdown]` 而非真实内容
  - 根因：带 @ 的消息会自动转 markdown，但 `recordSend` 的摘要只读 `body.content`
  - 现象：面板历史里每条 @ 消息都只剩一个 `[Markdown]`，看不到自己发了什么
  - 现在优先取 `markdown.content`，占位符仅用于卡片/媒体等真正无文本的情况
- manifest.json: 版本 1.5.16

### 1.5.15

- 群聊 @ 成员：带 `<@openid>` 时自动切 markdown 消息
  - **实测结论**（live API，已在真群验证）：
    - `msg_type=2`（markdown）→ QQ 渲染成真 @
    - `msg_type=0`（纯文本）→ **原样打印尖括号**
  - 因此 `messageBody` 检测到 `<@openid>` 就把 content 转进 `markdown.content` 并置 `msg_type=2`
  - 调用方只需写标记，不会因为消息类型而静默降级成一堆尖括号
  - 显式 `msg_type`、媒体（7）、卡片（8）不受影响
  - 试过但**无效**的写法：`<@!openid>`（Discord 语法）、`<qqbot-at-user id="…"/>`（插件文本过滤器先拦）、`@openid`（不解析）
- tests/mention.test.js: 4 条断言（强制 markdown / 纯文本不变 / 显式优先 / 媒体不转）
- manifest.json: 版本 1.5.15

### 1.5.14

- 新增 `channel.v1` 的 `send` 动作：无需待回复消息即可主动发送
  - 旧状态：只有 `reply`，必须先有一条入站消息的 key，所以面板只能「回复」不能「主动发」
  - 现在两种寻址方式：`conversationKey`（已有会话）或 `scene` + `target`（直接填 openid）
  - `conversationKey` 走该会话所属账号；`target` 按归属反查（`selectByTarget`），两者都不会用错 token
  - 响应带 `sentBy: { bot_id, name, app_id }`，调用方能确认到底是哪个机器人发的
- 新增 `as_user` 参数（`reply` / `send` / `send_c2c` / `send_group` 都支持）
  - 含义：这条消息由**用户本人**通过面板以机器人身份发出
  - **QQ 正文不含任何标记**（`messageBody` 只复制白名单字段，`as_user` 进不去）
  - 标记只写入该会话绑定的 AI 聊天：`[用户操作] 用户通过面板以你的身份发送了这条消息：…`，`turn: record_only`，不触发回复
  - 目的：让模型分得清「自己说的」和「用户借它的嘴说的」，否则会把自己的回声当成角色的发言
  - 写记录失败不影响发送：QQ 已经送达，不能报成发送失败
- `SendParams` 增加 `as_user`；`ReplyFields` 增加 `as_user` 与 `SendTarget`
- tests/manual.test.js（新增，11 条断言）
  - 会话键主动发送 / 显式目标发送 / 引用指定消息 / 媒体先传后发 / 空内容拒绝 / 未知会话拒绝
  - **标签不外泄**：断言发出的 content 就是原文，序列化后不含「用户操作」与 `as_user`
  - **标签进模型**：断言恰好写一条 `record_only` 记录、`chatId` 正确、文本含标记与原文
  - 反向验证：把标签拼进 content 后该测试立刻失败
- manifest.json: 版本 1.5.14

### 1.5.13

- 发行版：代码与 1.5.12 完全相同，仅 `manifest.json` 递增版本号
  - 递增原因：1.5.12 是设备上的调试号，发行号与之区分，避免「设备上跑的到底是调试包还是发行包」说不清
  - Release: v1.0.12（跳过 11，避免与已废弃的 1.5.11 混淆）

### 1.5.12

- 引用改为**逐气泡标记**，由模型决定、程序执行
  - 现象：一次回复被 Waifu 拆成多个气泡，几个气泡**全部**带上引用框；关掉引用后又一个都不带
  - 根因：引用粒度是「一次模型回复」，而用户看到的是「多个气泡」。模型端一次决定只能落到整段回复上，
    无法表达「这一句引用、下一句不引用」
  - 做法：模型在**每个气泡开头**必须写标记，程序剥离标记并按标记发送
    - `[[quote]]` 引用用户本条消息；`[[quote:ref]]` 引用用户引用的那条；`[[quote:no]]` 不引用
    - 规则写进模型上下文（`[引用规则]` 段），要求每条必写、不能留空；**没写标记的气泡按不引用处理**
    - 标记对用户不可见
- src/messages.ts: `ReplyTextStream` 支持引用标记
  - 新增 `QuoteTarget` 类型（`"none" | "user" | "ref"`）与 `quote` 字段、`takeQuote()`
  - `push()` 解析并剥离标记，处理**跨分片**情况：标记被切成两半时暂存前缀，等下一片拼接后再判定
  - `takeQuote()` 在每次取用时重置为 `none`，保证**每个气泡独立决定**，不会延续上一个气泡的选择
- src/service.ts: 上下文注入与发送校验
  - 回复前构造 `[引用规则]` 段注入 `request.input.text`；`config.allowQuote` 为 false 时整段不注入
  - `config.quotePrompt` 非空时追加在规则之后，作为用户自定义提示词
  - 发送段：`const marked = rendered.takeQuote(); const decided = config.allowQuote ? marked : "none";`
    —— 开关关闭时标记仍被消费（避免残留影响下一个气泡），但不生效
- src/model.ts: `AutoReplyConfig` 新增 `allowQuote: boolean`（默认 `true`）与 `quotePrompt: string`（默认 `""`）
- src/ui/settings.ui.ts: 「允许引用回复」开关 + 开关打开时条件渲染「引用附加提示词（可选）」输入框
- src/tools.ts: `qqbot_add_bot` / `qqbot_update_bot` 的 JSON schema 补 `allow_quote` / `quote_prompt`
  - 根因：schema 缺这两个参数时，工具层直接报 `Unknown tool parameter` 并丢弃，
    设置页怎么保存都存不住——这是「关闭引用无法落盘」的真正原因
- tests/reference.test.js: 扩到 11 条断言
  - 标记解析与剥离 / 无标记默认不引用 / 跨分片标记 / 每气泡重置 /
    连接器回复跟随 `ref_msg_idx` / **开关关闭时标记不生效** / 开关与提示词落盘
  - 落盘断言读真实配置文件而非常量，避免「测试通过但磁盘没变」
- manifest.json: 版本 1.5.12

### 1.5.11

- 已废弃：本版尝试用「新增工具让模型主动调用」表达引用意图，粒度对不上气泡，被 1.5.12 的逐气泡标记取代
  - 保留此条仅为记录决策痕迹，不描述废弃方案细节

### 架构: 单账号 -> 多账号

- src/model.ts
  - 新增 BotAccount 接口（id/name/appId/appSecret/useSandbox/listenerEnabled/waifuProfile/autoReply/bindings/processed/memberBindings/deliveries）
  - Config 改为 { bots: BotAccount[]; channelCapture; channelOnlyWhenNoAuto; channelConversationIds }
  - 新增 defaultBot() / defaultAutoReply() / newBotId() / normalizeConfig()：旧扁平配置自动迁移并立即落盘，保证 bot id 跨重启稳定
  - 所有请求类型增加可选 bot_id；新增 BotAddParams / BotUpdateParams 与 bots_list / bot_add / bot_update / bot_remove / bot_start / bot_stop 动作
  - Response 区分 AccountResponse（单账号）与 Response（附 bots[] 投影）；空配置时 status 可省略
- src/service.ts
  - 原 QQBotService 拆为 QQBotRuntime（每账号一个：独立 Gateway/事件队列/autoTick/绑定）+ QQBotHub（路由/聚合/生命周期）
  - 请求按 bot_id 路由；未指定时落到第一个启用监听的账号
  - 操作队列按账号隔离，A 的慢请求不阻塞 B；结构变更（增删）单独队列
  - channel.v1 新增 accounts 动作与 accountId 定向参数；status 响应带 accountId/name
  - manage start 语义修正：未显式传 autoReply 时默认开启自动回复（原版只连不答）
  - 修复：带 key 的 ack/peek/reply 先按消息 key 归属账号，不再误落到默认账号
- src/channel-api.ts
  - 新增 ChannelAccount 类型；ChannelRequest 增加 {action:"accounts"} 与可选 accountId
- src/ui/settings.ui.ts
  - 设置页改为「机器人列表 + 选中编辑」：添加/切换/删除机器人，每 Bot 独立凭据与角色卡
  - 「启动这个机器人」同时开启自动回复；已连接但未开回复时显示醒目提示
- src/tools.ts
  - 新增 6 个工具: qqbot_bots / qqbot_add_bot / qqbot_update_bot / qqbot_start_bot / qqbot_stop_bot / qqbot_remove_bot
  - 其余工具签名不变，另接受可选 bot_id
- src/openapi.ts: QQOpenApi 改为依赖 QQCredentials 结构类型，不再耦合整个 Config
- tests/（新增，Node 直跑，模拟宿主，无真实凭据）
  - migration.test.js: 旧配置迁移 / 已有 bots 优先 / 全新安装不造数据
  - multibot.test.js: 双 Bot 隔离 / 重复 AppID 拒绝 / 按 Bot 停止与删除 / 空配置可用 / 各自开 Gateway
  - connector.test.js: accounts 列表 / 按 accountId 读状态与切换回复 / 裸 start 即开回复 / ack 不串账号
  - realconfig.test.js: 真实配置迁移校验（使用者本地自行提供路径）

### 1.5.10

- src/service.ts: 回复不再无条件带引用框
  - 根因：`msg_idx` 是这条消息**自己**的索引，`ref_msg_idx` 才是用户真正引用的那条；
    `messages.ts` 分别存进 `referenceIndex` 与 `referencedMessageIndex`，
    但发送时用的是 `event.referenceIndex`，于是每条回复都挂上引用框
  - 三处同错，一并修正：自动回复·文本（447）、自动回复·图片（448）、连接器手动回复（563）
  - 现在仅在 `referencedMessageIndex` 存在时才带 `message_reference`，即用户主动引用某条消息时才跟随引用
  - 调用方显式传入的 `message_reference` 仍然优先
- tests/reference.test.js（新增）: 纯消息不带引用 / 用户引用时跟随 `ref_msg_idx` /
  显式引用优先；已验证改回旧写法时该测试会失败
- manifest.json: 版本 1.5.10

### 1.5.9

- src/service.ts: 发送成功时回传 `sentBy`
  - 旧行为：自动路由成功后调用方无从得知实际是哪个机器人发的，
    无法区分「指定机器人发出去了」和「静默回落到默认机器人发出去了」
  - 现在 `send_c2c` / `send_group` 的响应带 `sentBy: { bot_id, name, app_id }`，
    显式指定与自动反查两条路径都有
  - `QQBotRuntime` 新增 `botName` getter
- src/model.ts: `Response` 声明 `sentBy`
- tests/sessions.test.js: 补「成功发送回显 sentBy」与「显式指定也回显」两条断言
- manifest.json: 版本 1.5.9

### 1.5.8

- 文档与工具描述：把「多机器人怎么用」写进 AI 会主动读到的位置
  - 现象：另一个 AI 会话在同一套插件上反复用错 openid，把 Bot 1 的 openid 喂给 Bot 2，
    即使 1.5.7 已经提供了 `qqbot_sessions` 也不会主动调用——因为**插件从来没告诉它要这么做**
  - `usage_advice` 从单机器人时代的旧文案改为完整流程：先 `qqbot_bots` 取 bot_id，
    再 `qqbot_sessions` 取该机器人的 openid，发送时两者一起传；并列出三种取 openid 的方式与三个报错码的含义
  - `qqbot_send_c2c_message` / `qqbot_send_group_message` 的描述明确「多机器人场景必须传 `bot_id`，
    且 openid 必须来自同一个机器人」
  - `qqbot_sessions` 的描述加上「【发送前必查】」
  - README 重写工具章节：删掉「不传 `bot_id` 时操作落在第一个启用的机器人上」这句
    （它会让调用方以为省略也可以，正是 11255 的来源），补上正确顺序、取 openid 的三种方式、报错码对照表
- manifest.json / README: 版本 1.5.8

### 1.5.7

- src/tools.ts: `qqbot_receive_events` 暴露 `bot_id`（`ReceiveParams` 里早有该字段，工具 schema 漏了）
- src/tools.ts + src/service.ts + src/model.ts: 新增 `qqbot_sessions`
  - 返回扁平 `(bot_id, name, app_id, scene, openid, last_message_at)`
  - 解开「拿不到 openid 就发不出去、要拿 openid 又得先有会话」的死循环
  - 传不存在的 `bot_id` 明确报错，不静默返回别人的数据
- src/service.ts: `explainSendError()` 按场景给出可操作提示
  - `11255` 分两支：已传 `bot_id` 时说明 openid 属于另一个机器人；未传时才建议传
  - `304076` 明确「该机器人与目标之间还没有会话」，并指向 `qqbot_receive_events`
- tests/sessions.test.js（新增）: 会话枚举 / 按 bot 过滤 / 未知 bot_id 拒绝 /
  304076 文案 / 11255 两种分支 / receive_events 接受 bot_id

### 1.5.6

- src/service.ts: `flush()` 先标记配置脏，再落盘（修「改了 AppSecret 但磁盘不变」）
  - 根因：`PluginConfig` 只在**顶层属性被赋值**时调度持久化。而每个账号的编辑都是
    `Object.assign(this.bot, next)`，改的是 `config.bots[i]` 这个嵌套对象，运行时感知不到，
    所以 `PluginConfig.flush()` 没有东西可等，是空操作——编辑只活在内存里
  - 现象：设置页填新 AppSecret 保存，界面正常、连接也能建立（内存已生效），
    但 `qqbot.json` 不变；重启后回退旧值，而旧值已被腾讯作废，Bot 永远起不来
  - 之前只有 `add()` / `remove()` 因为用了 `this.config.bots = [...]`（顶层赋值）才真正落盘，
    这也是「加机器人能存住、改机器人存不住」的原因
  - 现在 `flush()` 先 `this.config.bots = [...this.config.bots]` 标记脏，再 flush；
    `QQBotHub` 与 `QQBotRuntime` 各有一份
  - `update()` / `add()` 内部原来直接调 `PluginConfig.flush(this.config)`，改为走 `this.flush()`
- tests/persist.test.js（新增）: 模拟「只有顶层赋值才调度写入」的宿主，
  验证 app_secret / waifu_profile / name 三种嵌套编辑都能落盘、其他账号不受影响、重启后仍在
- manifest.json: 版本 1.5.6

### 1.5.5

- src/service.ts: 凭据先落盘，再做连接测试
  - 旧实现：`configure()` 先 `await this.createApi(...).test()`，通过后才 `Object.assign` + `flush()`
  - 现象：设置页保存时强制带 `test_connection: true`，一旦 secret 错误，测试抛错，
    后面的赋值和落盘全都不执行——用户填的新 AppSecret 一个字都没存进磁盘，
    界面看起来「保存了」，重启后还是旧值，而且旧值已被腾讯作废，Bot 永远起不来
  - 现在 `Object.assign` + `flush()` 在前，`test()` 在后；测试失败只报错，不回滚已保存的值
- src/openapi.ts: 把 QQ 的真实鉴权错误透传出来
  - 旧实现：QQ 对错误凭据返回 HTTP 200 + `{code:100016,message:"invalid appid or secret"}`，
    代码直接取 `response.access_token` 得到 undefined，报 `access_token must be a string`
  - 现在识别缺少 `access_token` 的响应，抛出「获取 access_token 失败：invalid appid or secret code 100016
    （AppID 或 AppSecret 不正确，请在 QQ 开放平台核对后重新填写）」
- tests/credential.test.js（新增）: 拒绝的 secret 仍落盘 / 错误信息含 QQ 原因与错误码 /
  不再出现 access_token 类型错误 / 后续编辑保留已存凭据
- manifest.json: 版本 1.5.5

### 1.5.4

- src/service.ts: `conversations` 不再只返回默认账号（修「切到 Bot 2 显示没有会话」）
  - 旧实现：不带 `accountId` 时落到 `this.select()`，只返回第一个启用监听的账号
  - 现象：外部连接器面板只能看到 Bot 1 的会话，切到 Bot 2 显示「还没有收到消息」；
    而面板里能点的会话全是 Bot 1 的，回复时用 Bot 1 的 token 发 Bot 2 的 openid，
    QQ 返回 11255
  - 现在不带 `accountId` 时遍历所有账号、合并后按时间排序；
    显式传 `accountId` 仍然只返回该账号（保持原语义）
  - 单个账号读取失败只记录日志，不影响其他账号
- tests/conversations.test.js（新增）: 跨账号聚合 / 显式 accountId 收窄 /
  回复用归属账号的 token / 回复回到原群
- manifest.json: 版本 1.5.4

### 1.5.3

- src/service.ts: 发送类操作按目标会话归属选账号（修 QQ 11255）
  - 旧实现：`send_c2c` / `send_group` / `upload_media` / `send_media` / `upload_image`
    全部落到 `select()` 的默认账号（第一个启用监听的 Bot），与目标 openid 属于谁无关
  - 现象：同时运行多个 Bot 时，向「只属于 Bot B 的群」发消息，QQ 返回
    `400 code 11255 请求的资源不存在(用户/群已注销)`，因为 openid 是 appId 维度的
  - 新增 `selectByTarget(target)`：按 `conversations` 里的 `accountId` 反查归属，
    命中则用该账号的 token 发送；目标尚未被任何账号收到时回退默认账号
  - 显式传入 `bot_id` 时优先使用该账号，不被归属反查覆盖
  - 11255 报错现在附带「本次使用的机器人 appId」与处理建议，不再只有 QQ 原文
- src/channel-store.ts: 新增 `accountOf(channel, conversationId, accounts)`
  - 单次扫描 `conversations` 集合完成反查，避免按 Bot 数量重复全表扫描
- src/model.ts: `send_c2c` / `send_group` 请求增加可选 `bot_id`
- src/tools.ts: `qqbot_send_c2c_message` / `qqbot_send_group_message` 新增 `bot_id` 参数
  （工具签名与 JSON schema 同步声明）
- tests/sendroute.test.js（新增）: 目标群属于 Bot B 时用 B 的 token 发送 / 显式 bot_id 优先 /
  未知目标回退默认账号 / 媒体发送同样按归属 / 11255 提示包含 appId
- manifest.json: 版本 1.5.3

### 1.5.2

- src/service.ts: `bot_update` 补落盘与回读校验
  - 旧实现把 `waifu_profile` 等字段交给 `configureAuto()` 写入，依赖下游 flush；
    该路径中间夹着 `stopAuto()` / `preferWaifu()` 等异步步骤，一旦抛错，
    内存已改、磁盘未写，重启即丢
  - 现象：`qqbot_update_bot` 改完返回新值，但 `qqbot.json` 的 mtime 不变，重启后回退
  - 现在 `update()` 末尾统一 `await PluginConfig.flush(this.config)`，
    并对 `waifu_profile` 回读比对，不一致报错「waifu_profile 写入未落盘，请重试」
- manifest.json: 版本 1.5.2

### 1.5.1

- src/service.ts: `manage start` 的自动回复开关改为直接写入 + 立即 flush + 回读校验
  - 旧实现走 `configureAuto({enabled, start_now:false})` 再 `request({action:"start"})` 两段式调用，两步之间存在写入窗口，后续 flush 可能把旧值写回磁盘
  - 现象：控制台/外部连接器开启自动回复后，重启 Operit 开关又变回关闭
  - 现在开关赋值后同步 `flush()`，并用 `JSON.parse(JSON.stringify(bot)).autoReply.enabled` 回读比对，不一致直接报错「自动回复开关写入未落盘，请重试」
  - `stop` 分支同样直写并 flush
- manifest.json: 版本 1.5.1

### 保留不变

QQ Gateway 协议、消息收发、Waifu 依赖、附件、引用、channel.v1 其余语义、installation_scope: device。

## plugins/packages/external/connector_hub（1.1.0 -> 1.2.15）

### 1.2.15

- 修 1.2.14 的 2 处账号透传问题（市场审核指出）
  - 「发到其他目标」校验了 `accountId` 却没传给 QQ 服务。依赖未提供 `bot_id` 时会缺账号标识，
    可能失败或落到默认机器人。现在校验通过的账号一定随目标转发
  - 引用回复会丢弃界面传入的 `accountId` / `bot_id`。现在转发前按会话归属核对，
    不匹配直接拒绝，并把账号一并传给 QQ 服务
  - `validateQqAccount` 改为返回「bot id 是否可校验」：provider 不报内部标识时不再转发未经确认的
    `bot_id`，而是明确拒绝
- tests/reply-account.test.js（新增）: 显式目标透传账号 / 会话推导账号 / 引用回复拒外来账号 / 引用回复透传账号 / 拒不可校验 bot id
- manifest.json: 版本 1.2.15

### 1.2.14

- 修 1.2.13 的 5 处问题（市场审核指出）
  - 微信/飞书发送不再附带 QQ 专用 `message_reference`；QQ 专属字段全部收进 `isQQ` 分支
  - QQ 向已有会话发送时，即使调用方省略 `accountId` 也从会话推导实际账号并校验；
    单独的 `bot_id` 会与会话归属核对，不匹配直接拒绝
  - 切换会话时折叠 @ 成员面板，下次展开按新群重新加载
  - 文件名含连续点号（如 `a..b.gif`）的直属图片现在可删除；导入/列表/删除统一同一套规则
- manifest.json: 版本 1.2.14

### 1.2.13

- 加固用户表情包删除（安全）
  - 旧实现只比对字符串前缀就把原路径交给删除接口，`../` 或嵌套路径可能越出表情包目录
  - 现在先枚举目录直属图片，再按白名单删除；解析后仍要求是该目录的直属文件
  - tests/stickers-security.test.js 守住穿越路径、嵌套路径与越界路径
- QQ 专属能力补上服务端校验
  - 表情包读取/导入/删除、重命名、群成员都要求 QQ 会话；重命名和 @ 成员还按会话真实归属核对
  - 微信/飞书的 `send` 不再接受 `as_user`、`message_reference` 和账号绑定字段
- 飞书无回复目标时不再显示输入框，也不再走主动发送
- QQ 手动发送绑定实际发送账号
  - 已知会话携带该会话的 `accountId`；手动填 openid 必须先选 QQ 机器人
  - 未选账号或账号与会话不匹配时服务端拒绝，不回退默认机器人
- 群成员列表按会话刷新，切换群聊后不会残留上一群的成员
- manifest.json: 版本 1.2.13

### 1.2.10

- 修「@ 一次后成员从面板消失」
  - 根因同上：成员名单请求的窗口被机器人自己的发送填满
  - 现在请求带 `inboundOnly: true`
  - tests/members-window.test.js: 60 条出站消息后仍能列出 2 名成员
- manifest.json: 版本 1.2.10

### 1.2.9

- 修群成员列表仍为空（1.2.8 未修完）
  - 根因：`history()` 把每条消息投影到固定字段表，`authorId` 不在其中被丢掉；
    `rosterOf` 拿不到 id 就全部跳过，所以列表永远是空的
  - 1.2.8 的单元测试直接测 `rosterOf`，跳过了 `history()` 的投影，因此没抓到
  - 新增 `members-ipc.test.js` 走真实 `consoleRequest` 路径
- manifest.json: 版本 1.2.9

### 1.2.8

- 修群成员列表为空
  - 根因：操作者昵称是纯零宽字符（`⁠​`），`cleanName()` 清理后得到空串，
    又被 `name === ""` 直接跳过——于是明明发过言却不在列表里
  - 现在回退为「成员 …后8位」，人仍在列表、可选、可 @
- tests/members.test.js: 4 条断言（零宽昵称保留 / 排序 / 排除机器人 / token 格式）
- manifest.json: 版本 1.2.8

### 1.2.7

- 群聊 @ 成员选择器
  - 会话页新增「@ 群成员」按钮，仅群聊可见
  - 点选成员即插入 `<@openid> `，发送时由 qqbot 自动转 markdown
  - src/members.ts：从历史消息聚合成员名单
    - QQ 无「获取群成员列表」接口，只能从已发言的人里聚合
    - 清理 QQ 的零宽占位符（`⁠` / `​`），否则名字渲染为空白不可选
    - 按最近发言排序，排除机器人自己的出站消息
  - IPC 新增 `members`
- manifest.json: 版本 1.2.7

### 1.2.6

- 会话重命名（只改显示）
  - **前提**：QQ Bot API 不下发用户昵称与头像——入站消息里 `author` 只有 `user_openid`，
    `username` / `avatar` 永远是空，所以「自动显示对方资料」在平台层面做不到
  - 改为由用户自己命名；未命名时显示 `QQ 私聊 …CA4D6C8A`（openid 后 8 位）
  - 会话行下方仍显示完整 openid，重命名后也能识别
  - **别名只是显示层**：会话键、发给平台的标题、绑定的 AI 聊天全部不变
  - 空标签 = 恢复默认；名称截断 60 字
- 「发到其他目标」改为可点选
  - 列出已知会话（名称 + 场景 + 机器人 + 完整 openid），点一下自动填好场景与 openid
  - 手动输入框保留，用于还没会话记录的新目标
- src/aliases.ts（新增）：本地别名存储（`connector_aliases.sqlite`）
- tests/aliases.test.js: 6 条断言（存取 / 清空 / 截断 / 缩短 id / **重命名不得污染会话键**）

### 1.2.5

- 修表情包导入失败（`Permission denied (os error 13)`）
  - 根因：插件文件 API 把裸 `/sdcard/...` 解析到**包私有 data 目录**，写进去的文件用户永远看不到
  - 改为 `/virtual/android/sdcard/Download/qqbot_stickers`（共享存储挂载）
  - 界面仍显示 `/sdcard/Download/qqbot_stickers`，不给用户看内部挂载名
  - tests/stickers.test.js 新增，钉住这个路径；改回 `/sdcard` 立刻失败
- 修手动发送“提示已接受但对方收不到”
  - 根因：面板的 `target` 几乎总非空（`latestReplyKey` 一直存在），所以**永远走 `console_reply`**；
    那条路径带 `msg_id`，QQ 对超出窗口的 `msg_id` **返回 200 后静默丢弃**，面板读到的就是成功
  - 改为：只有显式选「引用」才走被动回复，普通消息一律走主动 `send`
  - 提示文案同步区分“平台已接受”（引用回复）与“已主动发送”
- tests/stickers.test.js: 7 条断言（路径、过滤、导入、重名不覆盖、删除范围、发送分支）

### 1.2.4

- 面板可主动发送：不再要求先有回复目标
  - `dispatch` 的 `send` 不再对 QQ 报「此渠道需要回复一条已收到的消息」
  - 新增两种寻址：会话内直接发，或填 scene + openid 发到任意目标
  - 响应透传 `sentBy`，面板能显示实际是哪个机器人发的
- 发送面板改成“正常操控 QQ”的形态
  - 输入框不再依赖 `replyKey`；有引用目标才走 `console_reply`，否则走 `send`
  - 引用改为显式传递 `message_reference`（用消息自己的 `messageId`），不再靠隐式跟随
  - 新增「已标记为用户操作」开关（默认开），控制 `as_user`
  - 新增「发到其他目标」面板：选私聊/群、填 openid、发送，并提示 openid 按机器人分别生成
- 表情包面板（src/stickers.ts 新增）
  - 两个来源：**模型表情包**（Waifu 的 13 类情绪库）与 **我的表情包**（共享目录）
  - 共享目录 `/sdcard/Download/qqbot_stickers`，用户可用任意文件管理器直接增删
  - 导入：`openFilePicker` 多选 → 复制进共享目录（重名不覆盖，自动加时间戳）
  - 删除：多选后删除；多选模式只用于管理，不会误发
  - 只列出 gif/png/jpg/webp/bmp，其他文件忽略
  - 预览用 `Image` 组件读本地路径，GIF 可播放
- IPC 新增 `stickers` / `sticker_import` / `sticker_delete`
- manifest.json: 版本 1.2.4

### 1.2.3

- src/console.ui.ts: 顶部「N 个在线」改为按账号统计
  - 旧实现按渠道计数（QQ / 微信 / 飞书各算 1），两个 QQ Bot 都连上也只显示「1 个在线」
  - 现在优先统计 `connector.accounts` 中 `service === "ready"` 的账号数；
    没有 accounts 的渠道回退到渠道级判断，微信/飞书行为不变

### 1.2.2

- 会话行副标题的机器人名改为仅在有账号元数据时显示（微信 / 飞书等无多账号能力的渠道不再显示原始 accountId，恢复官方版外观）
- tests/account-filter.test.js 对应更新：无元数据渠道断言为空串

### 1.2.1

- src/api.ts
  - 新增 ConnectorAccount（accountId/name/service/configured/listenerEnabled/autoReplyEnabled/directEnabled/groupMode/received/replied/failed/running/error）
  - Connector 增加可选 accounts: ConnectorAccount[]
  - Manage 的 start/stop/test 增加可选 accountId
- src/service.ts
  - dashboard() 对每个渠道额外调用 channel.v1 {action:"accounts"}（失败静默，兼容旧提供方）
  - manage 透传 accountId
- src/console.ui.ts
  - QQ 页新增「机器人账号」卡片列表：每账号显示名称/在线状态/私聊与群聊回复模式/收发计数，并带独立的 AI 自动回复开关与启动/停止监听按钮
  - 会话列表新增机器人筛选行（账号数 > 1 时出现），与渠道筛选/搜索叠加；切换渠道时重置
  - 会话行副标题显示归属机器人名（accountName()，找不到时回退原始 accountId）
- manifest.json: 版本 1.2.1；optional_requires 中 qqbot 最低版本升至 1.5.0
- tests/account-filter.test.js（新增）: 默认全量 / 单 Bot 过滤 / 搜索叠加 / 渠道作用域 / 行名回退 / 旧提供方兼容

## 未包含在本仓库

- .toolpkg 编译成品（按 README 构建节自行生成）
- 用户真实配置与密钥
