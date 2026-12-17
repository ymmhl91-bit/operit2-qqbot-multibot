/** Self-contained connectors.v1 contract for dependent ToolPkgs. */
export const CHANNELS = ["qq", "wechat", "feishu"] as const;
export type Channel = typeof CHANNELS[number];
export const PACKAGE = "com.operit.connector_hub";
export interface Conversation {
  key: string; channel: Channel; accountId: string; conversationId: string;
  scene: "c2c" | "group"; title: string; chatId: string | null; contextChatIds?: string[]; lastMessageAt: number;
}
export interface ChannelStatus {
  channel: Channel; service: "ready" | "connecting" | "stopped" | "error";
  configured?: boolean; listenerEnabled?: boolean; autoReplyEnabled?: boolean; error?: string;
  groupAutoReplyEnabled?: boolean; groupAutoReplyIssue?: string;
  capture: boolean; conversationIds: string[] | null; channelOnlyWhenNoAuto: boolean;
}
export interface ActiveContext {
  channel: Channel; chatId: string; scene?: Conversation["scene"];
  accountId: string; conversationId: string; authorId: string;
}
export interface Message {
  key: string; channel: Channel; accountId: string; messageId: string; conversationId: string;
  authorId: string; text: string; timestamp: string; autoReplyEnabled?: boolean; context: Record<string, unknown>;
}
export interface HistoryMessage {
  messageId: string; authorName: string; text: string; timestamp: string; receivedAt: number;
  /** Platform member id, needed to build an @ mention. */
  authorId?: string;
  replyKey?: string; direction?: "outgoing"; media?: { kind: Media["kind"]; name?: string; downloadable?: boolean }[];
  delivery?: "accepted" | "rejected" | "unknown";
}
export interface History { conversation: Conversation; messages: HistoryMessage[]; truncated: boolean; latestReplyKey?: string }
export interface Media {
  kind: "image" | "audio" | "video" | "file"; source: string; fileName?: string;
  cover?: string; durationMs?: number; voiceFormat?: number; sampleRate?: number;
}
export interface SendFields {
  text?: string; media?: Media; markdown?: { content: string }; post?: Record<string, unknown>; card?: Record<string, unknown>;
  /** QQ reference index of the message to quote; omitted means no quote. */
  message_reference?: { message_id: string };
  /**
   * Marks the message as written by the human operator in the console.
   *
   * The channel records the tag only in the bound AI chat so the model can tell an
   * operator line from its own; the platform payload never contains it.
   */
  as_user?: boolean;
  /** QQ account identity selected by the console; never forwarded to other channels. */
  accountId?: string;
  /** QQ provider bot id used to bind an explicit-target send to one bot. */
  bot_id?: string;
}
export type RouteRequest = { channel: Channel } & (
  | { action: "status" | "conversations" }
  | { action: "open_chat"; conversationKey: string }
  | { action: "history"; conversationKey: string; limit?: number; before?: number; inboundOnly?: boolean }
  | { action: "active_context"; chatId: string }
  | { action: "subscribe"; routes: { conversationKey: string; since: number }[] }
  | { action: "peek"; conversationKey: string; limit?: number }
  | { action: "ack"; key: string }
  | ({ action: "reply"; key: string } & SendFields)
  /** Sends to an existing conversation without needing a pending inbound message. */
  | ({ action: "send"; conversationKey: string } & SendFields)
  /** Sends to an explicit target; only QQ accepts this form and it must name an account. */
  | ({ action: "send"; conversationKey?: undefined; scene: "c2c" | "group"; target: string; accountId: string; bot_id?: string } & SendFields)
  | { action: "configure"; capture: boolean; conversationIds: string[] | null; channelOnlyWhenNoAuto: boolean }
);
/** One bot account under a channel; channels without account support report none. */
export interface ConnectorAccount {
  botId?: string;
  accountId: string; name: string;
  service: "ready" | "connecting" | "stopped" | "error";
  configured: boolean; listenerEnabled: boolean; autoReplyEnabled: boolean;
  directEnabled: boolean; groupMode: "off" | "mentioned" | "all";
  received: number; replied: number; failed: number; running: boolean;
  error?: string;
}
export interface Connector {
  channel: Channel; available: boolean; status?: ChannelStatus; issue?: string;
  /** Every bot account when the channel hosts more than one. */
  accounts?: ConnectorAccount[];
}
export interface Dashboard { connectors: Connector[]; conversations: Conversation[] }
export type Request = RouteRequest | { action: "dashboard" };
export interface Responses {
  dashboard: Dashboard;
  status: ChannelStatus; conversations: { conversations: Conversation[] }; open_chat: Conversation; history: History;
  active_context: ActiveContext | null; subscribe: { subscribed: number }; peek: { messages: Message[] };
  ack: { acknowledged: boolean }; reply: { response: null }; send: { response: null; sentBy?: { bot_id: string; name: string; app_id: string } };
  configure: Pick<ChannelStatus, "capture" | "conversationIds" | "channelOnlyWhenNoAuto">;
}
export function request<R extends Request>(payload: R): Promise<Responses[R["action"]]> {
  return ToolPkg.callDependency<R, Responses[R["action"]]>(PACKAGE, "connectors.v1", payload);
}
