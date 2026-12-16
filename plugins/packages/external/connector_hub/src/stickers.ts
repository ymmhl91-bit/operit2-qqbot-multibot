/**
 * User sticker library stored in a shared, user-managed folder.
 *
 * The operator keeps these outside the package so a file manager or any other app
 * can add and remove them. The console only reads the listing and copies/deletes on
 * explicit requests.
 */

/**
 * Shared folder the user can reach with a normal file manager.
 *
 * The plugin file API resolves a bare /sdcard path inside the package's own data
 * directory, so shared storage must use the explicit virtual mount. Copying a file
 * to "/sdcard/..." would therefore land somewhere the user can never open.
 */
export const STICKER_DIR = "/virtual/android/sdcard/Download/qqbot_stickers";

/** Human-readable location shown in the console. */
export const STICKER_DISPLAY_DIR = "/sdcard/Download/qqbot_stickers";

/** Extensions a QQ image message can carry. */
const IMAGE = /^[^/]+\.(gif|png|jpe?g|webp|bmp)$/i;

/** Folder name a QQ sticker would live in, used as the display category. */
export function isStickerFile(name: string): boolean { return IMAGE.test(name); }

/** Lists sticker file paths in the shared folder, sorted by name. */
export async function listStickers(): Promise<string[]> {
  try {
    // A missing folder is the normal first-run state, not an error.
    if (!(await Tools.Files.exists(STICKER_DIR)).exists) return [];
    const listing = await Tools.Files.list(STICKER_DIR);
    return listing.entries.filter(item => !item.isDirectory).map(item => item.name).filter(isStickerFile).sort((a, b) => a.localeCompare(b))
      .map(name => `${STICKER_DIR}/${name}`);
  } catch { return []; }
}

/** Creates the shared folder so the user has somewhere to drop files. */
export async function ensureStickerDir(): Promise<void> {
  try { if (!(await Tools.Files.exists(STICKER_DIR)).exists) await Tools.Files.mkdir(STICKER_DIR, true); } catch { /* reported by the caller */ }
}

/** Copies picked files into the shared folder, returning the resulting paths. */
export async function importStickers(sources: string[]): Promise<string[]> {
  await ensureStickerDir();
  const saved: string[] = [];
  for (const source of sources) {
    const name = source.split(/[\\/]/).pop() ?? "";
    if (!isStickerFile(name)) continue;
    const destination = `${STICKER_DIR}/${name}`;
    // A same-name file would otherwise silently overwrite the user's sticker.
    const target = (await Tools.Files.exists(destination)).exists ? `${STICKER_DIR}/${Date.now()}-${name}` : destination;
    await Tools.Files.copy(source, target, false);
    saved.push(target);
  }
  return saved;
}

/** Deletes the named sticker files; unknown paths are ignored. */
export async function deleteStickers(paths: string[]): Promise<number> {
  let removed = 0;
  for (const path of paths) {
    if (!path.startsWith(`${STICKER_DIR}/`)) continue;
    try { await Tools.Files.deleteFile(path, false); removed++; } catch { /* already gone */ }
  }
  return removed;
}
