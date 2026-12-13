import type { Mention } from "../utils/mentions.js";
import type { Part, TextEffect } from "../utils/parts.js";

export type Target = { chatId?: string; handles: string[]; isGroup: boolean };

export type Sent = { chatId: string; messageId: string | null };

export type InboundPart =
  | { type: "text"; value: string; mentions?: Mention[] }
  | { type: "attachment" }
  | { type: "reaction"; emoji: string; targetMessageId: string }
  | { type: "reaction-removed"; emoji: string; targetMessageId: string }
  | { type: "reaction" }
  | { type: "member-added" }
  | { type: "joined" };

export type Inbound = {
  chatId: string;
  isGroup: boolean;
  messageId: string;
  sender: string;
  parts: InboundPart[];
  replyTo?: string;
};

export type Capabilities = {
  reactions: boolean;
  inlineReplies: boolean;
  mentions: boolean;
  effects: readonly TextEffect[];
  contactCard: boolean;
  pauses: boolean;
};

export interface Sender {
  send(target: Target, parts: Part[]): Promise<Sent>;
}

export interface Transport extends Sender {
  readonly capabilities: Capabilities;
  watch(onEvent: (event: Inbound) => void): Promise<void>;
  close(): Promise<void>;
}

export type RecentText = { messageId: string; sender: string | null; text: string };

export interface History {
  recent(chatId: string, since: Date, limit: number): Promise<RecentText[]>;
}

export type Membership = { chatId: string; joined: boolean; members: string[] };

export interface Roster {
  memberships(): Promise<Membership[]>;
}
