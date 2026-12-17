/*
 * QQ-only features must not leak into wechat or feishu.
 *
 * The market review caught three regressions of exactly this kind: a proactive
 * send path, a default conversation title, and an openid send panel were all
 * applied to every channel. These assertions pin each one to QQ.
 */
const path = require("path");
const assert = require("assert");

const root = path.join(__dirname, "..", "dist");
const say = message => process.stdout.write(`${message}\n`);

const store = new Map();
const rows = n => { if (!store.has(n)) store.set(n, new Map()); return store.get(n); };
const collection = n => ({
  async list() { return [...rows(n).entries()].map(([key, value]) => ({ key, value })); },
  async get(k) { const v = rows(n).get(k); return v === undefined ? null : { key: k, value: v, version: "1" }; },
  async put(k, v) { rows(n).set(k, v); return { version: "1" }; },
});

globalThis.Tools = {
  Storage: { objects: { open: async () => ({ collection, async commit(m) { for (const i of m ?? []) { if (i.op === "put") rows(i.collection).set(i.key, i.value); } return { version: "1" }; } }) } },
  Files: { async exists() { return { exists: false }; }, async list() { return { entries: [] }; }, async mkdir() { return {}; }, async copy() { return {}; }, async deleteFile() { return {}; } },
};

// Each provider reports its own title; the hub must not overwrite them.
const conversations = {
  qq: [{ key: JSON.stringify(["qq", "1", "group", "g"]), channel: "qq", accountId: "1", scene: "group", conversationId: "g", title: "QQ 群聊 g", chatId: null, lastMessageAt: 3 }],
  wechat: [{ key: JSON.stringify(["wechat", "1", "c2c", "wx"]), channel: "wechat", accountId: "1", scene: "c2c", conversationId: "wx", title: "老王", chatId: null, lastMessageAt: 2 }],
  feishu: [{ key: JSON.stringify(["feishu", "1", "group", "fs"]), channel: "feishu", accountId: "1", scene: "group", conversationId: "fs", title: "研发群", chatId: null, lastMessageAt: 1 }],
};

const providerChannel = pkg => pkg === "com.operit.wechat_bot" ? "wechat" : pkg === "com.operit.feishu_bot" ? "feishu" : "qq";

globalThis.ToolPkg = { getLocalDataDir: () => "/tmp", callDependency: async (pkg, method, payload) => {
  if (method !== "channel.v1") return method === "settings.get" ? { emojis: {} } : [];
  const channel = providerChannel(pkg);
  if (payload.action === "status") return { channel, service: "ready", capture: true, conversationIds: null, channelOnlyWhenNoAuto: false };
  if (payload.action === "accounts") return { accounts: [] };
  if (payload.action === "conversations") return { conversations: conversations[channel] ?? [] };
  if (payload.action === "history") return { conversation: (conversations[channel] ?? [])[0], messages: [], truncated: false };
  return {};
} };
globalThis.console = { log() {}, error() {} };
for (const key of Object.keys(require.cache)) delete require.cache[key];
const svc = require(path.join(root, "service.js"));

(async () => {
  const dash = await svc.consoleRequest({ action: "dashboard" });
  const titleOf = channel => dash.conversations.find(item => item.channel === channel)?.title;

  // A wechat contact name and a feishu group name are user-visible identities.
  assert.strictEqual(titleOf("wechat"), "老王", "a wechat conversation keeps its own title");
  assert.strictEqual(titleOf("feishu"), "研发群", "a feishu conversation keeps its own title");
  say("ok: only QQ conversations get the generated default title");

  // The proactive send is QQ-only; the other channels must still be refused.
  const wechatSend = await svc.dispatch({ action: "send", channel: "wechat", conversationKey: conversations.wechat[0].key, text: "hi" }, "com.operit.connector_hub")
    .then(() => null, error => error.message);
  assert.ok(typeof wechatSend === "string" && wechatSend.includes("回复"), "wechat still requires a reply target");
  say("ok: wechat keeps the passive-only send rule");

  // Console-only QQ capabilities must be rejected at the service boundary, not
  // merely hidden by the UI. A caller cannot smuggle a WeChat key into aliases,
  // stickers, or member discovery.
  for (const request of [
    { action: "stickers", channel: "wechat", conversationKey: "wx" },
    { action: "sticker_import", channel: "feishu", conversationKey: "fs", paths: ["/tmp/a.gif"] },
    { action: "sticker_delete", channel: "wechat", conversationKey: "wx", paths: ["/tmp/a.gif"] },
    { action: "rename", channel: "feishu", conversationKey: "fs", label: "恶意改名" },
    { action: "members", channel: "wechat", conversationKey: "wx" },
  ]) {
    const message = await svc.consoleRequest(request).then(() => "accepted", error => error.message);
    assert.ok(message.includes("仅适用于 QQ"), `${request.action} must be QQ-only`);
  }
  say("ok: QQ-only console operations are guarded by the service");

  // Feishu has no proactive path in the connector hub anymore.
  const feishuSend = await svc.dispatch({ action: "send", channel: "feishu", text: "hi" }, "com.operit.connector_hub")
    .then(() => null, error => error.message);
  assert.ok(typeof feishuSend === "string" && feishuSend.includes("回复"), "feishu cannot proactively send");
  say("ok: feishu remains reply-only");

  say("\nall channel-scope checks passed");
  process.exit(0);
})().catch(error => { say("FAILED: " + error.message); process.exit(1); });
