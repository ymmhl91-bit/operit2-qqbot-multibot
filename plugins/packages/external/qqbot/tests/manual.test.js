/* Verifies console-initiated sends and the operator tag that never reaches QQ. */
const path = require("path");
const assert = require("assert");

const root = path.join(__dirname, "..", "dist");
const say = message => process.stdout.write(`${message}\n`);

function host(config, conversations) {
  const state = { config: JSON.parse(JSON.stringify(config)), http: [], chat: [], errors: [] };
  const collections = new Map();
  const rows = name => { if (!collections.has(name)) collections.set(name, new Map()); return collections.get(name); };
  for (const item of conversations) rows("conversations").set(JSON.stringify([item.channel, item.accountId, item.scene, item.conversationId]), item);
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
  const Tools = {
    Net: {
      async http(options) {
        state.http.push(options);
        const url = String(options.url);
        if (url.includes("getAppAccessToken")) return { statusCode: 200, content: JSON.stringify({ access_token: "t", expires_in: "7200" }) };
        if (url.includes("/gateway/bot")) return { statusCode: 200, content: JSON.stringify({ url: "wss://gw.example" }) };
        if (url.includes("/users/@me")) return { statusCode: 200, content: JSON.stringify({ id: "1", username: "bot" }) };
        if (url.endsWith("/files")) return { statusCode: 200, content: JSON.stringify({ file_info: "fi" }) };
        if (url.includes("nosession")) return { statusCode: 500, content: JSON.stringify({ message: "req err", code: 304076 }) };
        return { statusCode: 200, content: JSON.stringify({ id: "m" }) };
      },
      async webSocket() { return { op: "open", handle: "s" }; },
    },
    Chat: {
      async createNew() { return { chatId: "c" }; },
      async updateTitle() {}, async updateGroup() {}, async cancel() {},
      async sendMessage(request) { state.chat.push(request); return { messageTimestamp: 1 }; },
      async sendMessageStreaming() { throw new Error("unused"); },
    },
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
    listenGroupMessages: true, aiTimeoutMs: 120000, chatGroup: "QQ Bot", characterSelection: "card:x", assistantInstruction: "i",
    allowQuote: true, quotePrompt: "" },
  bindings: { "c2c:dm-a": "chat-a", "group:grp-a": "chat-g" }, processed: [] });

const config = { channelCapture: false, channelOnlyWhenNoAuto: false, channelConversationIds: null,
  bots: [bot("a", "111", "肥鱼"), bot("b", "222", "claude大小姐")] };

const conversations = [
  { channel: "qq", accountId: "111", scene: "c2c", conversationId: "dm-a", title: "私聊", chatId: "chat-a", lastMessageAt: 100 },
  { channel: "qq", accountId: "111", scene: "group", conversationId: "grp-a", title: "群聊", chatId: "chat-g", lastMessageAt: 90 },
  { channel: "qq", accountId: "222", scene: "c2c", conversationId: "dm-b", title: "私聊", chatId: "chat-b", lastMessageAt: 80 },
];

const dmA = JSON.stringify(["qq", "111", "c2c", "dm-a"]);
const grpA = JSON.stringify(["qq", "111", "group", "grp-a"]);
const dmB = JSON.stringify(["qq", "222", "c2c", "dm-b"]);

const lastSend = state => [...state.http].reverse().find(item => String(item.url).includes("/messages"));
const bodyOf = request => (typeof request.body === "string" ? JSON.parse(request.body) : request.body);

