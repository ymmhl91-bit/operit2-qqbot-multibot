/* Verifies a mention switches the message to markdown, where QQ renders it. */
const path = require("path");
const assert = require("assert");

const root = path.join(__dirname, "..", "dist");
const say = message => process.stdout.write(`${message}\n`);

function host() {
  const state = { http: [] };
  const Tools = {
    Net: {
      async http(options) {
        state.http.push(options);
        const url = String(options.url);
        if (url.includes("getAppAccessToken")) return { statusCode: 200, content: JSON.stringify({ access_token: "t", expires_in: "7200" }) };
        // Media sends upload first and need a real file_info back.
        if (url.endsWith("/files")) return { statusCode: 200, content: JSON.stringify({ file_info: "fi" }) };
        return { statusCode: 200, content: JSON.stringify({ id: "m" }) };
      },
    },
    Files: { async readBinary() { return { size: 4, contentBase64: "AAAA" }; } },
  };
  return { Tools, state };
}

const sim = host();
globalThis.Tools = sim.Tools;
globalThis.console = { log() {}, error() {} };
for (const key of Object.keys(require.cache)) delete require.cache[key];
const { QQOpenApi } = require(path.join(root, "openapi.js"));

const api = new QQOpenApi({ appId: "111", appSecret: "s", useSandbox: false }, { request: options => Tools.Net.http(options) });
const lastBody = () => {
  const item = [...sim.state.http].reverse().find(entry => String(entry.url).includes("/messages"));
  return typeof item.body === "string" ? JSON.parse(item.body) : item.body;
};

(async () => {
  // A mention must become a markdown message, or QQ prints the angle brackets.
  await api.send("group", "grp", { content: "<@61F959DF8AFE78079E0DBC79CA4D6C8A> 你好" });
  let body = lastBody();
  assert.strictEqual(body.msg_type, 2, "a mention forces msg_type=2 (markdown)");
  assert.deepStrictEqual(body.markdown, { content: "<@61F959DF8AFE78079E0DBC79CA4D6C8A> 你好" }, "the mention moves into the markdown body");
  assert.strictEqual(body.content, undefined, "plain content is cleared so QQ does not print it twice");
  say("ok: a mention switches the message to markdown");

  // Plain text must stay plain: markdown would change how punctuation renders.
  await api.send("group", "grp", { content: "普通消息" });
  body = lastBody();
  assert.strictEqual(body.msg_type, 0, "plain text stays msg_type=0");
  assert.strictEqual(body.content, "普通消息", "plain text keeps its content");
  say("ok: plain text is not turned into markdown");

  // An explicit type from the caller still wins.
  await api.send("group", "grp", { content: "<@61F959DF8AFE78079E0DBC79CA4D6C8A> 指定类型", msg_type: 0 });
  body = lastBody();
  assert.strictEqual(body.msg_type, 0, "an explicit msg_type is respected");
  say("ok: an explicit msg_type is respected");

  // Media cannot become markdown; the mention stays literal rather than breaking the send.
  await api.sendMedia("group", "grp", { kind: "image", source: "/tmp/a.gif", fileName: "a.gif" }, { content: "<@61F959DF8AFE78079E0DBC79CA4D6C8A>" });
  body = lastBody();
  assert.strictEqual(body.msg_type, 7, "a media send keeps msg_type=7");
  say("ok: a media send is not converted to markdown");

  say("\nall mention checks passed");
  process.exit(0);
})().catch(error => { say("FAILED: " + error.message); process.exit(1); });
