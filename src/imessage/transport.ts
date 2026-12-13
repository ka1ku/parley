import { type GroupMembership, IMessageSDK, type Message } from "@photon-ai/imessage-kit";
import { setTimeout as sleep } from "node:timers/promises";
import {
  SendError,
  type Capabilities,
  type History,
  type Inbound,
  type Membership,
  type Part,
  type RecentText,
  type Roster,
  type Sent,
  type Target,
  type Transport,
} from "../core/index.js";
import { InboundUtils } from "./utils/inbound.js";
import { Renderer, type Rendered } from "./render.js";

export type KitSdk = Pick<
  IMessageSDK,
  "send" | "getMessages" | "listGroupMemberships" | "startWatching" | "close" | "nickname"
>;

export type IMessageOptions = { contactCard?: string | null; findSentDelayMs?: number };

export type IMessage = Transport & History & Roster;

const FIND_SENT_TRIES = 10;
const FIND_SENT_DELAY_MS = 150;

const CAPABILITIES: Capabilities = {
  reactions: true,
  inlineReplies: true,
  mentions: true,
  effects: ["confetti", "fireworks", "balloons"],
  contactCard: true,
  pauses: true,
};

const NO_GROUP_FROM_HERE =
  "can't start a group chat from this Mac; add its Apple ID to the group first";
const NO_RECIPIENT = "no recipient";
const INLINE_REPLY_FAILED = "inline reply failed, sending it as a plain text";
const WATCHER_ERROR = "imessage watcher";

export function createIMessage(
  sdk: KitSdk = new IMessageSDK({ privateApi: {} }),
  { contactCard = null, findSentDelayMs = FIND_SENT_DELAY_MS }: IMessageOptions = {},
): IMessage {
  return new IMessageTransport(sdk, contactCard, findSentDelayMs);
}

export class IMessageTransport implements Transport, History, Roster {
  readonly capabilities: Capabilities = CAPABILITIES;
  private readonly renderer: Renderer;

  constructor(
    private readonly sdk: KitSdk,
    private readonly contactCard: string | null,
    private readonly findSentDelayMs: number,
  ) {
    this.renderer = new Renderer(sdk);
  }

  send = async (target: Target, parts: Part[]): Promise<Sent> => {
    if (!target.chatId && target.isGroup) {
      throw new SendError(NO_GROUP_FROM_HERE, true);
    }
    const to = recipientOf(target);
    if (!to) {
      throw new SendError(NO_RECIPIENT, true);
    }
    const since = new Date();
    await this.deliverAll(to, parts, target.isGroup);
    const text = await this.firstText(parts);
    const row = await this.findSent(to, since, text);
    if (!row) {
      return { chatId: to, messageId: null };
    }
    if (row.chatId === null) {
      return { chatId: to, messageId: row.id };
    }
    return { chatId: row.chatId, messageId: row.id };
  };

  watch = async (onEvent: (event: Inbound) => void): Promise<void> => {
    const watcher = new Watcher(onEvent);
    await this.sdk.startWatching({
      onIncomingMessage: watcher.enqueue,
      onError: logWatcherError,
    });
  };

  close = (): Promise<void> => {
    return this.sdk.close();
  };

  memberships = async (): Promise<Membership[]> => {
    const groups = await this.sdk.listGroupMemberships();
    return groups.map(toMembership);
  };

  recent = async (chatId: string, since: Date, limit: number): Promise<RecentText[]> => {
    const rows = await this.sdk.getMessages({ chatId, since, excludeReactions: true, limit });
    const oldestFirst = [...rows].reverse();
    return oldestFirst.flatMap(InboundUtils.recentText);
  };

