/*
 * Drives the console IPC end to end.
 *
 * The unit test for rosterOf passed while the real panel showed nothing: history()
 * projects each message onto a fixed field list, so authorId was dropped before the
 * roster ever saw it. Only a test through consoleRequest catches that.
 */
const path = require("path");
const assert = require("assert");

const root = path.join(__dirname, "..", "dist");
const say = message => process.stdout.write(`${message}\n`);

const CONVERSATION_KEY = JSON.stringify(["qq", "1906482959", "group", "976FA7CA0A5DDBB1558BD05F479DBD70"]);
const historyPayload = {
  conversation: { key: CONVERSATION_KEY, channel: "qq", accountId: "1906482959", scene: "group",
    conversationId: "976FA7CA0A5DDBB1558BD05F479DBD70", title: "t", chatId: null, lastMessageAt: 1 },
  truncated: false,
  messages: [
    { messageId: "m1", authorId: "61F959DF8AFE78079E0DBC79CA4D6C8A", authorName: "\u2060\u200b", text: "hi", timestamp: "1", receivedAt: 100 },
    { messageId: "m2", authorId: "590DEEA5B174C86818B5D295B3BADCDC", authorName: "克劳德大小姐", text: "yo", timestamp: "1", receivedAt: 200 },
    { messageId: "m3", authorId: "bot", authorName: "机器人", text: "sent", timestamp: "1", receivedAt: 300, direction: "outgoing" },
  ],
};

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
globalThis.ToolPkg = { getLocalDataDir: () => "/tmp", callDependency: async (pkg, method, payload) => {
  if (method === "channel.v1") {
    if (payload.action === "history") return historyPayload;
    if (payload.action === "open_chat") return historyPayload.conversation;
    return { conversations: [] };
  }
  if (method === "settings.get") return { emojis: {} };
  return [];
} };
globalThis.console = { log() {}, error() {} };
for (const key of Object.keys(require.cache)) delete require.cache[key];
const svc = require(path.join(root, "service.js"));

(async () => {
  const result = await svc.consoleRequest({ action: "members", channel: "qq", conversationKey: CONVERSATION_KEY });
  assert.ok(Array.isArray(result.members), "members is a list");
  assert.strictEqual(result.members.length, 2, "both speaking members are listed, the bot is not");
  const names = result.members.map(m => m.name).sort();
  assert.deepStrictEqual(names, ["克劳德大小姐", "成员 …CA4D6C8A"].sort(), "a zero-width nickname falls back to a readable label");
  assert.ok(result.members.every(m => typeof m.id === "string" && m.id !== ""), "every member carries the id needed to mention it");
  say("ok: the console roster keeps authorId through the history projection");

  say("\nall members-ipc checks passed");
  process.exit(0);
})().catch(error => { say("FAILED: " + error.message); process.exit(1); });
