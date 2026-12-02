/* Verifies replies only quote a message the user actually quoted. */
const path = require("path");
const assert = require("assert");

const root = path.join(__dirname, "..", "dist");
const say = message => process.stdout.write(`${message}\n`);

/** Builds a host whose reply_routes collection returns one prepared message. */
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

const bot = (id, appId) => ({ id, name: id, appId, appSecret: "s", useSandbox: false, listenerEnabled: true, waifuProfile: "default",
  autoReply: { enabled: true, c2cEnabled: true, groupEnabled: true, groupContext: "shared", groupReplyMode: "mentioned",
    listenGroupMessages: true, aiTimeoutMs: 120000, chatGroup: "QQ Bot", characterSelection: "card:x", assistantInstruction: "i" },
  bindings: {}, processed: [] });

const config = { channelCapture: false, channelOnlyWhenNoAuto: false, channelConversationIds: null, bots: [bot("a", "111")] };

/** The inbound message as the parser stores it: msg_idx -> referenceIndex. */
const inbound = extra => ({ accountId: "111", channel: "qq", conversationId: "u1", messageId: "m1",
  authorId: "u1", text: "hi", timestamp: "1", context: { scene: "c2c" }, ...extra });

const lastSend = state => [...state.http].reverse().find(item => String(item.url).includes("/messages"));
const bodyOf = request => (typeof request.body === "string" ? JSON.parse(request.body) : request.body);

(async () => {
  // --- a message that only carries msg_idx must NOT produce a quote.
  // Before the fix this attached message_reference on every single reply.
  const sim1 = host(config, inbound({ referenceIndex: "7" }));
  const service1 = loadService(sim1);
  await service1.channel({ action: "reply", key: "k1", text: "hello" });
  const plain = bodyOf(lastSend(sim1.state));
  assert.strictEqual(plain.message_reference, undefined,
    "a reply to a plain message must not carry message_reference");
  say("ok: reply to a plain message carries no quote");

  // --- a message where the user really quoted something must follow that quote.
  const sim2 = host(config, inbound({ referenceIndex: "7", referencedMessageIndex: "3" }));
  const service2 = loadService(sim2);
  await service2.channel({ action: "reply", key: "k1", text: "hello" });
  const quoted = bodyOf(lastSend(sim2.state));
  assert.deepStrictEqual(quoted.message_reference, { message_id: "3" },
    "a reply must quote the message the user quoted, not its own index");
  say("ok: reply follows the user's own quote (ref_msg_idx, not msg_idx)");

  // --- an explicit caller-provided reference still wins
  const sim3 = host(config, inbound({ referenceIndex: "7", referencedMessageIndex: "3" }));
  const service3 = loadService(sim3);
  await service3.channel({ action: "reply", key: "k1", text: "hello", message_reference: { message_id: "99" } });
  assert.deepStrictEqual(bodyOf(lastSend(sim3.state)).message_reference, { message_id: "99" },
    "an explicit message_reference is respected");
  say("ok: an explicit reference still wins");

  say("\nall reference checks passed");
  process.exit(0);
})().catch(error => { say("FAILED:", error.message); say(error.stack); process.exit(1); });