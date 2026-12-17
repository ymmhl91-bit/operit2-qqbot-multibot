import type { ComposeDslContext, ComposeNode, ComposePickedFile } from "../../../../types/compose-dsl";
import { CHANNELS, type Channel, type Conversation, type History, type Media } from "./api.js";
import { IPC, type ConsoleAttachment, type ConsoleDashboard, type ConsoleRequest, type Manage, type ManagementStatus, type StickerGroup } from "./service.js";
import type { GroupMember } from "./members.js";
import { consoleLayout, platforms } from "./console-layout.js";
import qr from "./vendor/qrcode.js";

type View = "overview" | "conversations" | Channel;
const tabs: readonly View[] = ["overview", "conversations", ...CHANNELS];
const label = (view: View) => view === "overview" ? "总览" : view === "conversations" ? "会话" : platforms[view].short;
const mediaLabel = { image: "图片", audio: "语音", file: "文件", video: "视频" };
const call = <T>(request: ConsoleRequest) => ToolPkg.ipc.call<ConsoleRequest, T>(IPC, request, { targetRuntime: "main" });
function filePayload(channel: Channel, file: ComposePickedFile): Media {
  const mime = file.mimeType ?? "";
  const audio = channel === "qq" || channel === "feishu" && /\.(opus|ogg)$/i.test(file.name ?? "");
  const video = channel !== "feishu" || /\.mp4$/i.test(file.name ?? "");
  const kind = mime.startsWith("image/") ? "image" : mime.startsWith("audio/") && audio ? "audio" : mime.startsWith("video/") && video ? "video" : "file";
  return { kind, source: file.path, fileName: file.name };
}

