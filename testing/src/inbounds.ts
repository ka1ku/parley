import type { Inbound, InboundPart, Mention } from "@parley/core";

export type ReactionKind = "like" | "dislike" | "love" | "laugh";

export type Tag = { name: string; address: string };

export const DEFAULT_GROUP_CHAT = "any;+;group1";

const REACTION_EMOJI: Record<ReactionKind, string> = {
  like: "👍",
  dislike: "👎",
  love: "❤️",
  laugh: "😂",
};

export function dmChatOf(handle: string): string {
  return `any;-;${handle}`;
}

export class Inbounds {
  private count = 0;
  private readonly defaults: Partial<Inbound>;

  constructor(defaults: Partial<Inbound> = {}) {
    this.defaults = defaults;
  }

  readonly text = (from: string, value: string, over: Partial<Inbound> = {}): Inbound => {
    return this.event(from, { type: "text", value }, over);
  };

  readonly reaction = (
    from: string,
    target: string,
    kind: ReactionKind = "like",
    removed = false,
  ): Inbound => {
    return this.event(from, reactionPart(target, kind, removed), {});
  };

  readonly tagged = (
    from: string,
    value: string,
    tags: Tag[],
    over: Partial<Inbound> = {},
  ): Inbound => {
    const mentions = tags.map(toMention);
    return this.event(from, { type: "text", value, mentions }, over);
  };

  readonly dm = (from: string, value: string): Inbound => {
    return this.text(from, value, { chatId: dmChatOf(from), isGroup: false });
  };

  readonly group = (from: string, value: string, chatId?: string): Inbound => {
    if (chatId === undefined) {
      return this.text(from, value, { isGroup: true });
    }
    return this.text(from, value, { chatId, isGroup: true });
  };

  private event(from: string, part: InboundPart, over: Partial<Inbound>): Inbound {
    this.count += 1;
    return {
      chatId: DEFAULT_GROUP_CHAT,
      isGroup: true,
      messageId: `in-guid-${this.count}`,
      sender: from,
      parts: [part],
      ...this.defaults,
      ...over,
    };
  }
}

function reactionPart(target: string, kind: ReactionKind, removed: boolean): InboundPart {
  const emoji = REACTION_EMOJI[kind];
  if (removed) {
    return { type: "reaction-removed", emoji, targetMessageId: target };
  }
  return { type: "reaction", emoji, targetMessageId: target };
}

function toMention(tag: Tag): Mention {
  return { address: tag.address, text: tag.name };
}