  private async deliverAll(to: string, parts: Part[], isGroup: boolean): Promise<void> {
    try {
      let previousSentAt: Date | null = null;
      for (const part of parts) {
        if (part.type === "pause") {
          await sleep(part.ms);
          continue;
        }
        const replyTo = await this.replyTargetFor(to, part, previousSentAt);
        previousSentAt = new Date();
        await this.deliver(to, part, isGroup, replyTo);
      }
    } catch (error) {
      if (error instanceof SendError) {
        throw error;
      }
      throw new SendError(`imessage: ${(error as Error).message}`);
    }
  }

  private async firstText(parts: Part[]): Promise<string | undefined> {
    const first = parts[0];
    if (!first || !("value" in first)) {
      return undefined;
    }
    const rendered = await this.renderer.render(first, false);
    return rendered.text;
  }

  private async replyTargetFor(to: string, part: Part, previousSentAt: Date | null) {
    if (part.type !== "text" || !part.repliesToPrevious || previousSentAt === null) {
      return null;
    }
    for (let i = 0; i < FIND_SENT_TRIES; i++) {
      const guid = await this.latestSentGuid(to, previousSentAt);
      if (guid !== null) {
        return guid;
      }
      await sleep(this.findSentDelayMs);
    }
    return null;
  }

  private async latestSentGuid(to: string, since: Date): Promise<string | null> {
    try {
      const [latest] = await this.sdk.getMessages({ chatId: to, isFromMe: true, since, limit: 1 });
      if (!latest) {
        return null;
      }
      return latest.id;
    } catch {
      return null;
    }
  }

  private async deliver(to: string, part: Part, isGroup: boolean, replyTo: string | null) {
    if (part.type === "pause") {
      return undefined;
    }
    if (part.type === "contact") {
      if (!this.contactCard) {
        return undefined;
      }
      return this.sdk.send({ to, attachments: [this.contactCard] });
    }
    const rendered = await this.renderer.render(part, isGroup);
    if (part.type === "text" && part.effect) {
      return this.sdk.send({ to, ...rendered, effect: part.effect });
    }
    if (replyTo !== null) {
      return this.sendReply(to, rendered, replyTo);
    }
    return this.sdk.send({ to, ...rendered });
  }

  private async sendReply(to: string, rendered: Rendered, replyTo: string) {
    try {
      return await this.sdk.send({ to, ...rendered, replyTo });
    } catch (error) {
      console.warn(INLINE_REPLY_FAILED, (error as Error).message);
      return this.sdk.send({ to, ...rendered });
    }
  }

  private async findSent(to: string, since: Date, firstText: string | undefined) {
    for (let i = 0; i < FIND_SENT_TRIES; i++) {
      await sleep(this.findSentDelayMs);
      const found = await this.readSent(to, since, firstText);
      if (found !== undefined) {
        return found;
      }
    }
    return undefined;
  }

  private async readSent(to: string, since: Date, firstText: string | undefined) {
    try {
      const rows = await this.sdk.getMessages({
        chatId: to,
        isFromMe: true,
        excludeReactions: true,
        since,
        limit: 10,
      });
      return pickSent(rows, firstText);
    } catch {
      return undefined;
    }
  }
}

class Watcher {
  constructor(private readonly onEvent: (event: Inbound) => void) {}

  enqueue = (message: Message): void => {
    const event = InboundUtils.toInbound(message);
    if (!event) {
      return;
    }
    this.onEvent(event);
  };
}

function toMembership(group: GroupMembership): Membership {
  return { chatId: group.chatId, joined: group.isJoined, members: [...group.participants] };
}

function recipientOf(target: Target): string | undefined {
  if (target.chatId !== undefined) {
    return target.chatId;
  }
  return target.handles[0];
}

function pickSent<T extends { createdAt: Date; text: string | null }>(
  rows: readonly T[],
  firstText: string | undefined,
): T | undefined {
  const oldestFirst = [...rows].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
  if (firstText !== undefined) {
    const match = oldestFirst.find((r) => r.text === firstText);
    if (match) {
      return match;
    }
  }
  return oldestFirst[0];
}

function logWatcherError(error: unknown): void {
  console.error(WATCHER_ERROR, error);
}
