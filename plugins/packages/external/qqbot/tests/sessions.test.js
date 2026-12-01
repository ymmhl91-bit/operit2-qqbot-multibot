/* Verifies a caller can discover which bot owns an openid, and gets honest errors. */
const path = require("path");
const assert = require("assert");

const root = path.join(__dirname, "..", "dist");
const say = message => process.stdout.write(`${message}\n`);

function host(config, conversations) {
  const state = { config: JSON.parse(JSON.stringify(config)), http: [], errors: [] };
  const collections = new Map();
  const rows = name => { if (!collections.has(name)) collections.set(name, new Map()); return collections.get(name); };
  for (const item of conversations) rows("conversations").set(JSON.stringify([item.channel, item.accountId, item.scene, item.conversationId]), item);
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
        if (url.includes("getAppAccessToken")) return { statusCode: 200, content: JSON.stringify({ access_token: "t", expires_in: "7200" }) };
        if (url.includes("/gateway/bot")) return { statusCode: 200, content: JSON.stringify({ url: "wss://gw.example" }) };
        if (url.includes("/users/@me")) return { statusCode: 200, content: JSON.stringify({ id: "1", username: "bot" }) };
        // QQ answers 304076 when the bot has no conversation with that user.
        if (url.includes("nosession")) return { statusCode: 500, content: JSON.stringify({ message: "req err", code: 304076 }) };
        // 11255 when the openid belongs to another application.
        if (url.includes("foreign")) return { statusCode: 400, content: JSON.stringify({ message: "请求的资源不存在(用户/群已注销)", code: 11255 }) };
        return { statusCode: 200, content: JSON.stringify({ id: "m" }) };
      },
      async webSocket() { return { op: "open", handle: "s" }; },
    },
    Chat: { async createNew() { return { chatId: "c" }; }, async updateTitle() {}, async updateGroup() {}, async cancel() {}, async sendMessageStreaming() { throw new Error("unused"); } },
    Files: { async readBinary() { return { size: 4, contentBase64: "AAAA" }; } },
    Storage: { objects: { open: async () => database } },
  };
  const PluginConfig = { async use() { return state.config; }, async flush(next) { state.config = next; } };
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

// Only bot A has a private conversation; bot B has none, which is the reported deadlock.
const conversations = [
  { channel: "qq", accountId: "111", scene: "c2c", conversationId: "dm-a", title: "私聊", chatId: null, lastMessageAt: 100 },
  { channel: "qq", accountId: "111", scene: "group", conversationId: "grp-a", title: "群聊", chatId: null, lastMessageAt: 90 },
];

const lastSend = state => [...state.http].reverse().find(item => String(item.url).includes("/messages"));

(async () => {
  const sim = host(config, conversations);
  const service = loadService(sim);

  // --- sessions must expose the bot that owns each openid
  const listed = await service.receive({ action: "sessions" });
  assert.strictEqual(listed.sessions.length, 2, "both of bot A's conversations are listed");
  assert.ok(listed.sessions.every(item => item.bot_id === "a"), "each row names the owning bot");
  assert.ok(listed.sessions.every(item => item.app_id === "111"), "each row names the owning appId");
  assert.deepStrictEqual(listed.sessions.map(item => item.openid).sort(), ["dm-a", "grp-a"], "openids are exposed");
  say("ok: sessions lists bot_id + openid pairs");

  // --- bot B has no conversation, so filtering by it returns nothing instead of bot A's rows
  const onlyB = await service.receive({ action: "sessions", bot_id: "b" });
  assert.deepStrictEqual(onlyB.sessions, [], "a bot with no conversation returns an empty list");
  say("ok: filtering by a silent bot returns an empty list, not another bot's openids");

  // --- an unknown bot id must be rejected, not silently ignored
  const unknown = await service.receive({ action: "sessions", bot_id: "nope" }).then(() => null, error => error.message);
  assert.ok(typeof unknown === "string" && unknown.includes("找不到"), "an unknown bot_id is rejected");
  say("ok: unknown bot_id is rejected");

  // --- 304076 must explain the missing conversation instead of blaming bot_id
  const noSession = await service.receive({ action: "send_c2c", params: { openid: "nosession", content: "hi" }, bot_id: "b" })
    .then(() => null, error => error.message);
  assert.ok(noSession.includes("304076"), "the QQ code is preserved");
  assert.ok(noSession.includes("还没有会话"), "the real cause is named");
  assert.ok(!noSession.includes("请传 bot_id"), "it must not ask for a bot_id that was already given");
  assert.ok(noSession.includes("qqbot_receive_events"), "it points at how to obtain an openid");
  say("ok: 304076 explains the missing conversation");

  // --- 11255 with an explicit bot_id must not suggest passing bot_id again
  const foreign = await service.receive({ action: "send_c2c", params: { openid: "foreign", content: "hi" }, bot_id: "b" })
    .then(() => null, error => error.message);
  assert.ok(foreign.includes("11255"), "the QQ code is preserved");
  assert.ok(foreign.includes("已指定 bot_id"), "it acknowledges the caller already named a bot");
  assert.ok(!foreign.includes("请传 bot_id 指定"), "it does not repeat the useless hint");
  say("ok: 11255 with an explicit bot_id gives different advice");

  // --- 11255 without a bot_id still suggests passing one
  const implicit = await service.receive({ action: "send_c2c", params: { openid: "foreign", content: "hi" } })
    .then(() => null, error => error.message);
  assert.ok(implicit.includes("请传 bot_id"), "an implicit send still gets the bot_id hint");
  say("ok: 11255 without a bot_id keeps the original hint");

  // --- receive_events must accept bot_id so bot B's inbound openid is reachable
  const received = await service.receive({ action: "receive", params: { bot_id: "b", consume: false } });
  assert.strictEqual(received.success, true, "receive must address a named bot without throwing");
  say("ok: receive_events accepts bot_id");

  // --- a successful send must name the account that actually spoke
  const routedOk = await service.receive({ action: "send_c2c", params: { openid: "dm-a", content: "hi" } });
  assert.ok(routedOk.sentBy, "a successful send reports the account it used");
  assert.strictEqual(routedOk.sentBy.bot_id, "a", "sentBy names the bot id");
  assert.strictEqual(routedOk.sentBy.app_id, "111", "sentBy names the appId");
  say("ok: a successful send reports sentBy");

  // --- an explicitly addressed send also reports it, so both paths look the same
  const explicitOk = await service.receive({ action: "send_c2c", params: { openid: "dm-a", content: "hi" }, bot_id: "a" });
  assert.strictEqual(explicitOk.sentBy.bot_id, "a", "an explicit send reports sentBy too");
  say("ok: an explicit send reports sentBy");

  say("\nall session discovery checks passed");
  process.exit(0);
})().catch(error => { say("FAILED:", error.message); say(error.stack); process.exit(1); });