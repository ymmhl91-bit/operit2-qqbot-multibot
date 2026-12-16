/* Verifies quoting is decided per bubble by a model-written marker. */
const path = require("path");
const assert = require("assert");

const root = path.join(__dirname, "..", "dist");
const say = message => process.stdout.write(`${message}\n`);

function host(config, route) {
  const state = { config: JSON.parse(JSON.stringify(config)), http: [], errors: [] };
  const collections = new Map();
  const rows = name => { if (!collections.has(name)) collections.set(name, new Map()); return collections.get(name); };
  if (route) rows("reply_routes").set("k1", route);
  const collection = name => ({
    async list() { return [...rows(name).entries()].map(([key, value]) => ({ key, value })); },
    async get(key) { const value = rows(name).get(key); return value === undefined ? null : { key, value }; },
    async put() { return { version: "1" }; },
  });
  const database = { collection, async commit() { return { version: "1" }; } };
  const Tools = {
    Net: {
      async http(options) {
        state.http.push(options);
        const url = String(options.url);
        if (url.includes("getAppAccessToken")) return { statusCode: 200, content: JSON.stringify({ access_token: "t", expires_in: "7200" }) };
        if (url.includes("/gateway/bot")) return { statusCode: 200, content: JSON.stringify({ url: "wss://gw.example" }) };
        if (url.includes("/users/@me")) return { statusCode: 200, content: JSON.stringify({ id: "1", username: "bot" }) };
        if (url.endsWith("/files")) return { statusCode: 200, content: JSON.stringify({ file_info: "fi" }) };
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

/** Loads the compiled message helpers without a host. */
function loadMessages() {
  globalThis.ToolPkg = { ipc: { on() {} }, getLocalDataDir: () => "/tmp", callDependency: async () => [] };
  return require(path.join(root, "messages.js"));
}

const bot = (id, appId, extra) => ({ id, name: id, appId, appSecret: "s", useSandbox: false, listenerEnabled: true, waifuProfile: "default",
  autoReply: { enabled: true, c2cEnabled: true, groupEnabled: true, groupContext: "shared", groupReplyMode: "mentioned",
    listenGroupMessages: true, aiTimeoutMs: 120000, chatGroup: "QQ Bot", characterSelection: "card:x", assistantInstruction: "i",
    allowQuote: true, quotePrompt: "", ...extra },
  bindings: {}, processed: [] });

const baseConfig = extra => ({ channelCapture: false, channelOnlyWhenNoAuto: false, channelConversationIds: null, bots: [bot("a", "111", extra)] });
const inbound = extra => ({ accountId: "111", channel: "qq", conversationId: "u1", messageId: "m1",
  authorId: "u1", text: "hi", timestamp: "1", context: { scene: "c2c" }, ...extra });

const lastSend = state => [...state.http].reverse().find(item => String(item.url).includes("/messages"));
const bodyOf = request => (typeof request.body === "string" ? JSON.parse(request.body) : request.body);

(async () => {
  const { ReplyTextStream } = loadMessages();

  // --- the marker selects the target and is stripped from the visible text
  const quoteMarker = new ReplyTextStream();
  assert.strictEqual(quoteMarker.push("[[quote]] 你好"), "你好", "[[quote]] is stripped and selects the user message");
  assert.strictEqual(quoteMarker.takeQuote(), "user", "[[quote]] means quote the user's message");

  const refMarker = new ReplyTextStream();
  assert.strictEqual(refMarker.push("[[quote:ref]] 你好"), "你好", "[[quote:ref]] is stripped");
  assert.strictEqual(refMarker.takeQuote(), "ref", "[[quote:ref]] means quote the quoted message");

  const noMarker = new ReplyTextStream();
  assert.strictEqual(noMarker.push("[[quote:no]] 你好"), "你好", "[[quote:no]] is stripped");
  assert.strictEqual(noMarker.takeQuote(), "none", "[[quote:no]] means quote nothing");
  say("ok: each marker is parsed and stripped");

  // --- a bubble without a marker must default to no quote
  const bare = new ReplyTextStream();
  assert.strictEqual(bare.push("普通回复"), "普通回复", "text without a marker passes through");
  assert.strictEqual(bare.takeQuote(), "none", "a missing marker means no quote");
  say("ok: a missing marker means no quote");

  // --- a marker split across fragments is still recognised
  const split = new ReplyTextStream();
  assert.strictEqual(split.push("[[quo"), "", "an incomplete marker is held back");
  const rest = split.push("te]] 你好");
  assert.strictEqual(rest, "你好", "the completed marker is stripped");
  assert.strictEqual(split.takeQuote(), "user", "a split marker still selects its target");
  say("ok: a marker split across fragments is handled");

  // --- takeQuote resets, so the next bubble starts from none
  const reset = new ReplyTextStream();
  reset.push("[[quote]] a");
  assert.strictEqual(reset.takeQuote(), "user", "first bubble quotes");
  reset.push("b");
  assert.strictEqual(reset.takeQuote(), "none", "the next bubble defaults to no quote");
  say("ok: the decision resets per bubble");

  // --- the connector reply path keeps following a real user quote
  const sim2 = host(baseConfig(), inbound({ referenceIndex: "7", referencedMessageIndex: "3" }));
  const service2 = loadService(sim2);
  await service2.channel({ action: "reply", key: "k1", text: "hello" });
  assert.deepStrictEqual(bodyOf(lastSend(sim2.state)).message_reference, { message_id: "3" },
    "the connector reply follows the user's quote");
  say("ok: connector reply follows ref_msg_idx");

  // --- a plain connector reply carries nothing
  const sim1 = host(baseConfig(), inbound({ referenceIndex: "7" }));
  const service1 = loadService(sim1);
  await service1.channel({ action: "reply", key: "k1", text: "hello" });
  assert.strictEqual(bodyOf(lastSend(sim1.state)).message_reference, undefined, "a plain reply carries no quote");
  say("ok: plain connector reply carries no quote");

  // --- the setting defaults to on and the prompt defaults to empty
  const listed = await service1.receive({ action: "bots_list" });
  assert.strictEqual(listed.bots[0].autoReply.config.allowQuote, true, "allowQuote defaults to true");
  assert.strictEqual(listed.bots[0].autoReply.config.quotePrompt, "", "quotePrompt defaults to empty");
  say("ok: settings default correctly");

  say("\nall reference checks passed");
  process.exit(0);
})().catch(error => { say("FAILED:", error.message); say(error.stack); process.exit(1); });
