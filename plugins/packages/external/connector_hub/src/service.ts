import { CHANNELS, PACKAGE, type Channel, type Connector, type ConnectorAccount, type ChannelStatus, type Dashboard, type History,
  type HistoryMessage, type Media, type Message, type Request, type Responses, type RouteRequest, type SendFields, type Conversation } from "./api.js";
import type { Storage } from "../../../../types/storage.js";
import { deleteStickers, importStickers, listStickers, STICKER_DIR, STICKER_DISPLAY_DIR } from "./stickers.js";
import { defaultLabel, readAliases, writeAlias } from "./aliases.js";
import { rosterOf, type GroupMember } from "./members.js";

export const IPC = "connector-hub.console";
const providers: Record<Channel, string> = { qq: "com.operit.qqbot_bundle", wechat: "com.operit.wechat_bot", feishu: "com.operit.feishu_bot" };
const labels = { qq: "QQ Bot", wechat: "微信 Bot", feishu: "飞书 Bot" };
const maintenance = "com.operit.project_maintenance";
const routeActions = new Set(["status", "conversations", "open_chat", "history", "active_context", "subscribe", "peek", "ack", "configure", "reply", "send"]);
export type Manage = { action: "manage"; channel: Channel } & (
  | { command: "start" | "stop" | "test"; autoReply?: boolean; accountId?: string }
  | { command: "group_auto_reply"; enabled: boolean }
  | { command: "connect"; appId: string; appSecret: string }
  | { command: "login_start" | "login_cancel" | "login_status" | "logout" }
  | { command: "login_verify"; code: string }
);
export type ManagementStatus = ChannelStatus & {
  replyActivity?: {
    received: number;
    replied: number;
    failed: number;
    running: boolean;
    directEnabled: boolean;
    groupMode: "off" | "mentioned" | "all";
  };
  login?: { state: string; qrContent: string; expiresAt: number; error: string };
};
export type ConsoleDashboard = Omit<Dashboard, "connectors"> & {
  connectors: (Connector & { status?: ManagementStatus })[];
};
export type ConsoleAttachment = { fileName: string; mimeType: string; contentBase64: string };
/** One emoji bucket: the model's own library or the operator's shared folder. */
export type StickerGroup = { id: string; label: string; kind: "model" | "user"; items: string[] };
type QqConsoleContext = { channel: "qq"; conversationKey: string };
export type ConsoleRequest = Request | Manage | ({ action: "console_reply"; channel: Channel; conversationKey: string; key: string } & SendFields)
  | { action: "attachment"; channel: Channel; conversationKey: string; messageId: string; index: number }
  | ({ action: "stickers" } & QqConsoleContext)
  | ({ action: "sticker_import"; paths: string[] } & QqConsoleContext)
  | ({ action: "sticker_delete"; paths: string[] } & QqConsoleContext)
  | ({ action: "rename"; label: string } & QqConsoleContext)
  | { action: "members"; channel: Channel; conversationKey: string };

