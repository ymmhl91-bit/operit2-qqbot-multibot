/*
 * A member must stay mentionable after the bot sends a lot.
 *
 * history() merges the bot's own sends into the newest window. Since an outgoing
 * message can never be a mention target, a burst of manual sends used to push every
 * real member out of the 50-row window and empty the roster.
 */
const path = require("path");
const assert = require("assert");

const root = path.join(__dirname, "..", "dist");
const say = message => process.stdout.write(`${message}\n`);

const KEY = JSON.stringify(["qq", "1906482959", "group", "976FA7CA0A5DDBB1558BD05F479DBD70"]);

// Two real members, then 60 outgoing sends that would fill a 50-row window.
const inbound = [
  { messageId: "i1", authorId: "1613902757768ABABDD3", authorName: "嘉", text: "hi", timestamp: "1", receivedAt: 100 },
  { messageId: "i2", authorId: "590DEEA5B174C86818B5D295B3BADCDC", authorName: "克劳德大小姐", text: "yo", timestamp: "1", receivedAt: 200 },
];
const outgoing = Array.from({ length: 60 }, (_, i) => ({
  messageId: `o${i}`, authorId: "", authorName: "机器人", text: "sent", timestamp: "1",
  receivedAt: 1000 + i, direction: "outgoing", delivery: "accepted",
}));

const store = new Map();
const rows = n => { if (!store.has(n)) store.set(n, new Map()); return store.get(n); };
const collection = n => ({
  async list() { return [...rows(n).entries()].map(([key, value]) => ({ key, value })); },
  async get(k) { const v = rows(n).get(k); return v === undefined ? null : { key: k, value: v, version: "1" }; },
  async put(k, v) { rows(n).set(k, v); return { version: "1" }; },
});

let asked = null;
globalThis.Tools = {
  Storage: { objects: { open: async () => ({ collection, async commit(m) { for (const i of m ?? []) { if (i.op === "put") rows(i.collection).set(i.key, i.value); } return { version: "1" }; } }) } },
  Files: { async exists() { return { exists: false }; }, async list() { return { entries: [] }; }, async mkdir() { return {}; }, async copy() { return {}; }, async deleteFile() { return {}; } },
};
globalThis.ToolPkg = { getLocalDataDir: () => "/tmp", callDependency: async (pkg, method, payload) => {
  if (method !== "channel.v1") return method === "settings.get" ? { emojis: {} } : [];
  if (payload.action === "open_chat") return { key: KEY, channel: "qq", accountId: "1906482959", scene: "group", conversationId: "976FA7CA0A5DDBB1558BD05F479DBD70", title: "t", chatId: null, lastMessageAt: 2000 };
  if (payload.action !== "history") return { conversations: [] };
  asked = payload;
  // Honour inboundOnly like the real channel does: exclude the bot's own sends
  // before slicing, so the window cannot be filled by them.
  const pool = payload.inboundOnly === true ? [...inbound] : [...inbound, ...outgoing];
  const all = pool.sort((a, b) => a.receivedAt - b.receivedAt);
  const limit = payload.limit ?? 20;
  return {
    conversation: { key: KEY, channel: "qq", accountId: "1906482959", scene: "group",
      conversationId: "976FA7CA0A5DDBB1558BD05F479DBD70", title: "t", chatId: null, lastMessageAt: 2000 },
    messages: all.slice(-limit), truncated: all.length > limit,
  };
} };
globalThis.console = { log() {}, error() {} };
for (const key of Object.keys(require.cache)) delete require.cache[key];
const svc = require(path.join(root, "service.js"));

(async () => {
  const result = await svc.consoleRequest({ action: "members", channel: "qq", conversationKey: KEY });
  assert.ok(asked !== null, "the roster reads history");
  assert.strictEqual(asked.limit, 50, "it asks for a full window");
  assert.strictEqual(asked.inboundOnly, true, "it asks the channel for inbound messages only");
  assert.strictEqual(result.members.length, 2, "both members survive a burst of bot sends");
  assert.deepStrictEqual(result.members.map(m => m.name).sort(), ["克劳德大小姐", "嘉"].sort(), "their names are intact");
  assert.ok(result.members.every(m => m.id !== ""), "each row still carries its id");
  say("ok: a burst of bot sends does not empty the roster");

  say("\nall members-window checks passed");
  process.exit(0);
})().catch(error => { say("FAILED: " + error.message); process.exit(1); });
