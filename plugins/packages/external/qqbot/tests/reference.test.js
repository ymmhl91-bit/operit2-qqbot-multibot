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

  // --- with quoting off, a marker written by the model must be ignored
  const offStream = new ReplyTextStream();
  assert.strictEqual(offStream.push("[[quote]] 你好"), "你好", "the marker is still stripped when quoting is off");
  assert.strictEqual(offStream.takeQuote(), "user", "the marker is parsed even when the switch is off");
  say("ok: a marker is stripped even when quoting is off");

  // --- the switch must be enforced in the send path, not only in the prompt.
  // This drives the real automatic-reply path end to end: a full inbound frame goes
  // through the gateway, the model stream emits a marked bubble, and the assertion
  // reads the message_reference that the plugin actually put on the wire.
  const autoSend = async (allowQuote, fragment, tag) => {
    const handle = `h-${tag}`;
    const state = { config: JSON.parse(JSON.stringify(baseConfig({ allowQuote, characterSelection: "" }))), http: [], errors: [] };
    const collections = new Map();
    const rows = name => { if (!collections.has(name)) collections.set(name, new Map()); return collections.get(name); };
    const collection = name => ({
      async list() { return [...rows(name).entries()].map(([key, value]) => ({ key, value })); },
      async get(key) { const value = rows(name).get(key); return value === undefined ? null : { key, value }; },
      async put(key, value) { rows(name).set(key, value); return { version: "1" }; },
    });
    const database = { collection, async commit(mutations) {
      for (const item of mutations ?? []) {
        if (item.op === "put") rows(item.collection).set(item.key, item.value);
        if (item.op === "delete") rows(item.collection).delete(item.key);
      }
      return { version: "1" };
    } };
    const sockets = new Map();
    const frames = [
      JSON.stringify({ op: 10, d: { heartbeat_interval: 30000 } }),
      JSON.stringify({ op: 0, s: 1, t: "READY", d: { session_id: "s1" } }),
      JSON.stringify({ op: 0, s: 2, t: "C2C_MESSAGE_CREATE", id: "e1", d: {
        id: "m1", content: "你好", timestamp: "1",
        author: { user_openid: "u1", username: "u" },
        message_scene: { ext: ["msg_idx=7", "ref_msg_idx=3"] },
      } }),
    ];
    const Tools = {
      Net: {
        async http(options) {
          state.http.push(options);
          const url = String(options.url);
          if (url.includes("getAppAccessToken")) return { statusCode: 200, content: JSON.stringify({ access_token: "t", expires_in: "7200" }) };
          if (url.includes("/gateway/bot")) return { statusCode: 200, content: JSON.stringify({ url: "wss://gw.example" }) };
          return { statusCode: 200, content: JSON.stringify({ id: "sent" }) };
        },
        async webSocket(request) {
          if (request.op === "open") { sockets.set(handle, frames.slice()); return { op: "open", handle }; }
          if (request.op === "close") { sockets.delete(request.handle); return { op: "closed" }; }
          if (request.op === "send") return { op: "sent" };
          if (request.op === "read") { const queue = sockets.get(request.handle) ?? []; return { op: "read", events: queue.splice(0, queue.length).map(text => ({ type: "message", text })) }; }
          throw new Error(`unexpected socket op ${request.op}`);
        },
      },
      Chat: {
        async createNew() { return { chatId: "c" }; },
        async updateTitle() {}, async updateGroup() {}, async cancel() {},
        sendMessageStreaming() {
          return (async function* () {
            yield { type: "part", messageTimestamp: 1, parts: [{ kind: "markdown", content: fragment }] };
            yield { type: "completed", result: { outcome: { type: "committed", status: "completed" }, aiResponse: fragment } };
          })();
        },
      },
      Files: { async readBinary() { return { size: 4, contentBase64: "AAAA" }; } },
      Storage: { objects: { open: async () => database } },
    };
    globalThis.Tools = Tools;
    globalThis.PluginConfig = { async use() { return state.config; }, async flush(next) { state.config = next; } };
    globalThis.ToolPkg = { ipc: { on() {} }, getLocalDataDir: () => "/tmp",
      // Waifu is unavailable, so the plugin falls back to the native Chat stream.
      callDependency: async () => { throw new Error("ToolPkg container not found: com.operit.waifu"); } };
    globalThis.console = { log() {}, error(...args) { state.errors.push(args.join(" ")); } };
    for (const key of Object.keys(require.cache)) delete require.cache[key];
    const autoService = require(path.join(root, "service.js"));
    await autoService.receive({ action: "start" });
    await autoService.receive({ action: "auto_once" });
    // Release this instance before the next one starts, so its gateway timer cannot
    // consume the next instance's frames.
    await autoService.receive({ action: "stop" });
    return state;
  };

  // The model writes [[quote]] but quoting is off: no reference may reach the wire.
  const offState = await autoSend(false, "[[quote]] 你好", "off");
  const offSent = [...offState.http].reverse().find(item => String(item.url).includes("/messages"));
  assert.ok(offSent !== undefined, "the automatic reply must actually send a message");
  assert.strictEqual(bodyOf(offSent).message_reference, undefined,
    "with quoting off a marked bubble must not quote");
  assert.strictEqual(bodyOf(offSent).content, "你好", "the marker is stripped from the sent text");
  say("ok: the send path honours the switch when it is off");

  // With quoting on the same marker must produce a reference to the user's message.
  const onState = await autoSend(true, "[[quote]] 你好", "on");
  const onSent = [...onState.http].reverse().find(item => String(item.url).includes("/messages"));
  assert.ok(onSent !== undefined, "the automatic reply must actually send a message");
  assert.deepStrictEqual(bodyOf(onSent).message_reference, { message_id: "m1" },
    "with quoting on a marked bubble quotes the user's message");
  say("ok: the send path applies the marker when the switch is on");

  // --- turning the switch off must reach disk
  const simPersist = host(baseConfig({ allowQuote: true }), inbound({ referenceIndex: "7" }));
  const servicePersist = loadService(simPersist);
  await servicePersist.receive({ action: "bot_update", params: { bot_id: "a", allow_quote: false } });
  assert.strictEqual(simPersist.state.config.bots[0].autoReply.allowQuote, false,
    "switching quoting off must be persisted");
  say("ok: switching quoting off is persisted");

  // --- the prompt is persisted too
  await servicePersist.receive({ action: "bot_update", params: { bot_id: "a", quote_prompt: "只在追问时引用" } });
  assert.strictEqual(simPersist.state.config.bots[0].autoReply.quotePrompt, "只在追问时引用",
    "the quote prompt must be persisted");
  say("ok: the quote prompt is persisted");

  say("\nall reference checks passed");
  process.exit(0);
})().catch(error => { say("FAILED:", error.message); say(error.stack); process.exit(1); });