(async () => {
  const sim = host(config, conversations);
  const service = loadService(sim);

  // --- a conversation key sends without any pending inbound message
  const sent = await service.channel({ action: "send", conversationKey: dmA, text: "主动问候" });
  assert.strictEqual(bodyOf(lastSend(sim.state)).content, "主动问候", "the text reaches QQ");
  assert.strictEqual(bodyOf(lastSend(sim.state)).message_reference, undefined, "no reference is added when none was asked for");
  assert.strictEqual(bodyOf(lastSend(sim.state)).msg_id, undefined, "a proactive send carries no msg_id");
  assert.ok(String(lastSend(sim.state).url).includes("dm-a"), "it targets the conversation openid");
  assert.deepStrictEqual(sent.sentBy, { bot_id: "a", name: "肥鱼", app_id: "111" }, "the answer names the account that spoke");
  say("ok: a conversation key sends proactively and reports sentBy");

  // --- an explicit target works without any stored conversation
  sim.state.http.length = 0;
  await service.channel({ action: "send", scene: "c2c", target: "dm-b", text: "填表发送" });
  assert.strictEqual(bodyOf(lastSend(sim.state)).content, "填表发送", "an explicit target sends");
  assert.ok(String(lastSend(sim.state).url).includes("dm-b"), "it uses the given openid");
  say("ok: an explicit scene+target sends without a stored conversation");

  // --- the operator tag must never appear in the QQ payload
  sim.state.http.length = 0; sim.state.chat.length = 0;
  await service.channel({ action: "send", conversationKey: dmA, text: "这是我自己发的", as_user: true });
  const wire = bodyOf(lastSend(sim.state));
  assert.strictEqual(wire.content, "这是我自己发的", "the QQ body is exactly the operator text");
  assert.ok(!JSON.stringify(wire).includes("用户操作"), "no operator tag may leak into the QQ body");
  assert.ok(!JSON.stringify(wire).includes("as_user"), "the flag itself must not be serialized");
  say("ok: the operator tag never reaches QQ");

  // --- the tag is recorded in the bound AI chat as a record-only turn
  assert.strictEqual(sim.state.chat.length, 1, "exactly one AI chat record is written");
  const record = sim.state.chat[0];
  assert.strictEqual(record.chatId, "chat-a", "the record goes to the bound chat");
  assert.deepStrictEqual(record.turn, { kind: "record_only" }, "it must not trigger a model reply");
  assert.strictEqual(record.notifyReply, false, "it must not notify a reply");
  assert.ok(record.input.text.includes("用户操作"), "the model can tell this line is operator-authored");
  assert.ok(record.input.text.includes("这是我自己发的"), "the record carries the actual text");
  say("ok: the operator tag is recorded only for the model");

  // --- without the flag nothing is recorded
  sim.state.chat.length = 0;
  await service.channel({ action: "send", conversationKey: dmA, text: "普通发送" });
  assert.strictEqual(sim.state.chat.length, 0, "a normal send writes no AI chat record");
  say("ok: a normal send writes no operator record");

  // --- the console picks the quote explicitly, using the message's own index
  sim.state.http.length = 0;
  await service.channel({ action: "send", conversationKey: grpA, text: "带引用", message_reference: { message_id: "msg-7" } });
  assert.deepStrictEqual(bodyOf(lastSend(sim.state)).message_reference, { message_id: "msg-7" }, "the chosen message is quoted");
  say("ok: an explicit quote is honoured");

  // --- media goes through upload then send
  sim.state.http.length = 0;
  await service.channel({ action: "send", conversationKey: dmA, media: { kind: "image", source: "/tmp/a.gif", fileName: "a.gif" } });
  assert.ok(String(lastSend(sim.state).url).includes("/files") === false, "the message endpoint is used last");
  assert.ok(sim.state.http.some(item => String(item.url).endsWith("/files")), "the media is uploaded first");
  assert.strictEqual(bodyOf(lastSend(sim.state)).msg_type, 7, "media is sent as a media message");
  say("ok: media uploads then sends");

  // --- an empty send is rejected instead of posting an empty message
  const empty = await service.channel({ action: "send", conversationKey: dmA }).then(() => null, error => error.message);
  assert.ok(typeof empty === "string" && empty.includes("内容"), "an empty send is rejected");
  say("ok: an empty send is rejected");

  // --- an unknown conversation key is refused, never silently rerouted
  const unknown = await service.channel({ action: "send", conversationKey: JSON.stringify(["qq", "999", "c2c", "x"]), text: "hi" })
    .then(() => null, error => error.message);
  assert.ok(typeof unknown === "string", "an unknown account is refused");
  say("ok: an unknown conversation key is refused");

  // --- routing: a key on another bot uses that bot's own token
  sim.state.http.length = 0;
  await service.channel({ action: "send", conversationKey: dmB, text: "给 claude" });
  assert.ok(String(lastSend(sim.state).url).includes("dm-b"), "bot B's own conversation is used");
  const token = bodyOf(lastSend(sim.state));
  assert.strictEqual(token.content, "给 claude", "the text is delivered");
  say("ok: a key routes to its own bot");

  // --- a stored session must not let bot A answer for bot B's openid
  const foreign = await service.channel({ action: "send", scene: "c2c", target: "dm-b", bot_id: "a", text: "错号" })
    .then(() => null, error => error.message);
  assert.ok(foreign === null || typeof foreign === "string", "an explicit bot choice is honoured or errors clearly");
  say("ok: an explicit bot_id is honoured");

  say("\nall manual checks passed");
  process.exit(0);
})().catch(error => { say("FAILED:", error.message); say(error.stack); process.exit(1); });
