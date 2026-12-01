/* Verifies that sending tools use the account that owns the target openid. */
const path = require("path");
const assert = require("assert");

const root = path.join(__dirname, "..", "dist");
const say = message => process.stdout.write(`${message}\n`);

/** Builds a host whose storage already knows one group that only bot B received. */
function host(config, conversations) {
  const state = { config: JSON.parse(JSON.stringify(config)), http: [], errors: [], flushes: 0 };
  const rows = conversations.map(item => ({ key: JSON.stringify([item.channel, item.accountId, item.scene, item.conversationId]), value: item }));
  const collection = {
    async list() { return rows; },
    async get() { return null; },
    async put() { return { version: "1" }; },
  };
  const database = { collection: () => collection, async commit() { return { version: "1" }; } };
  const Tools = {
    Net: {
      async http(options) {
        const url = String(options.url);
        state.http.push(options);
        if (url.includes("getAppAccessToken")) return { statusCode: 200, content: JSON.stringify({ access_token: `t-${options.body.appId}`, expires_in: "7200" }) };
        if (url.includes("/gateway/bot")) return { statusCode: 200, content: JSON.stringify({ url: "wss://gw.example" }) };
        if (url.includes("/users/@me")) return { statusCode: 200, content: JSON.stringify({ id: "1", username: "bot" }) };
        if (url.includes("foreign")) return { statusCode: 400, content: JSON.stringify({ message: "请求的资源不存在(用户/群已注销)", code: 11255 }) };
        if (url.endsWith("/files")) return { statusCode: 200, content: JSON.stringify({ file_info: "fi" }) };
        return { statusCode: 200, content: JSON.stringify({ id: "m" }) };
      },
      async webSocket(request) {
        if (request.op === "open") return { op: "open", handle: "s-1" };
        if (request.op === "send") return { op: "sent" };
        if (request.op === "close") return { op: "closed" };
        if (request.op === "read") return { op: "read", events: [] };
        throw new Error(`unexpected socket op ${request.op}`);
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

const conversation = { channel: "qq", accountId: "222", scene: "group", conversationId: "grp-b", title: "群聊", chatId: null, lastMessageAt: 1 };

/** Returns the last send call the service made. */
const lastSend = state => [...state.http].reverse().find(item => String(item.url).includes("/messages"));

(async () => {
  const sim = host(config, [conversation]);
  const service = loadService(sim);

  // --- a group openid only known to bot B must be sent with bot B's token
  await service.receive({ action: "send_group", params: { group_openid: "grp-b", content: "hi" } });
  const routed = lastSend(sim.state);
  assert.ok(routed, "the group send must reach the QQ API");
  assert.strictEqual(routed.headers["X-Union-Appid"], "222", "the send must use the bot that owns the group");
  assert.ok(String(routed.url).includes("/v2/groups/grp-b/messages"), "the target path is unchanged");
  say("ok: group send routes to the owning bot instead of the default one");

  // --- an explicit bot_id still wins over the ownership lookup
  await service.receive({ action: "send_c2c", params: { openid: "grp-b", content: "hi" }, bot_id: "a" });
  assert.strictEqual(lastSend(sim.state).headers["X-Union-Appid"], "111", "an explicit bot_id must be honoured");
  say("ok: explicit bot_id overrides the ownership lookup");

  // --- an unknown target falls back to the default account, not to an error
  await service.receive({ action: "send_group", params: { group_openid: "nobody", content: "hi" } });
  assert.strictEqual(lastSend(sim.state).headers["X-Union-Appid"], "111", "an unseen target keeps the previous default");
  say("ok: unknown target still falls back to the default bot");

  // --- media uploads follow the same ownership rule
  await service.receive({ action: "send_media", scene: "group", target: "grp-b", media: { kind: "image", source: "/tmp/a.png" } });
  assert.strictEqual(lastSend(sim.state).headers["X-Union-Appid"], "222", "media must also use the owning bot");
  say("ok: media send routes to the owning bot");

  // --- a 11255 answer must name the account that was used
  const failed = await service.receive({ action: "send_group", params: { group_openid: "foreign", content: "hi" } }).then(() => null, error => error.message);
  assert.ok(typeof failed === "string", "a QQ error must surface");
  assert.ok(failed.includes("11255"), "the original QQ code is preserved");
  assert.ok(failed.includes("111"), "the message names the appId that was used");
  say("ok: 11255 explains which bot was used");

  say("\nall send routing checks passed");
  process.exit(0);
})().catch(error => { say("FAILED:", error.message); say(error.stack); process.exit(1); });