export default function consoleScreen(ctx: ComposeDslContext): ComposeNode {
  const ui = ctx.UI;
  const [data, setData] = ctx.useState<ConsoleDashboard | null>("dashboard", null);
  const [view, setView] = ctx.useState<View>("view", "overview");
  const [width, setWidth] = ctx.useState("width", 0);
  const [changingAccount, setChangingAccount] = ctx.useState("changingAccount", false);
  const [confirmLogout, setConfirmLogout] = ctx.useState("confirmLogout", false);
  const [login, setLogin] = ctx.useState<NonNullable<ManagementStatus["login"]> | null>("login", null);
  const [appId, setAppId] = ctx.useState("appId", "");
  const [secret, setSecret] = ctx.useState("secret", "");
  const [code, setCode] = ctx.useState("code", "");
  const [query, setQuery] = ctx.useState("query", "");
  const [filter, setFilter] = ctx.useState<Channel | null>("filter", null);
  // Which bot account the conversation list is limited to; empty means every account.
  const [accountFilter, setAccountFilter] = ctx.useState("accountFilter", "");
  const [selected, select] = ctx.useState<Conversation | null>("selected", null);
  const [history, setHistory] = ctx.useState<History | null>("history", null);
  const [reply, setReply] = ctx.useState<string | null>("reply", null);
  const [draft, setDraft] = ctx.useState("draft", "");
  const [media, setMedia] = ctx.useState<Media | null>("media", null);
  // Sticker picker: collapsed by default so the composer stays compact.
  const [stickerOpen, setStickerOpen] = ctx.useState("stickerOpen", false);
  const [stickerTab, setStickerTab] = ctx.useState("stickerTab", "user:all");
  const [stickers, setStickers] = ctx.useState<StickerGroup[]>("stickers", []);
  const [stickerDir, setStickerDir] = ctx.useState("stickerDir", "");
  // Multi-select is only for managing the user library, never for sending.
  const [stickerManage, setStickerManage] = ctx.useState("stickerManage", false);
  const [picked, setPicked] = ctx.useState<string[]>("picked", []);
  // Every console send is operator-authored unless the user turns the tag off.
  const [asUser, setAsUser] = ctx.useState("asUser", true);
  // Manual target form, for reaching an openid with no stored conversation.
  const [manualOpen, setManualOpen] = ctx.useState("manualOpen", false);
  const [manualScene, setManualScene] = ctx.useState<"c2c" | "group">("manualScene", "c2c");
  const [manualTarget, setManualTarget] = ctx.useState("manualTarget", "");
  const [manualAccountId, setManualAccountId] = ctx.useState("manualAccountId", "");
  const [manualText, setManualText] = ctx.useState("manualText", "");
  // Rename draft: keyed by conversation so only one row is edited at a time.
  const [renameKey, setRenameKey] = ctx.useState("renameKey", "");
  const [renameDraft, setRenameDraft] = ctx.useState("renameDraft", "");
  // Mention picker: only groups have a roster, and only markdown messages render it.
  const [mentionOpen, setMentionOpen] = ctx.useState("mentionOpen", false);
  const [members, setMembers] = ctx.useState<GroupMember[]>("members", []);
  const [membersKey, setMembersKey] = ctx.useState("membersKey", "");
  const selectedKeyRef = ctx.useRef("selectedKey", "");
  const [notice, setNotice] = ctx.useState("notice", "");
  const [error, setError] = ctx.useState("error", "");
  const [busy, setBusy] = ctx.useState("busy", false);
  const working = ctx.useRef("working", false);

  async function refresh(): Promise<void> { setData(await call<ConsoleDashboard>({ action: "dashboard" })); }
  async function run(work: () => Promise<void>): Promise<void> {
    if (working.current) return;
    working.current = true; setBusy(true); setNotice(""); setError("");
    try { await work(); }
    catch (error) { setError(error instanceof Error ? error.message : String(error)); }
    finally { working.current = false; setBusy(false); }
  }
  async function load(conversation: Conversation, before?: number): Promise<void> {
    const next = await call<History>({ action: "history", channel: conversation.channel, conversationKey: conversation.key, limit: 20, before });
    setHistory(before === undefined ? next : { ...next, messages: [...next.messages, ...(history?.messages ?? [])].slice(0, 100) });
  }
  async function manage(command: Manage): Promise<void> {
    const status = await call<ManagementStatus>(command);
    if (status.login) setLogin(status.login);
    if (command.command === "connect") { setSecret(""); setAppId(""); setChangingAccount(false); }
    if (command.command === "logout") setConfirmLogout(false);
    if (command.command === "login_verify") setCode("");
    await refresh();
    if (command.command === "test") setNotice("连接校验通过");
  }
  /** Loads the roster for the open group; a private chat has none. */
  async function loadMembers(): Promise<void> {
    if (!selected || selected.channel !== "qq" || selected.scene !== "group") { setMembers([]); setMembersKey(""); return; }
    const key = selected.key;
    setMembersKey(key);
    const result = await call<{ members: GroupMember[] }>({ action: "members", channel: "qq", conversationKey: key });
    if (selectedKeyRef.current === key) setMembers(result.members);
  }

  /** Appends a mention token to the draft; QQ renders it only in markdown. */
  function insertMention(member: GroupMember): void {
    setDraft(`${draft}<@${member.id}> `);
    setMentionOpen(false);
  }

  /** Saves a display name; the conversation key and platform title are untouched. */
  async function saveRename(key: string, label: string): Promise<void> {
    await call({ action: "rename", channel: "qq", conversationKey: key, label });
    setRenameKey(""); setRenameDraft("");
    await refresh();
    if (selected?.key === key) await load({ ...selected, title: label.trim() || selected.title });
    setNotice(label.trim() === "" ? "已恢复默认名称" : "已重命名");
  }

  /** Reloads both sticker sources; failures leave the previous list visible. */
  async function loadStickers(): Promise<void> {
    if (!selected || selected.channel !== "qq") return;
    const result = await call<{ dir: string; groups: StickerGroup[] }>({ action: "stickers", channel: "qq", conversationKey: selected.key });
    setStickers(result.groups);
    setStickerDir(result.dir);
    // Keep the selected tab valid when the user library appears or disappears.
    if (!result.groups.some(group => group.id === stickerTab)) setStickerTab(result.groups[0]?.id ?? "user:all");
  }

  /** Sends the picked sticker as a proactive QQ image, tagged as operator-authored. */
  async function sendSticker(path: string): Promise<void> {
    if (!selected) return;
    // Only QQ can start a conversation with an image; the other providers reject it.
    if (selected.channel !== "qq") return;
    const media: Media = { kind: "image", source: path, fileName: path.split(/[\/]/).pop() };
    const account = connectorFor("qq")?.accounts?.find(item => item.accountId === selected.accountId);
    await call({ action: "send", channel: "qq", conversationKey: selected.key, accountId: selected.accountId, bot_id: account?.botId, media, as_user: asUser });
    setNotice("表情包已发送");
    try { await load(selected); } catch { /* keep the send result */ }
  }

  /** Copies picked images from anywhere on the device into the shared folder. */
  async function importStickers(): Promise<void> {
    const pickedFiles = await ctx.openFilePicker({ picker: "image", allowMultiple: true });
    if (pickedFiles.cancelled || pickedFiles.files.length === 0) return;
    if (!selected || selected.channel !== "qq") return;
    const result = await call<{ saved: string[]; groups: StickerGroup[] }>({ action: "sticker_import", channel: "qq", conversationKey: selected.key, paths: pickedFiles.files.map(file => file.path) });
    setStickers(result.groups);
    setStickerTab("user:all");
    setStickerManage(false); setPicked([]);
    setNotice(`已导入 ${result.saved.length} 个表情包`);
  }

  /** Deletes the multi-selected stickers after an explicit confirmation step. */
  async function deleteStickers(): Promise<void> {
    if (picked.length === 0) return;
    if (!selected || selected.channel !== "qq") return;
    const result = await call<{ removed: number; groups: StickerGroup[] }>({ action: "sticker_delete", channel: "qq", conversationKey: selected.key, paths: picked });
    setStickers(result.groups);
    setStickerManage(false); setPicked([]);
    setNotice(`已删除 ${result.removed} 个表情包`);
  }

  async function show(next: View): Promise<void> {
    if (working.current || next === view) return;
    setView(next); setNotice(""); setError("");
    setAppId(""); setSecret(""); setCode(""); setLogin(null); setChangingAccount(false); setConfirmLogout(false);
    if (next === "wechat" && data?.connectors.some(connector => connector.channel === next && connector.available)) {
      await run(async () => setLogin((await call<ManagementStatus>({ action: "manage", channel: next, command: "login_status" })).login ?? null));
    }
  }
  // Stickers are read once per view entry; the folder rarely changes mid-session.
  ctx.useEffect("stickers", () => {
    if (view !== "conversations" || !selected || selected.channel !== "qq") return () => {};
    let active = true;
    const key = selected.key;
    void (async () => { try { const result = await call<{ dir: string; groups: StickerGroup[] }>({ action: "stickers", channel: "qq", conversationKey: key });
      if (active) { setStickers(result.groups); setStickerDir(result.dir); } } catch { /* picker stays empty */ } })();
    return () => { active = false; };
  }, [view, selected?.key, selected?.channel]);

  ctx.useEffect("refresh", () => {
    let active = true;
    let timer: number | null = null;
    const tick = async () => {
      try {
        if (!working.current) {
          if (view === "wechat" && login && ["wait", "scaned", "scaned_but_redirect", "need_verifycode"].includes(login.state)) {
            const result = await call<ManagementStatus>({ action: "manage", channel: "wechat", command: "login_status" });
            if (active && !working.current && result.login) setLogin(result.login);
          }
          const next = await call<ConsoleDashboard>({ action: "dashboard" });
          if (active && !working.current) setData(next);
        }
      } catch (error) { if (active && !working.current) setError(error instanceof Error ? error.message : String(error)); }
      finally { if (active) timer = setTimeout(() => void tick(), view === "wechat" && login?.qrContent ? 1800 : 6000); }
    };
    timer = setTimeout(() => void tick(), 1500);
    return () => { active = false; if (timer !== null) clearTimeout(timer); };
  }, [view, login?.state, login?.qrContent]);

  const { colors, shape, logo, text, muted: sub, icon, row, flow, stack: column, badge, tile, status: stateBadge, button, card, empty } = consoleLayout(ctx, busy);
  const field = (key: string, label: string, value: string, onValueChange: (val: string) => void, options: { isPassword?: boolean; singleLine?: boolean } = {}) =>
    ui.OutlinedTextField({ key, label, value, onValueChange, fillMaxWidth: true, enabled: !busy, singleLine: true, ...options });
  const heading = (value: string) => text(value, "titleMedium");
  const formatTime = (ms: number) => !Number.isFinite(ms) || ms <= 0 ? "" : new Date(ms).toLocaleString();
  const qrSvg = ctx.useMemo("qr", () => {
    if (!login?.qrContent) return "";
    try { const matrix = qr(0, "M"); matrix.addData(login.qrContent, "Byte"); matrix.make(); return matrix.createSvgTag({ cellSize: 4, margin: 16, scalable: true }); }
    catch { return ""; }
  }, [login?.qrContent]);

  const nodes: ComposeNode[] = [];
  const closeConversation = () => { selectedKeyRef.current = ""; select(null); setHistory(null); setReply(null); setDraft(""); setMedia(null); setMembers([]); setMembersKey(""); setMentionOpen(false); setStickerOpen(false); setStickers([]); setPicked([]); setManualAccountId(""); setManualTarget(""); setNotice(""); setError(""); };
  const conversations = data?.conversations ?? [];
  const connectorFor = (channel: Channel) => data?.connectors.find(connector => connector.channel === channel);
  /** Names the bot that owns one account id; channels without account metadata stay silent. */
  const accountName = (channel: Channel, accountId: string): string =>
    connectorFor(channel)?.accounts?.find(account => account.accountId === accountId)?.name ?? "";
  const openConversation = (item: Conversation) => run(async () => {
    selectedKeyRef.current = item.key;
    await load(item); select(item); setReply(null); setDraft(""); setMedia(null); setMembers([]); setMembersKey("");
    // A collapsed panel re-reads the new group's roster on the next open; keeping it
    // expanded would show an empty list until the user toggled it twice.
    setMentionOpen(false); setStickerOpen(false); setStickers([]); setPicked([]); setManualAccountId(""); setManualTarget(""); setView("conversations");
  });
  const openList = (channel: Channel | null) => { closeConversation(); setQuery(""); setFilter(channel); setAccountFilter(""); return show("conversations"); };
  const sessionRow = (item: Conversation) => {
    // Renaming edits the label only; the conversation key and platform title never move.
    if (renameKey === item.key) {
      return card(`rename-${item.key}`, [
        field("rename-input", "会话名称", renameDraft, setRenameDraft),
        sub(`会话 ID：${item.conversationId}`),
        flow(`rename-actions-${item.key}`, [
          button(`rename-save-${item.key}`, "保存", () => run(() => saveRename(item.key, renameDraft)), "primary", true, "Check"),
          button(`rename-clear-${item.key}`, "恢复默认", () => run(() => saveRename(item.key, "")), "text"),
          button(`rename-cancel-${item.key}`, "取消", () => { setRenameKey(""); setRenameDraft(""); }),
        ]),
      ]);
    }
    return ui.Surface({ key: `open-${item.key}`, fillMaxWidth: true, shape,
      containerColor: colors.surfaceContainerLow, ...(busy ? {} : { onClick: () => openConversation(item) }) },
    ui.Column({ padding: { horizontal: 12, vertical: 10 }, fillMaxWidth: true }, [
      row(`session-${item.key}`, [tile(item.channel, 32),
        ui.Column({ weight: 1, spacing: 4 }, [text(item.title, "titleSmall", { maxLines: 1, overflow: "ellipsis" }),
          sub([platforms[item.channel].short, accountName(item.channel, item.accountId), item.scene === "group" ? "群聊" : "私聊", formatTime(item.lastMessageAt)].filter(Boolean).join(" · "))]),
        // Renaming is a QQ feature; other channels keep their provider-supplied title.
        ...(busy || item.channel !== "qq" ? [] : [ui.IconButton({ key: `rename-${item.key}`, icon: "Edit", tooltip: "重命名",
          onClick: () => { setRenameKey(item.key); setRenameDraft(item.title); } })]),
        icon("ChevronRight", 18, colors.onSurfaceVariant)]),
      // The full id stays visible so a renamed row is still identifiable.
      sub(item.conversationId),
    ]));
  };

  if (view === "conversations" && selected) {
    const target = reply ?? history?.latestReplyKey ?? [...(history?.messages ?? [])].reverse().find(item => item.replyKey)?.replyKey;
    const canSend = !!target;
    // Every capability added in 1.2.4+ is QQ-only. The other providers keep the
    // exact interaction they had before, which is what the market review requires.
    const isQQ = selected.channel === "qq";
    nodes.push(row("conversation-title", [ui.IconButton({ key: "back", icon: "ArrowBack", tooltip: "返回会话列表", enabled: !busy, onClick: closeConversation }),
      ui.Column({ weight: 1, spacing: 3 }, [text(selected.title, "titleLarge", { maxLines: 2, overflow: "ellipsis" }), sub(platforms[selected.channel].name)])]));
    if (history?.truncated && history.messages.length < 100 && history.messages[0]) nodes.push(flow("older-actions", [button("older", "加载更早消息", () => run(() => load(selected, history.messages[0].receivedAt)), "text", true, "History")]));
    if (!history?.messages.length) nodes.push(empty("empty-history", "ChatBubbleOutline", "暂无近期消息"));
    for (const message of history?.messages ?? []) {
      const outgoing = message.direction === "outgoing";
      const sender = message.authorName || (outgoing ? "机器人" : "收到的消息");
      const delivery = !outgoing ? null : message.delivery === "rejected" ? badge("平台拒绝", colors.onErrorContainer, colors.errorContainer) :
        message.delivery === "unknown" ? badge("发送结果未知") : badge("平台已接受");
      const attachments = (message.media ?? []).map((value, index) => {
        const label = value.name || mediaLabel[value.kind];
        if (message.direction === "outgoing" || !value.downloadable) return sub(label);
        return flow(`attachment-${message.messageId}-${index}`, [sub(label), button(`save-${message.messageId}-${index}`, `保存${mediaLabel[value.kind]}`, () => run(async () => {
          const { fileName, mimeType, contentBase64 } = await call<ConsoleAttachment>({ action: "attachment", channel: selected.channel,
            conversationKey: selected.key, messageId: message.messageId, index });
          const suggestedName = fileName && fileName !== "." && fileName !== ".." ? fileName : "附件";
          const extension = /\.([a-z0-9]{1,12})$/i.exec(suggestedName)?.[1];
          const result = await ctx.saveFile({suggestedName, mimeType, contentBase64, extensions: extension ? [extension] : []});
          if (!result.cancelled) setNotice("附件已保存");
        }), "text", true, "Download")]);
      });
      const quoted = !!reply && reply === message.replyKey;
      nodes.push(ui.Box({ key: `message-${message.messageId}`, fillMaxWidth: true, contentAlignment: outgoing ? "end" : "start" },
        ui.Column({ modifier: ctx.Modifier.widthIn({ maxWidth: 680 }), padding: 12, spacing: 6, backgroundShape: shape,
          background: outgoing ? colors.secondaryContainer : colors.surfaceContainerLow }, [
        flow(`metadata-${message.messageId}`, [text(sender, "labelLarge", { maxLines: 1, overflow: "ellipsis" }), sub(formatTime(message.receivedAt)), ...(delivery ? [delivery] : [])]),
        ...(message.text ? [text(message.text)] : []), ...attachments,
        ...(message.replyKey ? [button(`reply-${message.messageId}`, quoted ? "取消引用" : "引用回复", () => setReply(quoted ? null : message.replyKey!), quoted ? "tonal" : "text", true, "Reply")] : []),
        ...(message.delivery === "rejected" && message.text && !message.media?.length && !message.text.startsWith("[") && !draft && !media ?
          [button(`draft-${message.messageId}`, "恢复为草稿", () => setDraft(message.text))] : [])])));
    }
    // Wechat and feishu can only reply to a received message. Without a reply target
    // the composer must not appear at all: rendering it would let the user click send
    // and then be rejected by the provider. QQ may always start a conversation.
    if (isQQ || canSend) {
      const quoted = reply ? history?.messages.find(message => message.replyKey === reply) : undefined;
      const composer: ComposeNode[] = [];
      // An explicit quote wins; otherwise the reply target keeps its previous behaviour.
      const reference = reply && quoted?.messageId ? { message_id: quoted.messageId } : undefined;
      if (reply) composer.push(flow("quote", [icon("Reply", 16), text(quoted?.text || "已选择引用消息", "bodySmall", { maxLines: 1, overflow: "ellipsis" }), button("clear-quote", "取消引用", () => setReply(null))]));
      composer.push(field("draft", "消息内容", draft, setDraft, { singleLine: false }));
      if (media) composer.push(sub(`${mediaLabel[media.kind]}：${media.fileName ?? "已选择"}`));
      if (media?.kind === "video" && selected.channel === "feishu") composer.push(button("cover", media.cover ? "更换封面" : "添加封面（可选）", () => run(async () => {
        const picked = await ctx.openFilePicker({ picker: "image" }); if (picked.files[0]) setMedia({ ...media, cover: picked.files[0].path });
      })));

      // The operator tag is a QQ feature; other providers never send it.
      if (isQQ) composer.push(flow("operator-tag", [button("toggle-as-user", asUser ? "已标记为用户操作" : "未标记为用户操作", () => setAsUser(!asUser), asUser ? "tonal" : "text", true, asUser ? "Check" : "Close"),
        sub("标记只给模型看，QQ 消息里不会出现")]));

      // Mentions are a group-only affordance; QQ renders them in markdown messages.
      if (isQQ && selected.scene === "group") {
        composer.push(flow("mention-row", [
          button("mention", mentionOpen ? "收起成员" : "@ 群成员", () => run(async () => {
            if (mentionOpen) { setMentionOpen(false); return; }
            await loadMembers(); setMentionOpen(true);
          }), mentionOpen ? "tonal" : "text", true, "AlternateEmail"),
        ]));
        if (mentionOpen) {
          // The roster is bound to the open conversation: a stale list from the
          // previous group must never be clickable in the new one.
          const roster = membersKey === selected.key ? members : [];
          const panel: ComposeNode[] = roster.length === 0
            ? [empty("mention-empty", "PersonOff", "还没有可 @ 的成员", "群里有人发言后，这里会列出他们")]
            : [ui.FlowRow({ key: "mention-list", fillMaxWidth: true, spacing: 6, runSpacing: 6 },
                roster.slice(0, 30).map(member => ui.Surface({ key: `mention-${member.id}`, shape: { cornerRadius: 99 },
                  containerColor: colors.surfaceContainerHighest,
                  ...(busy ? {} : { onClick: () => insertMention(member) }) },
                  ui.Row({ padding: { horizontal: 12, vertical: 8 }, spacing: 6, verticalAlignment: "center" }, [
                    icon("AlternateEmail", 14, colors.primary),
                    text(member.name, "labelLarge", { maxLines: 1, overflow: "ellipsis" }),
                  ]))))];
          panel.push(sub("点选后插入 @；QQ 只在 markdown 消息里把它渲染成提及，纯文本会显示尖括号。发送时会自动切换。"));
          composer.push(ui.Column({ key: "mention-panel", fillMaxWidth: true, spacing: 8 }, panel));
        }
      }

      composer.push(flow("send-actions", [
        // Stickers send as a proactive QQ image; the other providers cannot do that.
        ...(isQQ ? [button("sticker", stickerOpen ? "收起表情" : "表情包", () => run(async () => {
          if (stickerOpen) { setStickerOpen(false); return; }
          await loadStickers(); setStickerOpen(true);
        }), stickerOpen ? "tonal" : "text", true, "EmojiEmotions")] : []),
        button("attachment", media ? "移除附件" : "添加附件", () => run(async () => {
          if (media) { setMedia(null); return; }
          const picked = await ctx.openFilePicker({ picker: "document" });
          if (picked.files[0]) setMedia(filePayload(selected.channel, picked.files[0]));
        }), "text", true, media ? "Close" : "AttachFile"),
        button("send", media ? "发送附件" : "发送", () => run(async () => {
          const fields = media ? { media } : { text: draft.trim() };
          const account = isQQ ? connectorFor("qq")?.accounts?.find(item => item.accountId === selected.accountId) : undefined;
          // Every QQ-only field is gated here: wechat and feishu keep their original
          // reply-key path and must never receive message_reference or the operator tag.
          const tagged = { ...fields, ...(isQQ ? { accountId: selected.accountId, ...(account?.botId === undefined ? {} : { bot_id: account.botId }), as_user: asUser,
            ...(reference === undefined ? {} : { message_reference: reference }) } : {}) };
          // QQ is the only channel that can start a conversation proactively; wechat and
          // feishu still require a reply target, so they keep the passive path.
          const proactive = selected.channel === "qq" && reply === null;
          try {
            // Only an explicit quote uses the passive-reply path: that path carries a
            // msg_id, and QQ silently drops a message whose msg_id is past its window
            // while still answering 200. A plain QQ message must be proactive.
            await call(proactive || target === undefined
              ? { action: "send", channel: selected.channel, conversationKey: selected.key, ...tagged }
              : { action: "console_reply", channel: selected.channel, conversationKey: selected.key, key: target, ...tagged });
          } catch (error) {
            try { await load(selected); } catch { /* Preserve the original send error. */ }
            throw error;
          }
          setReply(null); if (media) setMedia(null); else setDraft("");
          setNotice(proactive || target === undefined ? "已主动发送" : "平台已接受");
          try { await load(selected); } catch { setNotice("已发送，消息记录刷新失败"); }
        }), "primary", !!(media || draft.trim()), "Send")]));

      // Sticker picker: two sources, the model library and the user's shared folder.
      if (stickerOpen) {
        const active = stickers.find(group => group.id === stickerTab) ?? stickers[0];
        const panel: ComposeNode[] = [
          ui.SegmentedControl({ key: "sticker-tabs", value: active?.id ?? "user:all", enabled: !busy,
            options: stickers.map(group => ({ value: group.id, label: group.kind === "model" ? `模型·${group.label}` : group.label })),
            onValueChange: (value: string) => { setStickerTab(value); setStickerManage(false); setPicked([]); } }),
        ];
        const isUserTab = active?.kind === "user";
        if (isUserTab) {
          panel.push(flow("sticker-manage", [
            button("sticker-import", "导入", () => run(importStickers), "tonal", true, "AddPhotoAlternate"),
            button("sticker-manage", stickerManage ? "退出多选" : "多选", () => { setStickerManage(!stickerManage); setPicked([]); }, "text", true, "Checklist"),
            ...(stickerManage ? [button("sticker-delete", picked.length > 0 ? `删除 ${picked.length} 个` : "删除", () => run(deleteStickers), "text", picked.length > 0, "Delete")] : []),
          ]));
          if (stickerDir) panel.push(sub(`共享目录：${stickerDir}`));
        }
        if (!active || active.items.length === 0) {
          panel.push(empty("sticker-empty", "EmojiEmotions", isUserTab ? "我的表情包里还没有图" : "这个分类没有表情包",
            isUserTab ? `把 gif / png / jpg 放进 ${stickerDir} ，或点上面的导入` : undefined));
        } else {
          // A wrapping row keeps a large library from pushing the composer away.
          panel.push(ui.FlowRow({ key: "sticker-grid", fillMaxWidth: true, spacing: 6, runSpacing: 6 },
            active.items.slice(0, 120).map(item => ui.Surface({ key: `sticker-${item}`, shape: { cornerRadius: 10 },
              containerColor: stickerManage && picked.includes(item) ? colors.primaryContainer : colors.surfaceContainerHighest,
              ...(busy ? {} : { onClick: () => run(async () => {
                if (!stickerManage) { await sendSticker(item); return; }
                setPicked(picked.includes(item) ? picked.filter(value => value !== item) : [...picked, item]);
              }) }) }, [ui.Image({ path: item, contentDescription: item.split(/[\/]/).pop(), width: 52, height: 52, contentScale: "fit" })]))));
        }
        composer.push(ui.Column({ key: "sticker-panel", fillMaxWidth: true, spacing: 8 }, panel));
      }
      nodes.push(card("composer", composer));

      // Only QQ accepts an openid target; the other providers would always fail here.
      if (selected.channel === "qq") {
        const manualPanel: ComposeNode[] = [
          flow("manual-toggle", [button("manual-open", manualOpen ? "收起手动发送" : "发到其他目标", () => { setManualOpen(!manualOpen); setNotice(""); }, "text", true, "AlternateEmail")]),
        ];
        if (manualOpen) {
          const qqAccounts = connectorFor("qq")?.accounts ?? [];
          manualPanel.push(
            ui.SegmentedControl({ key: "manual-account", value: manualAccountId, enabled: !busy,
              options: [{ value: "", label: "选择 QQ 机器人" }, ...qqAccounts.map(account => ({ value: account.accountId, label: `${account.name} · ${account.accountId}` }))],
              onValueChange: (value: string) => { setManualAccountId(value); setManualTarget(""); } }),
            ui.SegmentedControl({ key: "manual-scene", value: manualScene, enabled: !busy,
              options: [{ value: "c2c", label: "私聊 openid" }, { value: "group", label: "群 openid" }],
              onValueChange: (value: string) => setManualScene(value === "group" ? "group" : "c2c") }),
            // Known conversations are one tap away; the raw field stays for new targets.
            ...(conversations.filter(item => item.channel === "qq").length > 0 ? [sub("从已知会话选择")] : []),
            ...(conversations.filter(item => item.channel === "qq").length > 0 ? [ui.FlowRow({ key: "manual-picks", fillMaxWidth: true, spacing: 6, runSpacing: 6 },
              conversations.filter(item => item.channel === "qq").slice(0, 30).map(item => ui.Surface({ key: `pick-${item.key}`, shape: { cornerRadius: 10 },
                containerColor: manualTarget === item.conversationId ? colors.primaryContainer : colors.surfaceContainerHighest,
                ...(busy ? {} : { onClick: () => { setManualScene(item.scene); setManualTarget(item.conversationId); setManualAccountId(item.accountId); setNotice(""); } }) },
                ui.Column({ padding: { horizontal: 10, vertical: 8 }, spacing: 2 }, [
                  text(item.title, "labelLarge", { maxLines: 1, overflow: "ellipsis" }),
                  sub([item.scene === "group" ? "群聊" : "私聊", accountName(item.channel, item.accountId)].filter(Boolean).join(" · ")),
                  sub(item.conversationId),
                ]))))] : []),
            field("manual-target", manualScene === "group" ? "群 group_openid" : "用户 openid", manualTarget, setManualTarget),
            field("manual-text", "消息内容", manualText, setManualText, { singleLine: false }),
            flow("manual-send", [button("manual-send", "发送", () => run(async () => {
              if (!manualAccountId || !manualTarget.trim() || !manualText.trim()) return;
              const account = qqAccounts.find(item => item.accountId === manualAccountId);
              if (!account) throw Error("所选 QQ 机器人不在当前账号列表里");
              const result = await call<{ sentBy?: { name: string } }>({ action: "send", channel: "qq",
                accountId: manualAccountId, ...(account.botId === undefined ? {} : { bot_id: account.botId }),
                scene: manualScene, target: manualTarget.trim(), text: manualText.trim(), as_user: asUser });
              setManualText("");
              setNotice(result.sentBy ? `已由 ${result.sentBy.name} 发送` : "已发送");
            }), "primary", !!(manualAccountId && manualTarget.trim() && manualText.trim()), "Send")]),
            sub("必须先选择实际发送的 QQ 机器人。openid 按机器人分别生成；目标不属于所选机器人时会被拒绝。"),
          );
        }
        nodes.push(card("manual-send", manualPanel));
      }
    }
  } else if (view === "overview") {
    const wide = width >= 720;
    const cards = CHANNELS.map(channel => {
      const connector = connectorFor(channel);
      const count = conversations.filter(item => item.channel === channel).length;
      const action = button(`settings-${channel}`, !connector?.available ? "查看" : connector.status?.configured ? "管理" : "连接",
        () => show(channel), connector?.available && !connector.status?.configured ? "primary" : "tonal");
      return card(`channel-${channel}`, [row(`connector-${channel}`, [tile(channel),
        ui.Column({ weight: 1, spacing: 4 }, [text(platforms[channel].name, "titleSmall", { fontWeight: "bold" }), sub(`${count} 个会话`)]),
        ...(!wide ? [action] : [])]),
        flow(`status-${channel}`, [stateBadge(connector, !!data), ...(wide ? [action] : [])])]);
    });
    nodes.push(text("机器人", "titleMedium"));
    if (wide) nodes.push(row("channel-grid", cards.map((item, index) => ui.Box({ key: CHANNELS[index], weight: 1 }, item))));
    else nodes.push(...cards);
    nodes.push(row("recent-heading", [text("最近会话", "titleMedium", { weight: 1 }),
      button("all-conversations", "全部会话", () => openList(null), "text", true, "ChevronRight")]));
    if (conversations.length) nodes.push(...conversations.slice(0, 5).map(sessionRow));
    else nodes.push(empty("no-recent-conversations", "Inbox", data ? "还没有收到消息" : error ? "会话读取失败" : "正在读取会话"));
  } else if (view === "conversations") {
    const search = query.trim().toLocaleLowerCase();
    // Accounts the user can filter by, limited to the channels actually in view.
    const accountChoices = CHANNELS.flatMap(channel => (!filter || filter === channel ? connectorFor(channel)?.accounts ?? [] : []));
    const chosenAccount = accountChoices.find(account => account.accountId === accountFilter);
    const visible = conversations.filter(item => (!filter || item.channel === filter)
      && (!chosenAccount || item.accountId === chosenAccount.accountId)
      && item.title.toLocaleLowerCase().includes(search)).slice(0, 100);
    nodes.push(text("会话", "titleLarge"), field("search", "搜索会话", query, setQuery),
      ui.SegmentedControl({ key: "filters", value: filter ?? "all", enabled: !busy,
        options: [{ value: "all", label: "全部" }, ...CHANNELS.map(value => ({ value, label: platforms[value].short }))],
        onValueChange: (value: string) => { setFilter(CHANNELS.find(channel => channel === value) ?? null); setAccountFilter(""); } }));
    if (accountChoices.length > 1) {
      nodes.push(ui.SegmentedControl({ key: "account-filter", value: accountFilter || "all", enabled: !busy,
        options: [{ value: "all", label: "全部机器人" }, ...accountChoices.map(account => ({ value: account.accountId, label: account.name }))],
        onValueChange: (value: string) => setAccountFilter(value === "all" ? "" : value) }));
    }
    if (!visible.length) nodes.push(empty("no-conversations", search ? "Search" : "Inbox", !data ? error ? "会话读取失败" : "正在读取会话" : search ? "没有匹配的会话" : "还没有收到消息"));
    else nodes.push(...visible.map(sessionRow));
  } else {
    const channel = view;
    const { settings: nativeSettings, name } = platforms[channel];
    const connector = connectorFor(channel);
    const status = connector?.status;
    const panels: ComposeNode[] = [];
    nodes.push(row("bot-title", [tile(channel), ui.Column({ weight: 1, spacing: 4 }, [text(name, "titleLarge"), stateBadge(connector, !!data)])]));
    const shortcuts: ComposeNode[] = [button(`conversations-${channel}`, "查看会话", () => openList(channel), "tonal", true, "Forum")];
    if (nativeSettings && connector?.available) shortcuts.push(button(`native-${channel}`, "高级设置", () => run(async () => { await ctx.navigate(nativeSettings); }), "text", true, "Settings"));
    if (data && !connector?.available) shortcuts.push(button("extensions", "打开包管理", () => run(async () => { await ctx.navigate("native.package_manager"); }), "text", true, "Extension"));
    nodes.push(flow("platform-shortcuts", shortcuts));
    if (connector?.issue || status?.error) nodes.push(sub(connector?.issue || status?.error || ""));
    if (status && connector?.available) {
      const controls: ComposeNode[] = [heading("连接")];
      if (channel === "wechat") {
        if (!status.configured || (login && !["idle", "confirmed"].includes(login.state))) {
          controls.push(button("qr-start", qrSvg ? "重新获取二维码" : "获取登录二维码", () => run(() => manage({ action: "manage", channel, command: "login_start" })), "primary", true, "QrCode"));
          if (qrSvg) controls.push(ui.Svg({ key: "qr", source: qrSvg, width: 204, height: 204 }),
            sub(login?.state === "need_verifycode" ? "需要验证码" : login?.state === "scaned" ? "已扫码，等待微信确认" : "等待扫码"),
            button("qr-cancel", "取消扫码", () => run(() => manage({ action: "manage", channel, command: "login_cancel" }))));
          if (login?.state === "need_verifycode") controls.push(field("verify", "微信验证码", code, setCode, { isPassword: true }),
            button("submit-code", "提交验证码", () => run(() => manage({ action: "manage", channel, command: "login_verify", code })), "primary", !!code.trim()));
          if (login?.error) controls.push(sub(login.error));
        } else {
          controls.push(flow("wechat-account", [button("qr-renew", "重新扫码", () => run(() => manage({ action: "manage", channel, command: "login_start" }))),
            button("logout", confirmLogout ? "确认退出登录" : "退出登录", () => confirmLogout ? run(() => manage({ action: "manage", channel, command: "logout" })) : setConfirmLogout(true))]));
        }
      } else if (!status.configured || changingAccount) {
        controls.push(field("app-id", "App ID", appId, setAppId), field("secret", "App Secret", secret, setSecret, { isPassword: true }),
          button("connect", "校验并连接", () => run(() => manage({ action: "manage", channel, command: "connect", appId, appSecret: secret })), "primary", !!(appId.trim() && secret.trim()), "Link"));
        if (changingAccount) controls.push(button("cancel-change", "取消", () => { setChangingAccount(false); setAppId(""); setSecret(""); }));
      } else controls.push(button("change-account", "更换应用凭据", () => setChangingAccount(true)));
      if (status.configured) controls.push(flow("controls", [
        button("toggle", status.listenerEnabled ? "停止监听" : "启动监听", () => run(() => manage({ action: "manage", channel, command: status.listenerEnabled ? "stop" : "start" })), "tonal"),
        button("test", "测试连接", () => run(() => manage({ action: "manage", channel, command: "test" })))]));
      panels.push(card("connection-controls", [column(`settings-${channel}-body`, controls, 12)]));
      if (status.configured) {
        const replies: ComposeNode[] = [heading("自动回复"),
          row("auto", [text(channel === "feishu" ? "AI 自动回复（私聊）" : "AI 自动回复", "bodyMedium", { weight: 1 }), ui.Switch({ checked: status.autoReplyEnabled === true,
            enabled: !busy && status.listenerEnabled === true, onCheckedChange: enabled => { void run(() => manage({ action: "manage", channel, command: "start", autoReply: enabled })); } })])];
        if (channel === "qq" && status.replyActivity) {
          const activity = status.replyActivity;
          const group = activity.groupMode === "mentioned" ? "群聊仅被 @ 时回复" : activity.groupMode === "all" ? "群聊回复所有消息" : "群聊回复关闭";
          replies.push(sub(`${activity.directEnabled ? "私聊回复开启" : "私聊回复关闭"} · ${group}`),
            sub(`本次运行收到 ${activity.received} 条 · 已回复 ${activity.replied} 条`));
          if (status.autoReplyEnabled && !activity.running) replies.push(sub("自动回复等待监听恢复"));
          if (activity.failed) replies.push(sub(`${activity.failed} 条回复未完成，可在高级设置的诊断信息中查看。`));
        }
        if (channel === "feishu" && typeof status.groupAutoReplyEnabled === "boolean") {
          replies.push(row("group-auto", [text("AI 自动回复（群内 @ Bot）", "bodyMedium", { weight: 1 }), ui.Switch({ checked: status.groupAutoReplyEnabled,
            enabled: !busy, onCheckedChange: enabled => { void run(() => manage({ action: "manage", channel, command: "group_auto_reply", enabled })); } })]));
          if (status.groupAutoReplyIssue) replies.push(sub(status.groupAutoReplyIssue));
        }
        panels.push(card("reply-controls", [column("reply-settings", replies)]));
      }
      // Every account gets its own switches; without this a second bot was invisible here.
      const accounts = connector.accounts ?? [];
      if (channel === "qq" && accounts.length > 0) {
        const accountCards: ComposeNode[] = [];
        for (const account of accounts) {
          const addressable = !busy && account.listenerEnabled === true;
          const group = account.groupMode === "mentioned" ? "群聊仅被 @ 时回复" : account.groupMode === "all" ? "群聊回复所有消息" : "群聊回复关闭";
          const tone = account.service === "ready" ? badge("在线", "#155A42", "#D6F4E7")
            : account.service === "error" ? badge("连接异常", colors.onErrorContainer, colors.errorContainer)
            : badge(account.service === "connecting" ? "连接中" : "已停止");
          const toggleLabel = account.listenerEnabled ? "停止监听" : "启动监听";
          const toggleCommand = account.listenerEnabled ? "stop" : "start";
          const detail = `AppID ${account.accountId} · ${account.directEnabled ? "私聊回复开启" : "私聊回复关闭"} · ${group}`;
          const activity = `本次运行收到 ${account.received} 条 · 已回复 ${account.replied} 条`;
          const autoSwitch = ui.Switch({ checked: account.autoReplyEnabled, enabled: addressable,
            onCheckedChange: enabled => { void run(() => manage({ action: "manage", channel, command: "start", autoReply: enabled, accountId: account.accountId })); } });
          const listenButton = button(`account-toggle-${account.accountId}`, toggleLabel,
            () => run(() => manage({ action: "manage", channel, command: toggleCommand, accountId: account.accountId })), "tonal");
          accountCards.push(card(`account-${account.accountId}`, [
            row(`account-head-${account.accountId}`, [text(account.name, "titleSmall", { weight: 1 }), tone]),
            sub(detail),
            ...(account.error ? [sub(`错误：${account.error}`)] : []),
            sub(activity),
            row(`account-auto-${account.accountId}`, [text("AI 自动回复", "bodyMedium", { weight: 1 }), autoSwitch]),
            row(`account-listen-${account.accountId}`, [text(account.listenerEnabled ? "监听中" : "已停止监听", "bodySmall", { weight: 1 }), listenButton]),
          ]));
        }
        panels.push(card("account-controls", [heading("机器人账号"), ...accountCards]));
      }
    }
    if (width >= 760 && panels.length > 1 && !(channel === "wechat" && login?.qrContent)) {
      nodes.push(ui.Row({ key: "bot-panels", fillMaxWidth: true, verticalAlignment: "start", spacing: 12 },
        panels.map((panel, index) => ui.Box({ key: index === 0 ? "connection" : "reply", weight: 1 }, panel))));
    } else {
      nodes.push(...panels);
    }
  }
  const refreshControl = ui.IconButton({ key: "refresh", content: icon("Refresh", 20, "#DCE7FF"), tooltip: "刷新", enabled: !busy,
    onClick: () => run(async () => { await refresh(); if (view === "conversations" && selected) await load(selected); }) });
  const feedback = error || notice;
  const page = view === "conversations" && selected ? `thread-${selected.key}` : view;
  const inset = { horizontal: 18, vertical: 14 };
  // A channel can host several bot accounts; counting connectors reported "1 online"
  // while two bots were connected. Count accounts when the channel exposes them.
  const online = !data ? 0 : data.connectors.reduce((total, connector) => {
    if (!connector.available) return total;
    const accounts = connector.accounts ?? [];
    if (accounts.length > 0) return total + accounts.filter(account => account.service === "ready").length;
    return total + (connector.status?.service === "ready" ? 1 : 0);
  }, 0);
  const overviewStatus = data ? `${online} 个在线 · ${conversations.length} 个会话` : "正在读取连接状态";
  return ui.Column({ fillMaxSize: true, horizontalAlignment: "center", onLoad: () => run(refresh) }, [
    ui.Box({ fillMaxWidth: true, modifier: ctx.Modifier.widthIn({ maxWidth: 1040 }), padding: { horizontal: 16, vertical: 10 } },
      ui.Column({ fillMaxWidth: true, padding: inset, background: "#17264D", backgroundShape: { cornerRadius: 18 } }, [
        row("title", [logo(44), ui.Column({ weight: 1, spacing: 4 }, [
          text("外部连接器", "titleLarge", { color: "#F4F7FF", fontWeight: "bold" }),
          text(overviewStatus, "bodySmall", { color: "#C0D0F5" }),
        ]), ...(busy ? [ui.CircularProgressIndicator({ width: 16, height: 16, strokeWidth: 2, color: "#77E7C3" })] : []), refreshControl]),
      ])),
    ui[width > 0 && width < 320 ? "SecondaryScrollableTabRow" : "SecondaryTabRow"]({ key: "navigation",
      fillMaxWidth: true, modifier: ctx.Modifier.widthIn({ maxWidth: 1024 }), selectedTabIndex: tabs.indexOf(view),
      tabs: tabs.map(tab => ui.Tab({ key: `tab-${tab}`, selected: view === tab, enabled: !busy, onClick: () => show(tab) },
        ui.Text({ text: label(tab), inheritStyle: true, maxLines: 1, overflow: "ellipsis", letterSpacing: 0 }))),
    }),
    ...(feedback ? [ui.Column({ fillMaxWidth: true, padding: inset, background: error ? colors.errorContainer : colors.secondaryContainer,
      modifier: ctx.Modifier.widthIn({ maxWidth: 1024 }) }, [text(feedback, "bodySmall", { color: error ? colors.onErrorContainer : colors.onSecondaryContainer })])] : []),
    ui.LazyColumn({ key: page, fillMaxWidth: true, weight: 1, padding: { horizontal: 16 }, contentPadding: { vertical: 12 }, spacing: 10,
      modifier: ctx.Modifier.widthIn({ maxWidth: 1024 }).onSizeChanged(size => { if (size.width !== width) setWidth(size.width); }) }, nodes),
  ]);
}
