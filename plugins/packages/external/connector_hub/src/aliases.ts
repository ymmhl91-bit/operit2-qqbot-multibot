/**
 * Display names for conversations, stored locally in the connector hub.
 *
 * QQ's Bot API never returns a nickname or avatar, so the operator supplies the
 * name instead. An alias is presentation only: the conversation key, the title
 * sent to the platform and the bound AI chat are all left untouched, which keeps
 * routing stable if the user later clears or changes a name.
 */
import type { Storage } from "../../../../types/storage.js";

const COLLECTION = "aliases";

let database: Promise<Storage.ObjectDatabase> | undefined;
function open(): Promise<Storage.ObjectDatabase> {
  return database ??= Tools.Storage.objects.open({ path: ToolPkg.getLocalDataDir() + "/connector_aliases.sqlite" })
    .catch(error => { database = undefined; throw error; });
}

/** Reads every alias as a conversationKey -> label map. */
export async function readAliases(): Promise<Record<string, string>> {
  try {
    const row = await (await open()).collection<Record<string, string>>(COLLECTION).get("all");
    const value = row?.value;
    return value && typeof value === "object" && !Array.isArray(value) ? value : {};
  } catch { return {}; }
}

/** Sets or clears one alias; an empty label removes it. */
export async function writeAlias(conversationKey: string, label: string): Promise<Record<string, string>> {
  if (typeof conversationKey !== "string" || conversationKey === "") throw Error("缺少会话键");
  const trimmed = label.trim().slice(0, 60);
  const db = await open();
  const row = await db.collection<Record<string, string>>(COLLECTION).get("all");
  const next: Record<string, string> = { ...(row?.value ?? {}) };
  if (trimmed === "") delete next[conversationKey];
  else next[conversationKey] = trimmed;
  await db.commit([{ op: "put", collection: COLLECTION, key: "all", value: next as Storage.Value, expectedVersion: row?.version ?? null }]);
  return next;
}

/** Shortens a raw openid so a list stays readable while the full id remains visible. */
export function shortId(conversationId: string): string {
  return conversationId.length <= 8 ? conversationId : `…${conversationId.slice(-8)}`;
}

/** Builds the label a conversation shows when the operator has not named it. */
export function defaultLabel(scene: "c2c" | "group", conversationId: string): string {
  return `QQ ${scene === "group" ? "群聊" : "私聊"} ${shortId(conversationId)}`;
}
