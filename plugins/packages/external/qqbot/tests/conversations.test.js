/* Verifies the console sees every account's conversations and replies stay on the owner. */
const path = require("path");
const assert = require("assert");

const root = path.join(__dirname, "..", "dist");
const say = message => process.stdout.write(`${message}\n`);

function host(config, conversations, routes) {
  const state = { config: JSON.parse(JSON.stringify(config)), http: [], errors: [], flushes: 0 };
  // Each collection keeps its own rows: a reply route must never be listed as a conversation.
  const collections = new Map();
  const rows = name => {
    if (!collections.has(name)) collections.set(name, new Map());
    return collections.get(name);
  };
  for (const item of conversations) rows("conversations").set(JSON.stringify([item.channel, item.accountId, item.scene, item.conversationId]), item);
  for (const [key, item] of Object.entries(routes)) rows("reply_routes").set(key, item);
  const collection = name => ({
    async list() { return [...rows(name).entries()].map(([key, value]) => ({ key, value })); },
    async get(key) { const value = rows(name).get(key); return value === undefined ? null : { key, value }; },
    async put() { return { version: "1" }; },
  });
  const database = { collection, async commit() { return { version: "1" }; } };
  const Tools = {
    Net: {
      async http(options) {
        const url = String(options.url);
        state.http.push(options);
        if (url.includes("getAppAccessToken")) return { statusCode: 200, content: JSON.stringify({ access_token: `t-${options.body.appId}`, expires_in: "7200" }) };
        if (url.includes("/gateway/bot")) return { statusCode: 200, content: JSON.stringify({ url: "wss://gw.example" }) };
        if (url.includes("/users/@me")) return { statusCode: 200, content: JSON.stringify({ id: "1", username: "bot" }) };
        return { statusCode: 200, content: JSON.stringify({ id: "m" }) };
      },
      async webSocket(request) {
        if (request.op === "open") return { op: "open", handle: "s-1" };
        if (request.op === "send") return { op: "sent" };
        if (request.op === "close") return { op: "closed" };
        if (request.op === "read") return { op: "read", events: [] };
        throw new Error(`unexpected ${request.op}`);
      },
    },
    Chat: { async createNew() { return { chatId: "c1" }; }, async updateTitle() {}, async updateGroup() {}, async cancel() {}, async sendMessageStreaming() { throw new Error("unused"); } },
    Files: { async readBinary() { return { size: 4, contentBase64: "AAAA" }; } },
    Storage: { objects: { open: async () => database } },
  };
  const PluginConfig = { async use() { return state.config; }, async flush(next) { state.flushes++; state.config = next; } };
  return { Tools, PluginConfig, state };
}

function loadService(sim) {
  globalThis.Tools = sim.Tools;
  globalThis.PluginConfig = sim.PluginConfig;
  globalThis.ToolPkg = { ipc: { on() {} }, getLocalDataDir: () => "/tmp", callDependency: async () => [] };
  globalThis.console = { log() {}, error(...args) { sim.state.errors.push(args.join(" ")); } };
  for (const key of Object.keys(require.cache)) delete require.cache[key];
  return require(path.join(root, "service.js"));
}

const bot = (id, appId, name) => ({ id, name, appId, appSecret: "s", useSandbox: false, listenerEnabled: true, waifuProfile: "default",
  autoReply: { enabled: true, c2cEnabled: true, groupEnabled: true, groupContext: "shared", groupReplyMode: "mentioned",
    listenGroupMessages: true, aiTimeoutMs: 120000, chatGroup: "QQ Bot", characterSelection: "card:x", assistantInstruction: "i" },
  bindings: {}, processed: [] });

const config = { channelCapture: false, channelOnlyWhenNoAuto: false, channelConversationIds: null,
  bots: [bot("a", "111", "肥鱼"), bot("b", "222", "claude大小姐")] };

const conversations = [
  { channel: "qq", accountId: "111", scene: "group", conversationId: "grp-a", title: "群聊", chatId: null, lastMessageAt: 100 },
  { channel: "qq", accountId: "222", scene: "group", conversationId: "grp-b", title: "群聊", chatId: null, lastMessageAt: 200 },
  { channel: "qq", accountId: "222", scene: "c2c", conversationId: "dm-b", title: "私聊", chatId: null, lastMessageAt: 150 },
];

const routes = {
  "qq:222:group:grp-b:m1": { accountId: "222", channel: "qq", conversationId: "grp-b", messageId: "m1", authorId: "u1", text: "hi", timestamp: "1", context: { scene: "group" } },
};

const lastSend = state => [...state.http].reverse().find(item => String(item.url).includes("/messages"));

(async () => {
  const sim = host(config, conversations, routes);
  const service = loadService(sim);

  // --- the console must see every account's conversations, not just the default one
  const listed = await service.channel({ action: "conversations" });
  const ids = listed.conversations.map(item => item.conversationId).sort();
  assert.deepStrictEqual(ids, ["dm-b", "grp-a", "grp-b"], "conversations must span every account");
  say("ok: console lists conversations from every bot");

  // --- an accountId still narrows the list when the console asks for one bot
  const onlyB = await service.channel({ action: "conversations", accountId: "222" });
  assert.deepStrictEqual(onlyB.conversations.map(item => item.conversationId).sort(), ["dm-b", "grp-b"], "accountId still scopes the list");
  say("ok: explicit accountId still scopes the list");

  // --- replying to a message that bot B received must use bot B's token
  await service.channel({ action: "reply", key: "qq:222:group:grp-b:m1", text: "hello" });
  const sent = lastSend(sim.state);
  assert.ok(sent, "the reply must reach QQ");
  assert.strictEqual(sent.headers["X-Union-Appid"], "222", "a reply must use the bot that received the message");
  say("ok: reply uses the owning bot's token");

  // --- the same reply must go to the owner's group openid, never another account's
  assert.ok(String(sent.url).includes("grp-b"), "the reply targets the original conversation");
  say("ok: reply targets the original group");

  say("\nall conversation routing checks passed");
  process.exit(0);
})().catch(error => { say("FAILED:", error.message); say(error.stack); process.exit(1); });
