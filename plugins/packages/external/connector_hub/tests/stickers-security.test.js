/* The delete operation must be an allow-list, not a string-prefix check. */
const path = require("path");
const assert = require("assert");
const root = path.join(__dirname, "..", "dist");
const DIR = "/virtual/android/sdcard/Download/qqbot_stickers";
const files = new Map([[`${DIR}/ok.gif`, "ok"], [`${DIR}/other.png`, "other"], [`${DIR}/nested/evil.gif`, "evil"], ["/virtual/android/sdcard/Download/outside.gif", "outside"]]);
const deletes = [];
globalThis.Tools = { Files: {
  async exists(p) { return { exists: p === DIR || files.has(p), isDirectory: p === DIR }; },
  async list(p) { return { entries: [...files.keys()].filter(k => k.startsWith(`${p}/`) && !k.slice(p.length + 1).includes("/")).map(k => ({ name: k.slice(p.length + 1), isDirectory: false })) }; },
  async deleteFile(p) { deletes.push(p); files.delete(p); },
  async mkdir() {}, async copy() {},
} };
globalThis.console = { log() {}, error() {} };
const { deleteStickers } = require(path.join(root, "stickers.js"));
(async () => {
  const removed = await deleteStickers([
    `${DIR}/ok.gif`,
    `${DIR}/../other.png`,
    `${DIR}/nested/evil.gif`,
    `${DIR}/ok.gif/../other.png`,
    `${DIR}/other.png`,
    "/virtual/android/sdcard/Download/outside.gif",
  ]);
  assert.strictEqual(removed, 2, "only two directly enumerated sticker files are removed");
  assert.deepStrictEqual(deletes.sort(), [`${DIR}/ok.gif`, `${DIR}/other.png`].sort(), "delete receives only canonical direct children");
  assert.strictEqual(files.get(`${DIR}/nested/evil.gif`), "evil", "nested files remain untouched");
  assert.strictEqual(files.get("/virtual/android/sdcard/Download/outside.gif"), "outside", "outside files remain untouched");
  process.stdout.write("ok: sticker deletion uses an enumerated direct-child allow-list\n");

  // A name with consecutive dots is a normal file. Import and listing accept it, so
  // deletion must accept it too; otherwise the sticker shows up but can never be removed.
  files.set(`${DIR}/a..b.gif`, "dots");
  const dots = await deleteStickers([`${DIR}/a..b.gif`]);
  assert.strictEqual(dots, 1, "a direct child with consecutive dots is deletable");
  assert.strictEqual(files.has(`${DIR}/a..b.gif`), false, "the dotted file is gone");
  process.stdout.write("ok: consecutive dots in a filename do not block deletion\n");
})().catch(error => { process.stderr.write(`FAILED: ${error.message}\n`); process.exit(1); });
