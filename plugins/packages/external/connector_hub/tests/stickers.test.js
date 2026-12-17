/* Guards the sticker folder path and the import/delete contract. */
const path = require("path");
const assert = require("assert");

const root = path.join(__dirname, "..", "dist");
const say = message => process.stdout.write(`${message}\n`);

const files = new Map();
const DIR = "/virtual/android/sdcard/Download/qqbot_stickers";

globalThis.Tools = {
  Files: {
    async exists(p) {
      const isDir = p === DIR;
      return { path: p, exists: isDir || files.has(p), isDirectory: isDir, size: files.has(p) ? 1 : 0 };
    },
    async list(p) {
      return { path: p, entries: [...files.keys()].filter(key => key.startsWith(p + "/"))
        .map(key => ({ name: key.slice(p.length + 1), isDirectory: false, size: 1, permissions: "", lastModified: "" })) };
    },
    async mkdir() { return {}; },
    async copy(source, destination) { files.set(destination, source); return {}; },
    async deleteFile(p) { files.delete(p); return {}; },
  },
};
globalThis.ToolPkg = { getLocalDataDir: () => "/tmp", callDependency: async () => ({ emojis: {} }) };
globalThis.console = { log() {}, error() {} };

const { listStickers, importStickers, deleteStickers, isStickerFile, STICKER_DIR, STICKER_DISPLAY_DIR } = require(path.join(root, "stickers.js"));

(async () => {
  // The bare /sdcard spelling resolves inside the package data dir, so a sticker
  // written there can never be opened by the user. This is the regression guard.
  assert.strictEqual(STICKER_DIR, DIR, "the sticker folder must use the shared-storage mount");
  assert.ok(STICKER_DIR.startsWith("/virtual/android/sdcard/"), "a bare /sdcard path would be private to the package");
  assert.strictEqual(STICKER_DISPLAY_DIR, "/sdcard/Download/qqbot_stickers", "the console still shows the familiar path");
  say("ok: the sticker folder lives in shared storage");

  assert.strictEqual(isStickerFile("a.gif"), true, "gif is accepted");
  assert.strictEqual(isStickerFile("a.PNG"), true, "the check is case-insensitive");
  assert.strictEqual(isStickerFile("notes.txt"), false, "non-images are ignored");
  say("ok: only image files are treated as stickers");

  files.set(`${DIR}/a.gif`, "x");
  files.set(`${DIR}/notes.txt`, "x");
  const listed = await listStickers();
  assert.deepStrictEqual(listed, [`${DIR}/a.gif`], "the listing skips non-images");
  say("ok: listing filters non-images");

  const saved = await importStickers(["/tmp/b.png", "/tmp/doc.pdf"]);
  assert.deepStrictEqual(saved, [`${DIR}/b.png`], "only images are copied in");
  assert.strictEqual(files.get(`${DIR}/b.png`), "/tmp/b.png", "the file really lands in the shared folder");
  say("ok: import copies images into the shared folder");

  // A same-name import must not overwrite the user's existing sticker.
  const again = await importStickers(["/tmp/a.gif"]);
  assert.notStrictEqual(again[0], `${DIR}/a.gif`, "a same-name import is renamed instead of overwritten");
  say("ok: a duplicate name never overwrites an existing sticker");

  const removed = await deleteStickers([`${DIR}/b.png`, "/tmp/outside.gif"]);
  assert.strictEqual(removed, 1, "only paths inside the sticker folder are deleted");
  assert.strictEqual(files.has(`${DIR}/b.png`), false, "the sticker is gone");
  say("ok: delete is limited to the sticker folder");

  // Only directly enumerated files may be removed. Prefix checks alone are not
  // sufficient because the host may resolve parent segments before deleting.
  files.set(`${DIR}/safe.gif`, "x");
  const untouched = [...files.keys()].filter(item => item !== `${DIR}/safe.gif`);
  const escaped = await deleteStickers([
    `${DIR}/../safe.gif`,
    `${DIR}/nested/evil.gif`,
    `${DIR}/safe.gif/../evil.gif`,
    `${DIR}/safe.gif`,
  ]);
  assert.strictEqual(escaped, 1, "only the enumerated direct child is deleted");
  assert.strictEqual(files.has(`${DIR}/safe.gif`), false, "the legitimate direct child is removable");
  assert.ok(untouched.every(item => files.has(item)), "path traversal attempts do not delete other files");
  say("ok: sticker deletion rejects traversal and nested paths");

  // A plain console message must not reuse a passive reply target. QQ answers 200 for
  // a msg_id past its window and then drops the message, so the panel would report
  // success while the recipient never sees anything.
  // The proactive path is QQ-only now, so the guard checks for that scoping.
  const source = require("fs").readFileSync(path.join(__dirname, "..", "dist", "console.ui.js"), "utf8");
  assert.ok(/selected\.channel === "qq" && reply === null/.test(source),
    "a plain QQ send must be proactive; only an explicit quote may reuse a reply key");
  say("ok: a plain QQ send does not depend on a reply target");

  say("\nall sticker checks passed");
  process.exit(0);
})().catch(error => { say("FAILED: " + error.message); process.exit(1); });
