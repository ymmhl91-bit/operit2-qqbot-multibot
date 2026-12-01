/* Verifies a rejected AppSecret is still persisted and reported clearly. */
const path = require("path");
const assert = require("assert");

const root = path.join(__dirname, "..", "dist");
const say = message => process.stdout.write(`${message}\n`);

function host(config) {
  const state = { config: JSON.parse(JSON.stringify(config)), flushes: 0, http: [], errors: [] };
  const empty = { collection: () => ({ async list() { return []; }, async get() { return null; }, async put() { return { version: "1" }; } }), async commit() { return { version: "1" }; } };
  const Tools = {
    Net: {
      async http(options) {
        state.http.push(options);
        const url = String(options.url);
        // QQ rejects a bad credential with HTTP 200 and no access_token.
        if (url.includes("getAppAccessToken")) return { statusCode: 200, content: JSON.stringify({ code: 100016, message: "invalid appid or secret" }) };
        return { statusCode: 200, content: JSON.stringify({ id: "1" }) };
      },
      async webSocket() { return { op: "open", handle: "s" }; },
    },
    Chat: { async createNew() { return { chatId: "c" }; }, async updateTitle() {}, async updateGroup() {}, async cancel() {}, async sendMessageStreaming() { throw new Error("unused"); } },
    Files: { async readBinary() { return { size: 4, contentBase64: "AAAA" }; } },
    Storage: { objects: { open: async () => empty } },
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

const bot = (id, appId, secret) => ({ id, name: id, appId, appSecret: secret, useSandbox: false, listenerEnabled: false, waifuProfile: "default",
  autoReply: { enabled: false, c2cEnabled: true, groupEnabled: true, groupContext: "shared", groupReplyMode: "mentioned",
    listenGroupMessages: true, aiTimeoutMs: 120000, chatGroup: "", characterSelection: "card:x", assistantInstruction: "" },
  bindings: {}, processed: [] });

const config = { channelCapture: false, channelOnlyWhenNoAuto: false, channelConversationIds: null, bots: [bot("a", "111", "old-secret")] };

(async () => {
  const sim = host(config);
  const service = loadService(sim);

  // --- a rejected AppSecret must still reach disk, and the error must name the cause
  const failure = await service.receive({ action: "bot_update", params: { bot_id: "a", app_secret: "new-secret", test_connection: true } })
    .then(() => null, error => error.message);
  assert.ok(typeof failure === "string", "a bad credential must be reported");
  assert.ok(failure.includes("invalid appid or secret"), `the QQ reason must survive: ${failure}`);
  assert.ok(failure.includes("100016"), "the QQ error code is included");
  assert.ok(!failure.includes("access_token must be a string"), "the raw token error must be replaced by the real cause");
  say("ok: a rejected secret reports QQ's reason instead of a token type error");

  assert.strictEqual(sim.state.config.bots[0].appSecret, "new-secret",
    "the typed secret must be persisted even though the connection test failed");
  say("ok: the secret the user typed is saved even when the test fails");

  // --- a successful patch still works
  const saved = await service.receive({ action: "bot_update", params: { bot_id: "a", name: "renamed" } });
  assert.strictEqual(saved.bots[0].name, "renamed", "an unrelated edit still applies");
  assert.strictEqual(sim.state.config.bots[0].appSecret, "new-secret", "the saved secret is kept");
  say("ok: later edits keep the saved credential");

  say("\nall credential persistence checks passed");
  process.exit(0);
})().catch(error => { say("FAILED:", error.message); say(error.stack); process.exit(1); });
