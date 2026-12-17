/*
 * A QQ send must speak as the account that owns the conversation.
 *
 * The market review caught that omitting accountId skipped validation entirely and a
 * lone bot_id was never checked against the conversation owner. Sending with another
 * account's token makes QQ answer 11255 while the console reports success.
 */
const path = require("path");
const assert = require("assert");

const root = path.join(__dirname, "..", "dist");
const say = message => process.stdout.write(`${message}\n`);

const KEY = JSON.stringify(["qq", "app-1", "group", "group-1"]);
const CONVERSATION = { key: KEY, channel: "qq", accountId: "app-1", scene: "group",
  conversationId: "group-1", title: "群", chatId: null, lastMessageAt: 1 };
const ACCOUNTS = [{ accountId: "app-1", botId: "bot-1", name: "Bot 1" },
  { accountId: "app-2", botId: "bot-2", name: "Bot 2" }];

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
  if (payload.action === "history") return { conversation: CONVERSATION, messages: [], truncated: false };
  if (payload.action === "send") { sent = payload; return { response: {}, sentBy: { bot_id: "bot-1", name: "Bot 1", app_id: "app-1" } }; }
  return {};
} };
globalThis.console = { log() {}, error() {} };
for (const key of Object.keys(require.cache)) delete require.cache[key];
const svc = require(path.join(root, "service.js"));

const attempt = payload => svc.dispatch({ action: "send", channel: "qq", ...payload }, "com.operit.connector_hub")
  .then(() => null, error => error.message);

(async () => {
  // Omitting the selector must still derive the account from the conversation.
  sent = null;
  await svc.dispatch({ action: "send", channel: "qq", conversationKey: KEY, text: "hi" }, "com.operit.connector_hub");
  assert.strictEqual(sent.accountId, "app-1", "the conversation's own account is used when the console omits it");
  say("ok: the sending account is derived from the conversation");

  // A lone bot_id that belongs to another account must be refused.
  const wrongBot = await attempt({ conversationKey: KEY, bot_id: "bot-2", text: "hi" });
  assert.ok(typeof wrongBot === "string" && wrongBot.includes("不匹配"), "a foreign bot id is rejected");
  say("ok: a bot id that does not match the conversation is rejected");

  // A mismatched appId is refused too.
  const wrongApp = await attempt({ conversationKey: KEY, accountId: "app-2", bot_id: "bot-2", text: "hi" });
  assert.ok(typeof wrongApp === "string" && wrongApp.includes("不匹配"), "a foreign appId is rejected");
  say("ok: an appId from another account is rejected");

  // A matching pair still goes through.
  sent = null;
  await svc.dispatch({ action: "send", channel: "qq", conversationKey: KEY, accountId: "app-1", bot_id: "bot-1", text: "hi" },
    "com.operit.connector_hub");
  assert.strictEqual(sent.bot_id, "bot-1", "the selected bot id is forwarded");
  assert.strictEqual(sent.accountId, "app-1", "the account is forwarded");
  say("ok: a matching account and bot id are forwarded");

  say("\nall conversation-account checks passed");
  process.exit(0);
})().catch(error => { say("FAILED: " + error.message); process.exit(1); });