async function bot<T>(channel: Channel, payload: object): Promise<T> {
  if (!CHANNELS.includes(channel)) throw Error("未知的外部渠道");
  try { return await ToolPkg.callDependency<object, T>(providers[channel], "channel.v1", payload); }
  catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (/ToolPkg container not found|(?:package|extension owner|public API owner) is disabled|Dependency version mismatch|Public API not found/i.test(message)) {
      throw Error(`${labels[channel]} 未安装、未启用或版本过旧`);
    }
    throw Error(message.replace(/(?:https?|wss):\/\/[^\s"<>]+/g, "[连接地址]").slice(0, 400));
  }
}

async function dashboard(): Promise<Dashboard> {
  const rows = await Promise.all(CHANNELS.map(async channel => {
    try {
      const status = await bot<ChannelStatus>(channel, { action: "status" });
      const connector: Connector = { channel, available: true, status };
      // A channel may host several bot accounts; ask for them without failing the panel.
      try {
        const listed = await bot<{ accounts: ConnectorAccount[] }>(channel, { action: "accounts" });
        if (Array.isArray(listed.accounts) && listed.accounts.length > 0) connector.accounts = listed.accounts;
      } catch { /* older providers do not expose accounts */ }
      try { return { connector, conversations: (await bot<Responses["conversations"]>(channel, { action: "conversations" })).conversations }; }
      catch (error) { connector.issue = String(error instanceof Error ? error.message : error); return { connector, conversations: [] }; }
    } catch (error) {
      return { connector: { channel, available: false, issue: String(error instanceof Error ? error.message : error) }, conversations: [] };
    }
  }));
  const conversations = rows.flatMap(row => row.conversations).sort((a, b) => b.lastMessageAt - a.lastMessageAt);
  // The channel reports a raw openid as the title; show the operator's own name
  // instead, falling back to a shortened id so the list stays readable.
  const aliases = await readAliases();
  return { connectors: rows.map(row => row.connector),
    // The default QQ label is QQ-specific. Applying it to every channel would wipe
    // the titles the wechat and feishu providers already supply.
    conversations: conversations.map(item => ({ ...item,
      title: aliases[item.key] ?? (item.channel === "qq" ? defaultLabel(item.scene, item.conversationId) : item.title) })) };
}

function sanitizedMessage(message: Message): Message {
  const context = message.context ?? {};
  const scene = message.channel === "wechat" ? "c2c" : context.scene;
  let plainText = false;
  const media: { kind: string; name?: string }[] = [];
  if (message.channel === "wechat" && Array.isArray(context.items)) {
    const kinds: Record<number, string> = { 2: "image", 3: "audio", 4: "file", 5: "video" };
    plainText = context.items.every(item => item?.type === 1 && !item.ref_msg);
    for (const item of context.items.slice(0, 20)) {
      const kind = kinds[item?.type]; if (kind) media.push({ kind });
      const quoted = kinds[item?.ref_msg?.message_item?.type]; if (quoted) media.push({ kind: quoted });
    }
  } else if (message.channel === "qq") {
    const raw = context.raw as { attachments?: unknown } | undefined;
    const attachments = (message as Message & { attachments?: { kind?: string; filename?: string }[] }).attachments;
    const keys = new Set(["id", "content", "timestamp", "author", "group_openid", "channel_id", "guild_id", "attachments"]);
    plainText = !!raw && Object.keys(raw).every(key => keys.has(key)) && (!raw.attachments || Array.isArray(raw.attachments) && !raw.attachments.length);
    for (const item of attachments?.slice(0, 20) ?? []) media.push({ kind: item.kind || "file" });
  } else if (message.channel === "feishu" && Array.isArray(context.resources)) {
    for (const item of context.resources.slice(0, 20)) if (typeof item?.kind === "string") media.push({ kind: item.kind, name: typeof item.name === "string" ? item.name.slice(0, 150) : undefined });
    plainText = context.messageType === "text" && !media.length && !context.parentId;
  }
  const { key, channel, accountId, messageId, conversationId, authorId, text, timestamp, autoReplyEnabled } = message;
  return { key, channel, accountId, messageId, conversationId, authorId, text, timestamp, autoReplyEnabled, context: { scene, media, plainText } };
}

function validateSend(channel: Channel, fields: SendFields): void {
  const parts = [fields.text, fields.media, fields.markdown, fields.post, fields.card].filter(part => part !== undefined);
  if (parts.length !== 1) throw Error("每次发送一种内容");
  if (fields.markdown && channel !== "qq" || fields.post && channel !== "feishu" || fields.card && channel === "wechat") throw Error("该渠道不支持这种消息类型");
}

function replyKey(history: History, messageId: string): string {
  const { channel, accountId, scene, conversationId } = history.conversation;
  const base = [channel, accountId, conversationId, messageId];
  if (channel === "feishu") return JSON.stringify(base);
  if (channel === "qq") base.splice(2, 0, scene);
  return base.map(encodeURIComponent).join(":");
}

let legacyDb: Promise<Storage.ObjectDatabase> | undefined;
async function legacyOutgoing(conversationKey: string): Promise<HistoryMessage[]> {
  try {
    const db = await (legacyDb ??= Tools.Storage.objects.open({ path: ToolPkg.getLocalDataDir() + "/outgoing.sqlite" }).catch(error => { legacyDb = undefined; throw error; }));
    return (await db.collection<HistoryMessage[]>("history").get(conversationKey))?.value ?? [];
  } catch { return []; }
}

/**
 * Reads one conversation's history.
 *
 * `inboundOnly` keeps the bot's own sends out of the result. The roster needs this:
 * outgoing messages crowd the newest window, and since they can never be mentioned
 * they used to push real members out of view after a few manual sends.
 */
async function history(channel: Channel, payload: Extract<RouteRequest, { action: "history" }>, inboundOnly = false): Promise<History> {
  const value = await bot<History & { latestInboundId?: string }>(channel, payload);
  if (value.conversation.channel !== channel || value.conversation.key !== payload.conversationKey) throw Error("会话来源不一致");
  const out = inboundOnly ? [] : await legacyOutgoing(payload.conversationKey);
  const rows = [...value.messages.map(({ messageId, authorId, authorName, text, timestamp, receivedAt, media, direction, delivery }) => (
    // authorId must survive: the mention roster keys members by it, and dropping it
    // here made every member invisible to the @-picker even though history had them.
    { messageId, ...(authorId === undefined ? {} : { authorId }), authorName, text, timestamp, receivedAt, media,
      ...(direction === "outgoing" ? { direction, delivery } : { replyKey: replyKey(value, messageId) }) }
  )).filter(row => !inboundOnly || !("direction" in row && row.direction === "outgoing")),
    ...out.filter(item => payload.before === undefined || item.receivedAt < payload.before)].sort((a, b) => a.receivedAt - b.receivedAt);
  const limit = payload.limit ?? 20;
  return { conversation: value.conversation, messages: rows.slice(-limit), truncated: value.truncated || rows.length > limit,
    ...(value.latestInboundId ? { latestReplyKey: replyKey(value, value.latestInboundId) } : {}) };
}

export async function dispatch(payload: Request, caller: string): Promise<unknown> {
  if (!payload || typeof payload !== "object" || !caller) throw Error("无效的连接器请求");
  if (payload.action === "dashboard") return dashboard();
  if (!routeActions.has(payload.action)) throw Error("未知的连接器操作");
  const { channel, ...body } = payload;
  switch (payload.action) {
    case "configure":
      if (caller !== maintenance) throw Error("没有迁移旧版采集设置的权限");
      return bot(channel, { action: "configure", capture: payload.capture, conversationIds: payload.conversationIds, channelOnlyWhenNoAuto: payload.channelOnlyWhenNoAuto });
    case "history": return history(channel, payload);
    case "subscribe": return bot(channel, { action: "subscribe", routes: payload.routes, consumerId: caller });
    case "peek": {
      if (typeof payload.conversationKey !== "string" || !payload.conversationKey) throw Error("缺少会话键");
      const result = await bot<Responses["peek"]>(channel, { action: "peek", conversationKey: payload.conversationKey, limit: payload.limit, consumerId: caller });
      return { messages: result.messages.map(sanitizedMessage) };
    }
    case "ack": return bot(channel, { action: "ack", key: payload.key, consumerId: caller });
    case "reply":
    case "send": {
      validateSend(channel, payload);
      if (channel !== "qq" && (payload.message_reference !== undefined || payload.as_user !== undefined || payload.accountId !== undefined || payload.bot_id !== undefined)) {
        throw Error("引用、用户操作标记和机器人账号绑定仅适用于 QQ");
      }
      // QQ can send without a pending inbound message. Wechat and Feishu are
      // reply-only and must never regain the old proactive composer path.
      if (payload.action === "send" && channel !== "qq") throw Error("此渠道需要回复一条已收到的消息");
      // A QQ send always speaks as one account, and that account is always forwarded:
      // validating it and then dropping it would let the provider fall back to the
      // default bot whenever it does not expose an internal bot id.
      let sendingAccount: string | undefined;
      let botVerified = false;
      if (channel === "qq" && payload.action === "send" && payload.conversationKey === undefined) {
        if (typeof payload.target !== "string" || !payload.target) throw Error("请选择会话或填写发送目标");
        botVerified = await validateQqAccount(payload.accountId, payload.bot_id, true);
        sendingAccount = payload.accountId;
      }
      // A conversation send derives the owner from the conversation itself. The caller
      // may omit the selector, so deriving it here keeps the check from being skipped.
      if (channel === "qq" && payload.action === "send" && payload.conversationKey !== undefined) {
        const conversation = await requireQqConversation(channel, payload.conversationKey);
        if (payload.accountId !== undefined && payload.accountId !== conversation.accountId) throw Error("所选 QQ 账号与会话不匹配");
        sendingAccount = conversation.accountId;
        botVerified = await validateQqAccount(sendingAccount, payload.bot_id, true);
      }
      // A quote reply routes by its reply key, so the account fields are not needed for
      // routing. They must still be checked: an operator could otherwise quote a message
      // in one bot's chat while the request names another bot.
      if (channel === "qq" && payload.action === "reply") {
        const owner = qqAccountOfReplyKey(payload.key);
        if (owner !== null) {
          if (payload.accountId !== undefined && payload.accountId !== owner) throw Error("所选 QQ 账号与会话不匹配");
          if (payload.bot_id !== undefined || payload.accountId !== undefined) botVerified = await validateQqAccount(owner, payload.bot_id, true);
          sendingAccount = owner;
        }
      }
      const { text, media, markdown, post, card, message_reference, as_user, bot_id } = payload;
      const accountId = channel === "qq" ? sendingAccount : undefined;
      const address = payload.action === "reply" ? { key: payload.key } : { conversationKey: payload.conversationKey };
      const result = await bot<{ response: unknown; sentBy?: { bot_id: string; name: string; app_id: string } }>(channel, {
        action: payload.action, ...address, text, media, markdown, post, card,
        ...(message_reference === undefined ? {} : { message_reference }),
        ...(as_user === undefined ? {} : { as_user }),
        // QQ binds the send to one account. Forwarding the appId lets the provider
        // refuse an unknown account instead of falling back to the default bot.
        ...(channel !== "qq" ? {} : { ...(bot_id === undefined || !botVerified ? {} : { bot_id }), ...(accountId === undefined ? {} : { accountId }) }),
        ...(payload.action === "send" && payload.conversationKey === undefined ? { scene: payload.scene, target: payload.target } : {}),
      });
      return { response: null, ...(result?.sentBy === undefined ? {} : { sentBy: result.sentBy }) };
    }
    default: return bot(channel, body);
  }
}

/**
 * Reads the model's own emoji library from the reply plugin.
 *
 * The library is keyed by emotion and holds absolute image paths, so the console can
 * preview the exact files a reply would send. A missing or disabled provider is not
 * an error: the console simply shows no model stickers.
 */
async function modelStickers(): Promise<StickerGroup[]> {
  try {
    const settings = await ToolPkg.callDependency<{ profile: string }, { emojis?: Record<string, string[]> }>(
      "com.operit.waifu", "settings.get", { profile: "default" });
    const emojis = settings?.emojis ?? {};
    return Object.entries(emojis).filter(([, items]) => Array.isArray(items) && items.length > 0)
      .map(([id, items]) => ({ id: `model:${id}`, label: id, kind: "model" as const, items: items.slice(0, 200) }));
  } catch { return []; }
}

/** Reads both sticker sources in one pass for the console picker. */
async function stickerGroups(): Promise<{ dir: string; groups: StickerGroup[] }> {
  const [model, user] = await Promise.all([modelStickers(), listStickers()]);
  const groups: StickerGroup[] = [...model];
  if (user.length > 0) groups.push({ id: "user:all", label: "我的表情包", kind: "user", items: user });
  else groups.push({ id: "user:all", label: "我的表情包", kind: "user", items: [] });
  // The console shows the user-facing path, not the internal virtual mount.
  return { dir: STICKER_DISPLAY_DIR, groups };
}

/**
 * Reads the account that owns a QQ reply key.
 *
 * `replyKey()` builds QQ keys as `channel:accountId:scene:conversationId:messageId`
 * with each part percent-encoded, so the owning appId is available without another
 * round trip to the provider.
 */
function qqAccountOfReplyKey(key: unknown): string | null {
  if (typeof key !== "string" || key === "") return null;
  const parts = key.split(":");
  if (parts.length < 5 || parts[0] !== "qq") return null;
  try { const account = decodeURIComponent(parts[1]!); return account === "" ? null : account; }
  catch { return null; }
}

async function requireQqConversation(channel: Channel, conversationKey: string, scene?: "c2c" | "group") {
  if (channel !== "qq") throw Error("此操作仅适用于 QQ 会话");
  if (typeof conversationKey !== "string" || conversationKey === "") throw Error("缺少 QQ 会话键");
  const conversation = await bot<Conversation>("qq", { action: "open_chat", conversationKey });
  if (!conversation || conversation.channel !== "qq" || conversation.key !== conversationKey) throw Error("QQ 会话来源不一致");
  if (scene !== undefined && conversation.scene !== scene) throw Error(scene === "group" ? "@ 成员仅适用于 QQ 群聊" : "无效的 QQ 会话场景");
  return conversation;
}

/**
 * Verifies the console's account choice against the accounts the QQ provider reports.
 *
 * An older provider does not report an internal bot id, so that field is optional;
 * the appId must always exist, and when both sides carry a bot id they must agree.
 * Never fall back to a default account: sending with the wrong token makes QQ answer
 * 11255 and the operator sees a silent failure.
 */
async function validateQqAccount(accountId: unknown, botId: unknown, required: boolean): Promise<boolean> {
  if (typeof accountId !== "string" || accountId.trim() === "") {
    if (required) throw Error("请选择一个 QQ 机器人账号后再发送");
    return false;
  }
  const listed = await bot<{ accounts: Array<{ accountId: string; botId?: string }> }>("qq", { action: "accounts" });
  const match = listed.accounts?.find(item => item.accountId === accountId);
  if (!match) throw Error("所选 QQ 机器人账号不存在");
  if (typeof botId !== "string" || botId === "") return false;
  // A supplied bot id must be confirmable. A provider that reports none cannot prove the
  // id belongs to this account, and forwarding it unverified could route the message to
  // another bot, so the request is refused instead.
  if (match.botId === undefined) throw Error("所选 QQ 机器人账号标识无法校验");
  if (match.botId !== botId) throw Error("所选 QQ 机器人账号标识不匹配");
  return true;
}

export async function consoleRequest(payload: ConsoleRequest): Promise<unknown> {
  if (payload.action === "stickers") { await requireQqConversation(payload.channel, payload.conversationKey); return stickerGroups(); }
  if (payload.action === "sticker_import") {
    await requireQqConversation(payload.channel, payload.conversationKey);
    if (!Array.isArray(payload.paths) || payload.paths.length === 0) throw Error("请选择要导入的图片");
    const saved = await importStickers(payload.paths.slice(0, 50));
    if (saved.length === 0) throw Error("没有可导入的图片（支持 gif / png / jpg / webp）");
    return { saved, ...(await stickerGroups()) };
  }
  if (payload.action === "sticker_delete") {
    await requireQqConversation(payload.channel, payload.conversationKey);
    if (!Array.isArray(payload.paths) || payload.paths.length === 0) throw Error("请选择要删除的表情包");
    const removed = await deleteStickers(payload.paths.slice(0, 200));
    return { removed, ...(await stickerGroups()) };
  }
  if (payload.action === "members") {
    await requireQqConversation(payload.channel, payload.conversationKey, "group");
    // The roster comes from stored history: QQ exposes no member-list endpoint.
    // Ask the channel for inbound only. Filtering after the fact would still let the
    // bot's own sends fill the window and hide the real speakers.
    const existing = await history(payload.channel, { action: "history", channel: payload.channel, conversationKey: payload.conversationKey, limit: 50, inboundOnly: true }, true);
    return { members: rosterOf(existing, payload.channel) };
  }
  if (payload.action === "rename") {
    await requireQqConversation(payload.channel, payload.conversationKey);
    const aliases = await writeAlias(payload.conversationKey, typeof payload.label === "string" ? payload.label : "");
    return { aliases };
  }
  if (payload.action === "attachment") {
    const { channel, ...request } = payload;
    const result = await bot<ConsoleAttachment>(channel, request).catch(() => { throw Error("无法读取附件，可能已过期、权限不足或超过 8 MiB"); });
    const { fileName, mimeType, contentBase64 } = result;
    if (typeof contentBase64 !== "string" || !contentBase64 || contentBase64.length > Math.ceil((8 * 1024 * 1024) / 3) * 4) throw Error("附件内容无效或超过 8 MiB");
    return {fileName: typeof fileName === "string" ? fileName.split(/[\\/]/).pop()!.replace(/[\u0000-\u001f\u007f:]/g, "_").slice(0,150) : "附件",
      mimeType: typeof mimeType === "string" && /^[\w.+-]+\/[\w.+-]+$/.test(mimeType) ? mimeType : "application/octet-stream", contentBase64};
  }
  if (payload.action === "manage") {
    const { channel, ...command } = payload;
    if (command.command === "group_auto_reply" && channel !== "feishu") throw Error("此设置仅适用于飞书");
    return bot<ManagementStatus>(channel, command);
  }
  if (payload.action === "console_reply") {
    const { conversationKey, key, channel, text, media, message_reference, as_user, accountId, bot_id } = payload;
    if (channel !== "qq" && (message_reference !== undefined || as_user !== undefined || accountId !== undefined || bot_id !== undefined)) {
      throw Error("引用、用户操作标记和机器人账号绑定仅适用于 QQ");
    }
    const existing = await history(channel, { action: "history", channel, conversationKey, limit: 50 });
    if (!key || existing.latestReplyKey !== key && !existing.messages.some(item => item.replyKey === key)) throw Error("该消息不在近期会话记录内，请刷新后再试");
    // The reply key alone decides which bot answers, so a request naming another
    // account would still send. Check the operator's choice against the conversation
    // owner here and forward it, instead of silently dropping the fields.
    let ownerAccount = accountId;
    let replyBotVerified = false;
    if (channel === "qq") {
      const owner = existing.conversation.accountId;
      if (accountId !== undefined && accountId !== owner) throw Error("所选 QQ 账号与会话不匹配");
      ownerAccount = owner;
      replyBotVerified = await validateQqAccount(owner, bot_id, true);
    }
    return dispatch({ action: "reply", channel, key, text, media,
      ...(message_reference === undefined ? {} : { message_reference }),
      ...(as_user === undefined ? {} : { as_user }),
      ...(ownerAccount === undefined ? {} : { accountId: ownerAccount }),
      ...(bot_id === undefined || !replyBotVerified ? {} : { bot_id }) }, PACKAGE);
  }
  return dispatch(payload, PACKAGE);
}
