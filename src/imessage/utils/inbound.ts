import type { Message } from "@photon-ai/imessage-kit";
import type { Inbound, InboundPart, RecentText } from "../../core/index.js";

export type ChatDbMessage = Pick<
  Message,
  | "id"
  | "chatId"
  | "chatKind"
  | "participant"
  | "isFromMe"
  | "kind"
  | "text"
  | "retractedAt"
  | "reaction"
  | "attachments"
  | "mentions"
  | "threadRootMessageId"
>;

const TAPBACK_EMOJI: Record<string, string> = {
  love: "❤️",
  like: "👍",
  dislike: "👎",
  laugh: "😂",
  emphasize: "‼️",
  question: "❓",
};

const OBJECT_REPLACEMENT = /\uFFFC/g;

const PART_PREFIX = /^p:\d+\//;

type Base = Omit<Inbound, "parts">;
type Reaction = NonNullable<ChatDbMessage["reaction"]>;

export class InboundUtils {
  static toInbound(m: ChatDbMessage): Inbound | null {
    if (m.isFromMe || !m.chatId || m.chatKind === "unknown") {
      return null;
    }
    if (!m.participant) {
      return null;
    }
    const base: Base = {
      chatId: m.chatId,
      isGroup: m.chatKind === "group",
      messageId: m.id,
      sender: m.participant,
    };
    if (m.reaction) {
      return InboundUtils.reactionInbound(base, m.reaction);
    }

    if (m.kind === "memberAdded") {
      return { ...base, parts: [{ type: "member-added" }] };
    }
    if (m.kind !== "text" || m.retractedAt) {
      return null;
    }
    const parts = InboundUtils.textParts(m);
    if (!parts.length) {
      return null;
    }
    if (m.threadRootMessageId) {
      return { ...base, parts, replyTo: m.threadRootMessageId };
    }
    return { ...base, parts };
  }

  static recentText(m: ChatDbMessage): RecentText[] {
    if (m.kind !== "text" || m.retractedAt || m.text === null) {
      return [];
    }
    const text = m.text.replace(OBJECT_REPLACEMENT, "").trim();
    if (!text) {
      return [];
    }
    if (m.isFromMe) {
      return [{ messageId: m.id, sender: null, text }];
    }
    if (!m.participant) {
      return [];
    }
    return [{ messageId: m.id, sender: m.participant, text }];
  }

  private static reactionInbound(base: Base, reaction: Reaction): Inbound {
    const emoji = InboundUtils.reactionEmoji(reaction);
    const targetMessageId = InboundUtils.reactionTarget(reaction);
    if (!emoji || !targetMessageId) {
      return { ...base, parts: [{ type: "reaction" }] };
    }
    const type = reaction.isRemoved ? "reaction-removed" : "reaction";
    return { ...base, parts: [{ type, emoji, targetMessageId }] };
  }

  private static reactionEmoji(reaction: Reaction): string | null | undefined {
    if (reaction.kind === "emoji") {
      return reaction.emoji;
    }
    return TAPBACK_EMOJI[reaction.kind];
  }

  private static reactionTarget(reaction: Reaction): string | undefined {
    return reaction.targetMessageId?.replace(PART_PREFIX, "");
  }

  private static textParts(m: ChatDbMessage): InboundPart[] {
    const attachments: InboundPart[] = m.attachments.map(() => ({ type: "attachment" }));
    const raw = m.text === null ? "" : m.text;
    const body = raw.replace(OBJECT_REPLACEMENT, "").trim();
    if (!body) {
      return attachments;
    }
    const mentions = m.mentions.map(({ address, start, length }) => ({
      address,
      text: raw.slice(start, start + length).trim(),
    }));
    if (!mentions.length) {
      return [{ type: "text", value: body }, ...attachments];
    }
    return [{ type: "text", value: body, mentions }, ...attachments];
  }
}
