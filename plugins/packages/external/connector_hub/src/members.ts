/**
 * Group member roster derived from stored message history.
 *
 * QQ's Bot API has no "list group members" endpoint, so the roster is whatever
 * members have actually spoken in the retained history. That is enough for an
 * @-picker: you can only meaningfully mention someone the bot has seen.
 */
import type { Channel, History } from "./api.js";

export interface GroupMember {
  /** Platform id used for the mention token. */
  id: string;
  /** Display name, already stripped of QQ's zero-width placeholders. */
  name: string;
  /** Timestamp of the newest message seen from this member. */
  lastAt: number;
  /** How many messages this member contributed, used to rank the list. */
  messages: number;
}

/**
 * QQ fills an absent nickname with U+2060/U+200B placeholders.
 * Keeping them would render as an invisible, unselectable name.
 */
export function cleanName(value: string): string {
  return value.replace(/[\u2060\u200b\u200c\u200d\ufeff]/g, "").trim();
}

/** Builds a de-duplicated roster from one conversation's history. */
export function rosterOf(history: History, channel: Channel): GroupMember[] {
  const byId = new Map<string, GroupMember>();
  for (const message of history.messages) {
    // Outgoing messages are the bot itself and cannot be mentioned.
    if (message.direction === "outgoing") continue;
    const id = message.authorId ?? "";
    const name = cleanName(message.authorName ?? "");
    if (id === "" || name === "") continue;
    const seen = byId.get(id);
    if (seen === undefined) {
      byId.set(id, { id, name, lastAt: message.receivedAt, messages: 1 });
    } else {
      seen.messages++;
      if (message.receivedAt > seen.lastAt) { seen.lastAt = message.receivedAt; seen.name = name; }
    }
  }
  // Most recent speakers first: they are the likeliest mention targets.
  return [...byId.values()].sort((a, b) => b.lastAt - a.lastAt);
}

/**
 * Builds a QQ mention token for one member.
 *
 * Verified against the live API: `<@openid>` renders as a real mention only in a
 * markdown message (msg_type 2). In a plain-text message (msg_type 0) QQ prints
 * the angle brackets verbatim, so the caller must switch the message type.
 * The trailing space is part of the accepted shape.
 */
export function mentionToken(id: string): string {
  return `<@${id}> `;
}

/** Reports whether the text carries at least one QQ mention token. */
export function hasMention(text: string): boolean {
  return /<@[^<>\s]+>/.test(text);
}
