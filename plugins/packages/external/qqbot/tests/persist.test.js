/* Verifies that in-place account edits are actually scheduled for persistence. */
const path = require("path");
const assert = require("assert");

const root = path.join(__dirname, "..", "dist");
const say = message => process.stdout.write(`${message}\n`);

/**
 * Mimics PluginConfig: a write is only scheduled when a TOP LEVEL property is
 * assigned. Mutating a nested object must not persist on its own, which is the
 * behaviour the plugin has to compensate for.
 */
function host(config) {
  const state = { stored: JSON.parse(JSON.stringify(config)), flushes: 0, writes: [], http: [], errors: [] };
  let dirty = false;
  const tracked = { ...state.stored };
  for (const key of Object.keys(tracked)) {
    let value = tracked[key];
    Object.defineProperty(tracked, key, {
      get() { return value; },
      set(next) { value = next; dirty = true; state.writes.push(key); },
      enumerable: true,
      configurable: true,
    });
  }
  const empty = { collection: () => ({ async list() { return []; }, async get() { return null; }, async put() { return { version: "1" }; } }), async commit() { return { version: "1" }; } };
  const Tools = {
    Net: {
      async http(options) {
        state.http.push(options);
        const url = String(options.url);
        if (url.includes("getAppAccessToken")) return { statusCode: 200, content: JSON.stringify({ access_token: "t", expires_in: "7200" }) };
        if (url.includes("/gateway/bot")) return { statusCode: 200, content: JSON.stringify({ url: "wss://gw.example" }) };
        if (url.includes("/users/@me")) return { statusCode: 200, content: JSON.stringify({ id: "1", username: "bot" }) };
        return { statusCode: 200, content: JSON.stringify({ id: "m" }) };
      },
      async webSocket() { return { op: "open", handle: "s" }; },
    },
    Chat: { async createNew() { return { chatId: "c" }; }, async updateTitle() {}, async updateGroup() {}, async cancel() {}, async sendMessageStreaming() { throw new Error("unused"); } },
    Files: { async readBinary() { return { size: 4, contentBase64: "AAAA" }; } },
    Storage: { objects: { open: async () => empty } },
  };
  const PluginConfig = {
    async use() { return tracked; },
    // A real flush only persists what was already scheduled.
    async flush() {
      state.flushes++;
      if (dirty) { state.stored = JSON.parse(JSON.stringify(tracked)); dirty = false; }
    },
  };
  return { Tools, PluginConfig, state, isDirty: () => dirty };
}

function loadService(sim) {
  globalThis.Tools = sim.Tools;
  globalThis.PluginConfig = sim.PluginConfig;
  globalThis.ToolPkg = { ipc: { on() {} }, getLocalDataDir: () => "/tmp", callDependency: async () => [] };
  globalThis.console = { log() {}, error(...args) { sim.state.errors.push(args.join(" ")); } };
  for (const key of Object.keys(require.cache)) delete require.cache[key];
  return require(path.join(root, "service.js"));
}

const bot = (id, appId, secret) => ({ id, name: id, appId, appSecret: secret, useSandbox: false, listenerEnabled: false, waifuProfile: "default",
  autoReply: { enabled: false, c2cEnabled: true, groupEnabled: true, groupContext: "shared", groupReplyMode: "mentioned",
    listenGroupMessages: true, aiTimeoutMs: 120000, chatGroup: "", characterSelection: "card:x", assistantInstruction: "" },
  bindings: {}, processed: [] });

const config = { channelConversationIds: null, channelCapture: false, channelOnlyWhenNoAuto: false,
  bots: [bot("a", "111", "old-secret"), bot("b", "222", "b-secret")] };

(async () => {
  const sim = host(config);
  const service = loadService(sim);

  // --- changing only a nested field (appSecret) must reach disk
  await service.receive({ action: "bot_update", params: { bot_id: "a", app_secret: "new-secret" } });
  assert.strictEqual(sim.state.stored.bots[0].appSecret, "new-secret",
    "a credential edit must be persisted, not left in memory");
  say("ok: app_secret edit reaches disk");

  // --- the other account must be untouched on disk
  assert.strictEqual(sim.state.stored.bots[1].appSecret, "b-secret", "the other account is unchanged");
  say("ok: other accounts are untouched");

  // --- a nested reply setting must also reach disk
  await service.receive({ action: "bot_update", params: { bot_id: "b", waifu_profile: "claude" } });
  assert.strictEqual(sim.state.stored.bots[1].waifuProfile, "claude", "waifu_profile must be persisted");
  say("ok: waifu_profile edit reaches disk");

  // --- a name edit alone must also reach disk
  await service.receive({ action: "bot_update", params: { bot_id: "a", name: "renamed" } });
  assert.strictEqual(sim.state.stored.bots[0].name, "renamed", "a name edit must be persisted");
  say("ok: name edit reaches disk");

  // --- what is on disk must survive a fresh load, i.e. a restart
  const restarted = loadService(sim);
  const listed = await restarted.receive({ action: "bots_list" });
  assert.strictEqual(listed.bots.find(item => item.appId === "111").name, "renamed", "the edit survives a restart");
  say("ok: edits survive a restart");

  say("\nall persistence checks passed");
  process.exit(0);
})().catch(error => { say("FAILED:", error.message); say(error.stack); process.exit(1); });
