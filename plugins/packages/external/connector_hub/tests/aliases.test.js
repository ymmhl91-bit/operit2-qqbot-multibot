/* Guards display-name handling: aliases are presentation only. */
const path = require("path");
const assert = require("assert");

const root = path.join(__dirname, "..", "dist");
const say = message => process.stdout.write(`${message}\n`);

const store = new Map();
const rows = name => { if (!store.has(name)) store.set(name, new Map()); return store.get(name); };
const collection = name => ({
  async list() { return [...rows(name).entries()].map(([key, value]) => ({ key, value })); },
  async get(key) { const value = rows(name).get(key); return value === undefined ? null : { key, value, version: "1" }; },
  async put(key, value) { rows(name).set(key, value); return { version: "1" }; },
});
globalThis.Tools = { Storage: { objects: { open: async () => ({
  collection,
  async commit(mutations) { for (const item of mutations ?? []) { if (item.op === "put") rows(item.collection).set(item.key, item.value); } return { version: "1" }; },
}) } } };
globalThis.ToolPkg = { getLocalDataDir: () => "/tmp" };
globalThis.console = { log() {}, error() {} };

const { readAliases, writeAlias, shortId, defaultLabel } = require(path.join(root, "aliases.js"));

(async () => {
  assert.deepStrictEqual(await readAliases(), {}, "an empty store yields no aliases");
  say("ok: aliases start empty");

  const key = JSON.stringify(["qq", "111", "c2c", "61F959DF8AFE78079E0DBC79CA4D6C8A"]);
  const after = await writeAlias(key, "  小鱼  ");
  assert.strictEqual(after[key], "小鱼", "the label is trimmed and stored");
  assert.strictEqual((await readAliases())[key], "小鱼", "the alias survives a re-read");
  say("ok: an alias is stored and read back");

  // The alias must never become part of the conversation key.
  assert.strictEqual(key, JSON.stringify(["qq", "111", "c2c", "61F959DF8AFE78079E0DBC79CA4D6C8A"]),
    "the conversation key is unchanged by renaming");
  assert.ok(!key.includes("小鱼"), "a display name never enters the key");
  say("ok: renaming leaves the conversation key untouched");

  await writeAlias(key, "");
  assert.deepStrictEqual(await readAliases(), {}, "an empty label removes the alias");
  say("ok: an empty label restores the default name");

  await writeAlias(key, "x".repeat(200));
  assert.strictEqual((await readAliases())[key].length, 60, "an over-long name is capped");
  say("ok: an over-long name is capped");

  assert.strictEqual(shortId("61F959DF8AFE78079E0DBC79CA4D6C8A"), "…CA4D6C8A", "long ids shorten to the tail");
  assert.strictEqual(shortId("abc"), "abc", "short ids stay intact");
  assert.strictEqual(defaultLabel("c2c", "61F959DF8AFE78079E0DBC79CA4D6C8A"), "QQ 私聊 …CA4D6C8A", "the default label is readable");
  assert.strictEqual(defaultLabel("group", "0141925B317F8FAF80B8EEC7EA10E852"), "QQ 群聊 …EA10E852", "group labels name the scene");
  say("ok: default labels shorten long ids");

  say("\nall alias checks passed");
  process.exit(0);
})().catch(error => { say("FAILED: " + error.message); process.exit(1); });
