# qqbot 1.5.x / connector_hub 1.2.x 变更汇总

按主题组织，便于排查时快速定位。逐版本流水见 [CHANGES.md](CHANGES.md)。

上游基线：`qqbot@1.4.2`、`connector_hub@1.1.0`（[AAswordman/Operit2](https://github.com/AAswordman/Operit2)）
本仓库范围：`qqbot 1.4.2 → 1.5.18`、`connector_hub 1.1.0 → 1.2.15`
许可证：AGPL-3.0

---

## 一、多机器人架构（1.5.0，分叉基线）

上游是单账号设计，本分叉改为多账号并行。

| 改动 | 说明 |
|---|---|
| `BotAccount` | 每个机器人独立持有 `appId`/`appSecret`/`listenerEnabled`/`waifuProfile`/`autoReply`/`bindings`/`deliveries` |
| `Config` | 从扁平单账号改为 `{ bots: BotAccount[] }`；旧配置由 `normalizeConfig()` 自动迁移并立即落盘 |
| `QQBotRuntime` / `QQBotHub` | 原 `QQBotService` 拆为两层：每个账号一个 runtime（独立 Gateway、事件队列、回复循环），hub 负责路由与聚合 |
| 操作队列 | 按账号隔离，A 的慢请求不阻塞 B；增删机器人走单独的 structural 队列 |
| 新增工具 | `qqbot_bots` / `qqbot_add_bot` / `qqbot_update_bot` / `qqbot_start_bot` / `qqbot_stop_bot` / `qqbot_remove_bot` |
| 设置页 | 改为「机器人列表 + 选中编辑」，每个 Bot 独立凭据与角色卡 |

---

## 二、多机器人下用错机器人（1.5.3）

**现象**：同时运行多个 Bot，向「只属于 Bot B 的群」发消息，返回

```
QQ HTTP 400: {"message":"请求的资源不存在(用户/群已注销)","code":11255}
```

**根因**：`openid` / `group_openid` 按 `appId` 维度生成，同一用户对 Bot A 和 Bot B 是两串
完全不同的 id。而发送类请求不指定账号时统一走：

```ts
select() → config.bots.find(item => item.listenerEnabled) ?? config.bots[0]
```

即「第一个启用监听的 Bot」，与目标 openid 属于谁无关。

**为什么自动回复不受影响**：自动回复由收到消息的那个 runtime 自己发送（`this.api.send`），
`this` 天然带正确 token。只有手动调用工具才会撞上。

**修复**：

- 新增 `selectByTarget(target)`，发送前按 `conversations` 里的 `accountId` 反查归属
- `send_c2c` / `send_group` / `upload_media` / `send_media` / `upload_image` 统一走该规则
- 显式传 `bot_id` 时优先，不被反查覆盖
- 目标尚未被任何账号收到时回退默认账号
- `channel-store.ts` 新增 `accountOf()`，单次扫描完成反查，不随 Bot 数量重复全表扫描
- `model.ts` / `tools.ts`：两个发送工具增加 `bot_id` 参数（函数签名 + JSON schema 同步）

---

## 三、外部连接器看不到其他机器人的会话（1.5.4 + connector_hub 1.2.3）

**现象**：面板里只有一条会话；切到 Bot 2 显示「还没有收到消息」，
但 Bot 2 实际收到过消息。顶部两个 Bot 都在线却显示「1 个在线」。

**根因**（三个都源于「把渠道当账号」）：

| 位置 | 旧行为 |
|---|---|
| `qqbot` `conversations` | 不带 `accountId` 时落到 `this.select()`，只返回默认 Bot |
| `connector_hub` `dashboard()` | 拉会话不带 `accountId`，拿到的永远是默认 Bot 的数据 |
| `connector_hub` `online` | 统计 `connectors`（渠道），QQ/微信/飞书各算 1 |

**修复**：

- `qqbot`：`conversations` 不带 `accountId` 时遍历所有账号、合并后按时间排序；
  显式传 `accountId` 仍只返回该账号；单个账号读取失败只记日志
- `connector_hub`：`online` 优先统计 `connector.accounts` 里 `service === "ready"` 的数量，
  没有 accounts 的渠道回退渠道级判断（微信/飞书行为不变）

---

## 四、凭据保存的两个 bug（1.5.5 + 1.5.6）

这两个是连环的，单独修任何一个都不够。

### 4.1 先验证后保存，验证失败就全不存（1.5.5）

```ts
// 旧顺序
if (params.test_connection === true) await this.createApi({...next}).test();  // 先测
Object.assign(this.bot, next);   // 后赋值
await this.flush();              // 后落盘
```

设置页保存时强制带 `test_connection: true`。secret 一错，测试抛错，
后面的赋值和落盘**全都不执行**——用户填的值一个字都没进磁盘。

**修复**：`Object.assign` + `flush()` 移到 `test()` 之前；测试失败只报错，不回滚已保存的值。

### 4.2 嵌套编辑不落盘（1.5.6）

`PluginConfig` 只在**顶层属性被赋值**时调度持久化：

```ts
settings.enabled = true;            // 调度写入
await PluginConfig.flush(settings);
```

而账号编辑是：

```ts
Object.assign(this.bot, next);      // 改 config.bots[i]，嵌套对象
await PluginConfig.flush(this.config);   // 没有东西可等 → 空操作
```

运行时感知不到嵌套对象的改动，所以 `flush()` 什么都不写。
这也解释了为什么 `add_bot` / `remove_bot` 一直能存住（用 `this.config.bots = [...]` 顶层赋值），
只有 `update_bot` 存不住。

**修复**：

```ts
private async flush(): Promise<void> {
  this.config.bots = [...this.config.bots];   // 先标记脏
  await PluginConfig.flush(this.config);
}
```

`QQBotHub` 与 `QQBotRuntime` 各一份；`update()` / `add()` 内部原来直接调
`PluginConfig.flush(this.config)`，改为走 `this.flush()`。

### 4.3 鉴权错误被吞（1.5.5）

QQ 对错误凭据返回 **HTTP 200** + `{"code":100016,"message":"invalid appid or secret"}`，
不是 4xx。旧代码直接取 `response.access_token` 得到 undefined，报
`access_token must be a string`，真正原因完全看不到。

**修复**：`openapi.ts` 识别缺少 `access_token` 的响应，抛出

```
获取 access_token 失败：invalid appid or secret code 100016
（AppID 或 AppSecret 不正确，请在 QQ 开放平台核对后重新填写）
```

---

## 五、拿不到 openid 的死循环（1.5.7）

**现象**：Bot 2 主动发消息恒失败，返回 `304076`；同时调用方拿不到 Bot 2 的 openid。

**死循环**：没有 openid 就发不出去，要拿 openid 又得先有会话，而会话列表只显示默认 Bot。

**修复**：

| 改动 | 说明 |
|---|---|
| 新增 `qqbot_sessions` | 返回扁平 `(bot_id, name, app_id, scene, openid, last_message_at)`；读持久化 conversations 表，不受事件消费影响；传不存在的 `bot_id` 明确报错 |
| `qqbot_receive_events` 补 `bot_id` | `ReceiveParams` 里早有该字段，工具 schema 漏了声明 |
| `explainSendError()` | 按场景给出可操作提示 |

**报错文案变化**：

| 码 | 含义 | 文案要点 |
|---|---|---|
| `11255` | openid 属于另一个机器人 | 已传 `bot_id` 时说明「openid 属于另一个机器人」，不再重复建议传 |
| `304076` | 该机器人与目标之间还没有会话 | 明确原因，并指向 `qqbot_receive_events` |
| `40034105` | 平台未授予主动消息权限 | 与 openid 无关，需去开放平台申请 |

此前调用方已经传了 `bot_id`，报错还在建议「请传 bot_id」，纯属误导。

---

## 六、说明书缺页（1.5.8）

**现象**：另一个 AI 会话在同一套插件上反复用错 openid，把 Bot 1 的 openid 喂给 Bot 2，
即使 1.5.7 已经提供了 `qqbot_sessions` 也不会主动调用。

**根因**：插件从来没告诉它要这么做。

| 位置 | 旧内容 |
|---|---|
| `usage_advice` | 单机器人时代文案，只教「从 replyHint 取 openid」，完全没提 `qqbot_sessions` |
| 两个发送工具描述 | 完全没提 `bot_id` |
| `README.md` | 写着「不传 `bot_id` 时，操作落在第一个启用的机器人上」——让人以为省略也可以，正是 11255 的来源 |

**修复**：

- `usage_advice` 改为完整流程：取 `bot_id` → 查 `sessions` → 两者一起传；
  附三种取 openid 的方式与三个报错码的含义
- 发送工具描述明写「多机器人场景必须传 `bot_id`，且 openid 必须来自同一个机器人」
- `qqbot_sessions` 描述加上「【发送前必查】」
- README 删掉误导句，补上正确顺序、取 openid 三种方式、报错码对照表

---

## 七、发送成功也回传用了哪个机器人（1.5.9）

自动路由成功后，调用方无从得知实际是哪个机器人发的，无法区分：

- 指定的机器人真的发出去了
- 静默回落到了默认机器人，也「成功」了

**修复**：`send_c2c` / `send_group` 的成功响应增加

```json
"sentBy": { "bot_id": "bot-xxx", "name": "QQ Bot 2", "app_id": "1906506836" }
```

显式指定与自动反查两条路径都带。

---

## 七之二、每条回复都带引用框（1.5.10）

**现象**：QQ Bot 的每条自动回复都挂着「引用用户消息」的框。

**根因**：`msg_idx` 是这条消息**自己**的索引，`ref_msg_idx` 才是用户真正引用的那条。
`messages.ts` 把两者分别存进 `referenceIndex` 与 `referencedMessageIndex`：

```ts
if (key === "msg_idx") result.referenceIndex = index;             // 自己的
if (key === "ref_msg_idx") result.referencedMessageIndex = index; // 被引用的
```

但发送时用的是前者：

```ts
...(event.referenceIndex ? { message_reference: { message_id: event.referenceIndex } } : {})
```

等于「引用自己」，所以每条回复都带框。

**三处同错**：

| 行 | 场景 |
|---|---|
| 447 | 自动回复 · 文本 |
| 448 | 自动回复 · 图片 |
| 563 | 连接器手动回复 |

**修复**：仅在 `referencedMessageIndex` 存在时才带 `message_reference`，
即用户主动引用某条消息时才跟随引用；调用方显式传入的 `message_reference` 仍优先。

---

## 七之三、逐气泡引用标记（1.5.12）

七之二修掉的是「每条回复都引用自己」。但那之后引用粒度仍然不对：

**现象**：一次回复被 Waifu 拆成多个气泡时，几个气泡**全部**带上引用框；
把开关关掉，又一个都不带——中间没有「这一句引用、下一句不引用」的余地。

**根因**：引用粒度是「一次模型回复」，用户看到的却是「多个气泡」。
模型端一次决定只能落到整段回复上，无法按气泡表达。

**做法**：把决定权下移到气泡，模型标注、程序执行。

模型在**每个气泡开头**必须写标记：

| 标记 | 含义 |
|---|---|
| `[[quote]]` | 引用用户本条消息 |
| `[[quote:ref]]` | 引用用户引用的那条消息 |
| `[[quote:no]]` | 不引用 |

规则写进模型上下文（`[引用规则]` 段），要求每条必写、不能留空；
**没写标记的气泡按不引用处理**。标记由程序剥离，用户看不到。

```ts
// messages.ts: 每个气泡各自决定，取用后重置
takeQuote(): QuoteTarget { const decided = this.quote; this.quote = "none"; return decided; }

// service.ts: 开关关闭时标记仍被消费，但不生效
const marked = rendered.takeQuote();
const decided = config.allowQuote ? marked : "none";
```

**实现要点**：

| 位置 | 处理 |
|---|---|
| `ReplyTextStream.push()` | 解析并剥离标记；标记被切成两半时暂存前缀，等下一片拼接后再判定 |
| `ReplyTextStream.takeQuote()` | 每气泡重置为 `none`，不延续上一个气泡的选择 |
| `service.ts` 上下文 | `allowQuote` 为 false 时整段 `[引用规则]` 不注入；`quotePrompt` 非空则追加其后 |
| `service.ts` 发送段 | 开关关闭时消费标记但强制 `"none"`，避免残留影响下一气泡 |

**开关与提示词**：

- `AutoReplyConfig.allowQuote`（默认 `true`）、`quotePrompt`（默认 `""`）
- 设置页「允许引用回复」开关，打开时条件渲染「引用附加提示词（可选）」
- `qqbot_add_bot` / `qqbot_update_bot` 的 JSON schema 补 `allow_quote` / `quote_prompt`
  —— schema 缺这两个参数时工具层直接丢弃，是「关闭引用存不住」的真正原因

## 七之四、面板主动发送与用户标签（1.5.14）

**需求**：不想手打调用工具，要像正常操控 QQ 那样在面板里发消息；并且让模型知道哪句是用户借机器人的嘴说的。

**旧限制**：`channel.v1` 只有 `reply`，必须先有一条入站消息的 key。所以面板只能回复，不能主动开话题。

**做法**：

| 项 | 实现 |
|---|---|
| 主动发送 | 新增 `send`，支持 `conversationKey` 或 `scene`+`target` 两种寻址 |
| 选号 | 会话键走会话所属账号；openid 按归属反查；两者都不会用错 token |
| 回显 | 响应带 `sentBy`，调用方能确认是哪个机器人发的 |
| 引用 | 面板显式传 `message_reference`（用消息自己的 `messageId`） |
| 用户标签 | `as_user: true` → 只写 AI 聊天，QQ 正文一字不改 |

**标签为什么必须只进模型**：

面板是“用户借机器人的嘴说话”。如果标签漏到 QQ，对方会看到一行莫名其妙的标记；
如果完全不标，模型会把自己的回声当成角色的发言，然后接着自己夸自己。
两个通道必须分开：QQ 收原文，AI 聊天收带标记的记录。

```ts
// 发给 QQ：白名单复制，as_user 根本进不去
const body = this.messageBody(params);

// 只给模型看：record_only，不触发回复
await Tools.Chat.sendMessage({ ..., turn: { kind: "record_only" } });
```

**面板形态**：输入框 + 引用条 + 表情/附件/发送 + “发到其他目标”。
表情面板分两栏：模型表情包（Waifu 情绪库）与我的表情包（共享目录，可导入/删除/多选）。

---

## 八、正确的多机器人调用顺序

```text
1. qqbot_bots                 → 取得目标机器人的 bot_id（不是 AppID）
2. qqbot_sessions { bot_id }  → 取得该机器人自己的 openid
3. qqbot_send_* { bot_id, openid, content }
```

**不要省略 `bot_id`**：省略后会落到「第一个启用监听的机器人」，也就是最容易出错的情况。
1.5.3 起虽然支持按会话归属自动反查，但只对「该 openid 已被某个机器人收到过」有效。

**取 openid 的三种方式**：

| 方式 | 适用 |
|---|---|
| `qqbot_sessions` | 读持久化会话表，不受消费影响，**优先用** |
| `qqbot_receive_events { bot_id, consume: false }` | 读未消费的入站事件；`consume` 默认 true，会消费掉让 openid 滑走 |
| 事件里的 `replyHint` | 被动回复当场可用，之后失效 |

---

## 九、测试

全部为 Node 直跑、模拟宿主、无真实凭据。

| 文件 | 覆盖 |
|---|---|
| `migration.test.js` | 旧配置迁移 / 已有 bots 优先 / 全新安装不造数据 |
| `multibot.test.js` | 双 Bot 隔离 / 重复 AppID 拒绝 / 按 Bot 停止与删除 / 空配置可用 / 各自开 Gateway |
| `connector.test.js` | accounts 列表 / 按 accountId 读状态与切换回复 / 裸 start 即开回复 / ack 不串账号 |
| `sendroute.test.js` | 发送按归属选号 / 显式 bot_id 优先 / 未知目标回退 / 媒体同规则 / 11255 提示含 appId |
| `conversations.test.js` | 跨账号会话聚合 / 显式 accountId 收窄 / 回复用归属账号的 token |
| `credential.test.js` | 拒绝的 secret 仍落盘 / 错误信息含 QQ 原因与错误码 / 后续编辑保留凭据 |
| `persist.test.js` | 模拟「只有顶层赋值才调度写入」的宿主，验证三种嵌套编辑都落盘、重启后仍在 |
| `sessions.test.js` | 会话枚举 / 按 bot 过滤 / 未知 bot_id 拒绝 / 304076 文案 / 11255 两分支 / 成功回显 sentBy |
| `reference.test.js` | 标记解析与剥离 / 无标记默认不引用 / 跨分片标记 / 每气泡重置 / 连接器跟随 `ref_msg_idx` / 开关关闭时标记不生效 / 开关与提示词落盘（11 条断言） |
| `manual.test.js` | 主动发送两种寻址 / 引用指定消息 / 媒体先传后发 / 空内容与未知会话拒绝 / **标签不外泄到 QQ** / **标签进 AI 聊天**（11 条） |
| `realconfig.test.js` | 真实配置迁移校验（需自行传入路径，手动运行） |

---

## 十、版本与发布

| 版本 | 内容 |
|---|---|
| v1.0.0 | `qqbot-1.5.0` + `connector_hub-1.2.2` |
| v1.0.1 | `qqbot-1.5.1`（`manage start` 落盘） |
| v1.0.2 | `qqbot-1.5.2`（`bot_update` 补 flush） |
| v1.0.3 | `qqbot-1.5.3`（发送按归属选号） |
| v1.0.4 | `qqbot-1.5.4` + `connector_hub-1.2.3`（会话聚合 / 在线数） |
| v1.0.5 | `qqbot-1.5.5`（凭据先落盘再验证 / 鉴权错误透传） |
| v1.0.6 | `qqbot-1.5.6`（嵌套编辑落盘） |
| v1.0.8 | `qqbot-1.5.7` + `1.5.8`（会话枚举 / 报错文案 / 使用规范） |
| v1.0.9 | `qqbot-1.5.9`（sentBy） |
| v1.0.10 | `qqbot-1.5.10`（回复不再无条件引用） |
| v1.0.12 | `qqbot-1.5.13`（逐气泡引用标记 / 引用开关与提示词） |
| v1.0.13 | `qqbot-1.5.14` + `connector_hub-1.2.4`（面板主动发送 / 表情包 / 用户标签） |
| v1.0.14 | `connector_hub-1.2.5`（表情包路径 / 主动发送不再误用过期 msg_id） |
| v1.0.15 | `connector_hub-1.2.6`（会话重命名 / 可点选发送目标） |
| v1.0.16 | `qqbot-1.5.15` + `connector_hub-1.2.7`（群聊 @ 成员） |
| v1.0.17 | `qqbot-1.5.16` + `connector_hub-1.2.8`（修成员列表为空 / markdown 摘要） |
| v1.0.18 | `connector_hub-1.2.9`（修历史投影丢失 authorId） |
| v1.0.19 | `qqbot-1.5.17` + `connector_hub-1.2.10`（成员名单不再被出站消息挤掉） |

> 每个补丁版本单独建 Release，不往已发布的 Release 里追加资产。
> v1.0.11 跳号：1.5.11 是废弃的「模型主动调工具」方案，未发行，发行号一并跳过以免混淆。

---

## 十一、已知限制

| 项 | 说明 |
|---|---|
| 主动消息权限 | 群主动消息需 QQ 开放平台单独授予，未授予时报 `40034105`，插件层无法绕过 |
| 无会话不可发 | 机器人与目标用户/群尚无会话时无法主动发送，需先有入站消息 |
| 回落仍可能 | 目标 openid 从未被任何机器人收到时，`selectByTarget` 仍回退默认机器人；此时 `sentBy` 会显示实际使用的账号 |
| 商店校验 | 设备端包文件名、manifest 版本、Release 资产必须三者一致，否则提交报 `Bad state` |

| v1.0.22 | connector_hub 1.2.12（QQ 专属隔离） |
| v1.0.23 | qqbot-1.5.18 + connector_hub-1.2.13（表情包删除加固 / 账号绑定 / 飞书发送限制） |
| v1.0.24 | connector_hub-1.2.14（修 1.2.13 的跨渠道引用 / 账号推导 / 成员面板 / 文件名点号） |
| v1.0.25 | connector_hub-1.2.15（显式目标与引用回复都透传并校验账号） |
