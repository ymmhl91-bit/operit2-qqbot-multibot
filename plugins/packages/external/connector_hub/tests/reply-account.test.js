/*
 * Every QQ send must carry the account it was validated against, and a quote reply
 * must check the operator's account choice instead of dropping it.
 *
 * The market review caught both: the explicit-target path validated accountId and then
 * never forwarded it, and console_reply discarded accountId/bot_id entirely. Both would
 * let the provider fall back to its default bot, or let a request name a different bot
 * than the conversation it quotes.
 */
const path = require("path");
const assert = require("assert");

const root = path.join(__dirname, "..", "dist");
const say = message => process.stdout.write(`${message}\n`);

const KEY = JSON.stringify(["qq", "app-1", "group", "group-1"]);
const CONVERSATION = { key: KEY, channel: "qq", accountId: "app-1", scene: "group",
  conversationId: "group-1", title: "群", chatId: null, lastMessageAt: 1 };
// A QQ reply key is colon-joined and percent-encoded, not JSON.
const REPLY_KEY = ["qq", "app-1", "group", "group-1", "msg-1"].map(encodeURIComponent).join(":");
// The provider exposes only appId here on purpose: the review's case is a dependency
// that does not report an internal bot id, so forwarding accountId is the only signal.
const ACCOUNTS = [{ accountId: "app-1", name: "Bot 1" }, { accountId: "app-2", name: "Bot 2" }];

let sent = null;
const store = new Map();
const rows = n => { if (!store.has(n)) store.set(n, new Map()); return store.get(n); };
const collection = n => ({
  async list() { return [...rows(n).entries()].map(([key, value]) => ({ key, value })); },
  async get(k) { const v = rows(n).get(k); return v === undefined ? null : { key: k, value: v, version: "1" }; },
  async put(k, v) { rows(n).set(k, v); return { version: "1" }; },
});

globalThis.Tools = {
  Storage: { objects: { open: async () => ({ collection, async commit(m) { for (const i of m ?? []) { if (i.op === "put") rows(i.collection).set(i.key, i.value); } return { version: "1" }; } }) } },
  Files: { async exists() { return { exists: false }; }, async list() { return { entries: [] }; }, async mkdir() {}, async copy() {}, async deleteFile() {} },
};
globalThis.ToolPkg = { getLocalDataDir: () => "/tmp", callDependency: async (pkg, method, payload) => {
  if (method !== "channel.v1") return { emojis: {} };
  if (payload.action === "open_chat") return CONVERSATION;
  if (payload.action === "accounts") return { accounts: ACCOUNTS };
  // history() rebuilds replyKey from the conversation, so one real message is enough
  // to make REPLY_KEY a known reply target.
  if (payload.action === "history") return { conversation: CONVERSATION, truncated: false,
    messages: [{ messageId: "msg-1", authorName: "x", text: "hi", timestamp: "1", receivedAt: 1 }] };
  if (payload.action === "send" || payload.action === "reply") {
    sent = payload;
    return { response: {}, sentBy: { name: "Bot 1", app_id: "app-1" } };
  }
  return {};
} };
globalThis.console = { log() {}, error() {} };
for (const key of Object.keys(require.cache)) delete require.cache[key];
const svc = require(path.join(root, "service.js"));

// console_reply is a console-only action: it is handled by consoleRequest, while a
// plain reply/send goes through dispatch.
const attempt = payload => (payload.action === "console_reply" ? svc.consoleRequest(payload) : svc.dispatch(payload, "com.operit.connector_hub"))
  .then(() => null, error => error.message);
const run = payload => (payload.action === "console_reply" ? svc.consoleRequest(payload) : svc.dispatch(payload, "com.operit.connector_hub"));

(async () => {
  // 1. An explicit target must forward the validated account even without a bot id.
  sent = null;
  await svc.dispatch({ action: "send", channel: "qq", scene: "group", target: "group-9",
    accountId: "app-2", text: "hi" }, "com.operit.connector_hub");
  assert.strictEqual(sent.accountId, "app-2", "the validated accountId reaches the provider");
  assert.strictEqual(sent.bot_id, undefined, "no bot id is invented when the provider reports none");
  say("ok: an explicit target forwards the validated accountId");

  // 2. A conversation send derives and forwards the owning account.
  sent = null;
  await svc.dispatch({ action: "send", channel: "qq", conversationKey: KEY, text: "hi" }, "com.operit.connector_hub");
  assert.strictEqual(sent.accountId, "app-1", "the conversation's account is forwarded");
  say("ok: a conversation send forwards its owning account");

  // 3. A quote reply must reject an account that does not own the conversation.
  const foreignReply = await attempt({ action: "console_reply", channel: "qq", conversationKey: KEY,
    key: REPLY_KEY, accountId: "app-2", text: "hi" });
  assert.ok(typeof foreignReply === "string" && foreignReply.includes("不匹配"),
    `a quote reply naming another account is rejected (got: ${foreignReply})`);
  say("ok: a quote reply rejects a foreign account");

  // 4. A matching quote reply is forwarded with the account.
  sent = null;
  await run({ action: "console_reply", channel: "qq", conversationKey: KEY,
    key: REPLY_KEY, accountId: "app-1", text: "hi" });
  assert.strictEqual(sent.accountId, "app-1", "the reply carries its owning account");
  say("ok: a quote reply forwards its owning account");

  // 5. A reply naming a foreign bot id is rejected as well.
  // This provider reports no internal bot id, so a supplied one cannot be confirmed and
  // must be refused rather than forwarded unverified.
  const foreignBot = await attempt({ action: "console_reply", channel: "qq", conversationKey: KEY,
    key: REPLY_KEY, bot_id: "bot-2", text: "hi" });
  assert.ok(typeof foreignBot === "string" && foreignBot.includes("标识"),
    `a quote reply naming an unverifiable bot id is rejected (got: ${foreignBot})`);
  say("ok: a quote reply rejects a bot id the provider cannot confirm");

  say("\nall reply-account checks passed");
  process.exit(0);
})().catch(error => { say("FAILED: " + error.message); process.exit(1); });
