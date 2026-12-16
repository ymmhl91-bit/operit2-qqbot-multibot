/* Guards the @-roster: an unprintable nickname must not drop the member. */
const path = require("path");
const assert = require("assert");

const root = path.join(__dirname, "..", "dist");
const say = message => process.stdout.write(`${message}\n`);

const { rosterOf, cleanName, mentionToken, hasMention } = require(path.join(root, "members.js"));

const historyOf = messages => ({ conversation: { key: "k", channel: "qq", accountId: "1", conversationId: "g", scene: "group", title: "t", chatId: null, lastMessageAt: 0 },
  messages, truncated: false });
const msg = (authorId, authorName, receivedAt, extra) => ({ messageId: `m${receivedAt}`, authorId, authorName, text: "x", timestamp: "1", receivedAt, ...extra });

(async () => {
  assert.strictEqual(cleanName("\u2060\u200b"), "", "a zero-width-only name cleans to empty");
  assert.strictEqual(cleanName("嘉\u2060"), "嘉", "stray placeholders are stripped");
  say("ok: zero-width placeholders are cleaned");

  // The reported bug: the operator's nickname is only zero-width characters, and
  // the roster used to skip anyone whose cleaned name was empty.
  const roster = rosterOf(historyOf([
    msg("61F959DF8AFE78079E0DBC79CA4D6C8A", "\u2060\u200b", 100),
    msg("590DEEA5B174C86818B5D295B3BADCDC", "克劳德大小姐", 200),
  ]), "qq");
  assert.strictEqual(roster.length, 2, "a member with an unprintable name is still listed");
  assert.strictEqual(roster[0].name, "克劳德大小姐", "the newest speaker ranks first");
  const hidden = roster.find(item => item.id === "61F959DF8AFE78079E0DBC79CA4D6C8A");
  assert.ok(hidden !== undefined, "the zero-width member survives");
  assert.ok(hidden.name.startsWith("成员 "), "it falls back to a readable label");
  say("ok: a member with a zero-width nickname is still mentionable");

  // The bot's own outgoing messages are never mention targets.
  const noSelf = rosterOf(historyOf([
    msg("bot", "机器人", 300, { direction: "outgoing" }),
    msg("u1", "嘉", 100),
  ]), "qq");
  assert.deepStrictEqual(noSelf.map(item => item.id), ["u1"], "outgoing messages are excluded");
  say("ok: the bot itself is excluded from the roster");

  assert.strictEqual(mentionToken("abc"), "<@abc> ", "the token carries the trailing space QQ expects");
  assert.strictEqual(hasMention("<@abc> hi"), true, "a mention token is detected");
  assert.strictEqual(hasMention("plain"), false, "plain text is not a mention");
  say("ok: mention tokens are built and detected");

  say("\nall member checks passed");
  process.exit(0);
})().catch(error => { say("FAILED: " + error.message); process.exit(1); });
