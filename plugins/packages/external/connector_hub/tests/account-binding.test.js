/* Verifies QQ sends carry and validate the selected bot identity. */
const path = require("path");
const assert = require("assert");
const root = path.join(__dirname, "..", "dist");
const key = JSON.stringify(["qq", "app-1", "group", "group-1"]);
const calls = [];
globalThis.Tools = { Storage: { objects: { open: async () => ({ collection: () => ({ async get() { return null; }, async list() { return []; } }), async commit() {} }) } }, Files: { async exists() { return { exists: false }; }, async list() { return { entries: [] }; }, async mkdir() {}, async copy() {}, async deleteFile() {} } };
globalThis.ToolPkg = { getLocalDataDir: () => "/tmp", callDependency: async (pkg, method, payload) => {
  calls.push({ pkg, method, payload });
  if (method !== "channel.v1") return { emojis: {} };
  if (payload.action === "open_chat") return { key, channel: "qq", accountId: "app-1", scene: "group", conversationId: "group-1", title: "群", chatId: null, lastMessageAt: 1 };
  if (payload.action === "accounts") return { accounts: [{ accountId: "app-1", botId: "bot-1", name: "Bot 1" }] };
  if (payload.action === "send") return { response: {}, sentBy: { bot_id: "bot-1", name: "Bot 1", app_id: "app-1" } };
  return {};
} };
globalThis.console = { log() {}, error() {} };
for (const k of Object.keys(require.cache)) delete require.cache[k];
const svc = require(path.join(root, "service.js"));
(async () => {
  const result = await svc.dispatch({ action: "send", channel: "qq", conversationKey: key, accountId: "app-1", bot_id: "bot-1", text: "hello" }, "com.operit.connector_hub");
  assert.strictEqual(result.sentBy.bot_id, "bot-1", "known conversation returns the selected account");
  const explicitCalls = calls.filter(item => item.payload?.action === "send");
  assert.ok(explicitCalls.length > 0, "the send reaches the QQ provider");

  const missing = await svc.dispatch({ action: "send", channel: "qq", scene: "group", target: "group-1", text: "hello" }, "com.operit.connector_hub").then(() => null, error => error.message);
  assert.ok(typeof missing === "string" && missing.includes("选择"), "explicit target without an account is rejected");
  process.stdout.write("ok: known QQ conversations and explicit targets are account-bound\n");
})().catch(error => { process.stderr.write(`FAILED: ${error.message}\n`); process.exit(1); });
