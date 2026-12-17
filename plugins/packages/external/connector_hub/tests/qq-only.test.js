/*
 * Every capability added in 1.2.4+ is QQ-only.
 *
 * The market rejected 1.2.10 and 1.2.11 twice for the same reason: wechat and
 * feishu lost their original behaviour. These assertions read the built UI module
 * and fail if any of those gates is removed.
 */
const path = require("path");
const assert = require("assert");

const root = path.join(__dirname, "..", "dist");
const say = message => process.stdout.write(`${message}\n`);
const ui = require("fs").readFileSync(path.join(root, "console.ui.js"), "utf8");

(async () => {
  // 1. The composer must not render for wechat/feishu without a reply target.
  assert.ok(/isQQ \|\| canSend/.test(ui),
    "the composer must stay hidden for non-QQ channels without a reply target");
  say("ok: non-QQ channels still require a reply target before sending");

  // 2. Sticker sending is a proactive QQ image.
  assert.ok(/selected\.channel !== "qq"/.test(ui),
    "sendSticker must refuse non-QQ channels");
  say("ok: sticker sending is QQ-only");

  // 3. The sticker button itself must not appear on other channels.
  assert.ok(/isQQ \? \[button\("sticker"/.test(ui),
    "the sticker entry must be gated on QQ");
  say("ok: the sticker entry is QQ-only");

  // 4. Mentions, operator tag and rename are QQ-only too.
  assert.ok(/isQQ && selected\.scene === "group"/.test(ui),
    "the mention picker must be gated on QQ groups");
  assert.ok(/if \(isQQ\)\s*composer\.push\(flow\("operator-tag"/.test(ui),
    "the operator tag switch must be gated on QQ");
  assert.ok(/item\.channel !== "qq" \? \[\]/.test(ui),
    "the rename button must be gated on QQ");
  say("ok: mention, operator tag and rename are QQ-only");

  // 5. as_user must not be attached to non-QQ sends.
  assert.ok(/isQQ \? \{ accountId: selected\.accountId, \.\.\.\(account\?\.botId === undefined \? \{\} : \{ bot_id: account\.botId \}\), as_user: asUser,/.test(ui),
    "as_user and the selected QQ account must only be sent for QQ");

  // The quote field is QQ-only too: wechat/feishu keep their reply-key path, and the
  // service rejects message_reference for them.
  assert.ok(/isQQ \? \{[\s\S]{0,400}?message_reference: reference[\s\S]{0,40}?\} : \{\}\)/.test(ui),
    "message_reference must be built only inside the QQ branch");
  say("ok: the quote field is never attached to non-QQ sends");
  say("ok: the operator tag is never attached to non-QQ sends");

  say("\nall QQ-only checks passed");
  process.exit(0);
})().catch(error => { say("FAILED: " + error.message); process.exit(1); });
