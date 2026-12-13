import type { Json } from "../utils/json.js";
import type { Mention } from "../utils/mentions.js";
import { type Part, PartUtils } from "../utils/parts.js";
import type { OutboundStatus } from "../store/types.js";

export const REPLY_KEY_PREFIX = "reply:";

export type OutboundMessage = {
  id: string;
  conversation_id: string;
  status: OutboundStatus;
  provider_message_id: string | null;
  last_error: string | null;
};

export type Chat = {
  send(conversationId: string, key: string, parts: Part[]): Promise<OutboundMessage>;
  say(conversationId: string, key: string, text: string): Promise<OutboundMessage>;
  sendTo(handles: string[], key: string, parts: Part[]): Promise<OutboundMessage>;

  ask(
    conversationId: string,
    key: string,
    text: string,
    action: string,
    data?: Record<string, Json>,
  ): Promise<OutboundMessage>;

  dm(
    handle: string,
    key: string,
    text: string,
    link?: string,
    extra?: Part[],
  ): Promise<OutboundMessage>;

  celebrateDm(
    handle: string,
    key: string,
    texts: string[],
    link?: string,
  ): Promise<OutboundMessage>;

  name(handle: string): string;

  plain(text: string): Promise<string>;
};

export type Context = {
  chat: Chat;
  conversationId: string;
  isGroup: boolean;
  sender: string;
  messageId: string;
  mentions: Mention[];
  heardIn?: string;
  reply(text: string, options?: { link?: string }): Promise<OutboundMessage>;
  send(parts: Part[]): Promise<OutboundMessage>;
  ask(text: string, action: string, data?: Record<string, Json>): Promise<OutboundMessage>;
  name(handle?: string): string;
};

export type ReactionContext = Context & { emoji: string; added: boolean; target: string };

export type ActionHandler = (
  ctx: ReactionContext,
  data: Record<string, Json>,
) => Promise<unknown>;

export type Middleware = (ctx: Context) => Promise<unknown>;

export type ContextSource = Omit<Context, "chat" | "reply" | "send" | "ask" | "name">;

type Reaction = Pick<ReactionContext, "emoji" | "added" | "target">;

export function createContext(chat: Chat, source: ContextSource): Context {
  return new MessageContext(chat, source);
}

export function replyParts(text: string, link: string | undefined): Part[] {
  if (link) {
    return PartUtils.withLink(text, link);
  }
  return [{ type: "text", value: text }];
}

class MessageContext implements Context {
  readonly chat: Chat;
  readonly conversationId: string;
  readonly isGroup: boolean;
  readonly sender: string;
  readonly messageId: string;
  readonly mentions: Mention[];
  readonly heardIn: string | undefined;

  constructor(chat: Chat, source: ContextSource) {
    this.chat = chat;
    this.conversationId = source.conversationId;
    this.isGroup = source.isGroup;
    this.sender = source.sender;
    this.messageId = source.messageId;
    this.mentions = source.mentions;
    this.heardIn = source.heardIn;
  }

  reply = (text: string, { link }: { link?: string } = {}) => {
    return this.chat.send(this.conversationId, this.replyKey(), replyParts(text, link));
  };

  send = (parts: Part[]) => {
    return this.chat.send(this.conversationId, this.replyKey(), parts);
  };

  ask = (text: string, action: string, data?: Record<string, Json>) => {
    return this.chat.ask(this.conversationId, this.replyKey(), text, action, data);
  };

  name = (handle = this.sender) => {
    return this.chat.name(handle);
  };

  private replyKey() {
    return `${REPLY_KEY_PREFIX}${this.messageId}:0`;
  }
}

export class ReactionMessageContext extends MessageContext implements ReactionContext {
  readonly emoji: string;
  readonly added: boolean;
  readonly target: string;

  constructor(chat: Chat, source: ContextSource, reaction: Reaction) {
    super(chat, source);
    this.emoji = reaction.emoji;
    this.added = reaction.added;
    this.target = reaction.target;
  }
}
