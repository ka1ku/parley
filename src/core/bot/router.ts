import {
  createContext,
  ReactionMessageContext,
  type Chat,
  type Context,
  type ContextSource,
} from "../chat/context.js";
import { firstMatch, parsesExactly, usageReplyOf, type ExactMatch } from "../commands/match.js";
import type { InboxStore, Recorded } from "../store/types.js";
import { type Mention, MentionUtils } from "../utils/mentions.js";
import { PartUtils } from "../utils/parts.js";
import type { Trigger } from "../utils/trigger.js";
import type { Inbound, InboundPart } from "../transport/types.js";
import type {
  Address,
  Asker,
  ChatDirectory,
  Expectation,
  FinishedTurn,
  Heard,
  Overheard,
  Overhearing,
  Plugin,
  TextTurn,
} from "./plugin.js";
import type { Registry } from "./registry.js";

type TextPart = Extract<InboundPart, { type: "text" }>;
type ReactionPart = Extract<InboundPart, { type: "reaction" | "reaction-removed"; emoji: string }>;

export type DmScope = "dm" | "lastGroup";

export type RouterParts<X extends object> = {
  inbox: InboxStore;
  chat: Chat;
  chats: ChatDirectory;
  registry: Registry<X>;
  plugins: Plugin<X>[];
  trigger: Trigger;
  self: string[];
  dmScope: DmScope;
  notUnderstood: string[];
};

type Expected = { expectation: Expectation; plugin: string };

type Found = { overheard: Overheard; plugin: string };

type Addressing = { called: boolean; direct: boolean; repliedTo: string | null };

export class Router<X extends object = object> {
  private readonly inbox: InboxStore;
  private readonly chat: Chat;
  private readonly chats: ChatDirectory;
  private readonly registry: Registry<X>;
  private readonly plugins: Plugin<X>[];
  private readonly trigger: Trigger;
  private readonly self: string[];
  private readonly dmScope: DmScope;
  private readonly notUnderstood: string[];

  constructor(parts: RouterParts<X>) {
    this.inbox = parts.inbox;
    this.chat = parts.chat;
    this.chats = parts.chats;
    this.registry = parts.registry;
    this.plugins = parts.plugins;
    this.trigger = parts.trigger;
    this.self = parts.self;
    this.dmScope = parts.dmScope;
    this.notUnderstood = parts.notUnderstood;
  }

  async ready() {
    for (const plugin of this.plugins) {
      if (plugin.ready) {
        await plugin.ready();
      }
    }
  }

  mightRead(event: Inbound): boolean {
    const part = event.parts[0];
    if (!part || isReaction(part)) {
      return true;
    }
    if (part.type !== "text") {
      return false;
    }
    if (!this.unheard(event, this.addressOf(event, part))) {
      return true;
    }
    return this.plugins.some((plugin) => mayOverhear(plugin, event));
  }

  needsFirstLook(event: Inbound): boolean {
    return this.plugins.some((plugin) => firstLook(plugin, event));
  }

  async route(event: Inbound) {
    try {
      await this.routeOne(event);
    } finally {
      for (const plugin of this.plugins) {
        if (plugin.afterRoute) {
          await plugin.afterRoute(event);
        }
      }
    }
  }

  private async routeOne(event: Inbound) {
    const part = event.parts[0];
    if (!part) {
      throw new Error(`inbound message ${event.messageId} has no parts`);
    }
    for (const plugin of this.plugins) {
      if (plugin.beforeRoute) {
        await plugin.beforeRoute(event);
      }
    }
    if (part.type === "text") {
      return this.routeText(event, part);
    }
    if (isReaction(part)) {
      return this.routeReaction(event, part);
    }
  }

  private async routeText(event: Inbound, part: TextPart) {
    const address = this.addressOf(event, part);
    if (this.unheard(event, address)) {
      return this.overhear(event, part);
    }
    const heard: Heard = { event, text: part.value, address, asker: askerOf(event) };
    const [expected, repliedTo] = await Promise.all([
      this.firstExpectation(heard),
      this.sentText(event.replyTo),
    ]);
    const addressing = this.addressingOf(event, part, repliedTo);
    if (!addressing.direct && !expected) {
      return this.overhear(event, part);
    }
    const at = await this.inbox.record(event);
    if (!at) {
      return;
    }
    this.chats.remember(event.chatId, at.conversationId);
    const turn = await this.turnOf(heard, at, part, addressing);
    return this.answer(turn, expected);
  }

  private addressingOf(event: Inbound, part: TextPart, repliedTo: string | null): Addressing {
    const mentioned = this.trigger.isAddressed(part.value) || this.mentionsSelf(part);
    const called = mentioned || repliedTo !== null;
    return { called, direct: called || !event.isGroup, repliedTo };
  }

  private async turnOf(
    heard: Heard,
    at: Recorded,
    part: TextPart,
    addressing: Addressing,
  ): Promise<TextTurn> {
    const event = heard.event;
    const mentions = this.othersMentioned(part);
    const source = { ...at, isGroup: event.isGroup, sender: event.sender, mentions };
    const here = createContext(this.chat, source);
    const ctx = await this.whereToAct(event, source, here);
    const rest = this.trigger.after(part.value);
    const bare = MentionUtils.withoutMentions(rest, mentions);
    const exact = addressing.direct && parsesExactly(this.registry.all(), bare, { mentions });
    return { ...heard, ...addressing, rest, bare, mentions, exact, usage: null, here, ctx };
  }

  private async whereToAct(event: Inbound, source: ContextSource, here: Context) {
    if (event.isGroup || this.dmScope !== "lastGroup") {
      return here;
    }
    const conversationId = await this.inbox.lastGroupOf(event.sender);
    if (conversationId === null) {
      return here;
    }
    const heardIn = source.conversationId;
    return createContext(this.chat, { ...source, conversationId, isGroup: true, heardIn });
  }

  private async answer(turn: TextTurn, expected: Expected | null) {
    if (expected && (await expected.expectation.answer(turn))) {
      return this.afterTurn(finished("text", turn.ctx, turn.asker, expected.plugin));
    }
    for (const step of this.registry.middleware) {
      await step(turn.ctx);
    }
    const match = firstMatch(this.registry.all(), turn.bare, { mentions: turn.ctx.mentions });
    if (match && match.args !== "usage") {
      await this.registry.run(turn.ctx, turn.here, match.command, match.args);
      return this.afterTurn(finished("text", turn.ctx, turn.asker, null));
    }
    await this.unmatched({ ...turn, usage: commandOf(match) }, match);
    return this.afterTurn(finished("text", turn.ctx, turn.asker, null));
  }

  private async unmatched(turn: TextTurn, match: ExactMatch<X> | null) {
    for (const plugin of this.plugins) {
      if (plugin.unmatched && (await plugin.unmatched(turn))) {
        return;
      }
    }
    if (turn.address === "passing" && turn.repliedTo === null) {
      return;
    }
    if (match) {
      return turn.ctx.reply(usageReplyOf(match.command, this.trigger));
    }
    return turn.here.send(PartUtils.textParts(this.notUnderstood));
  }

  private async overhear(event: Inbound, part: TextPart) {
    const conversationId = this.chats.conversationOf(event.chatId);
    if (conversationId === null) {
      return;
    }
    const mentions = this.othersMentioned(part);
    const source = {
      conversationId,
      messageId: event.messageId,
      isGroup: true,
      sender: event.sender,
      mentions,
    };
    const ctx = createContext(this.chat, source);
    const overhearing = { event, text: part.value, mentions, conversationId, ctx };
    const found = await this.firstOverheard(overhearing);
    if (!found) {
      return;
    }
    const at = await this.inbox.record(event);
    if (!at) {
      return;
    }
    const recorded = createContext(this.chat, { ...source, ...at });
    for (const step of this.registry.middleware) {
      await step(recorded);
    }
    await found.overheard.act(recorded);
    await this.afterTurn(finished("overheard", recorded, askerOf(event), found.plugin));
  }

  private async firstOverheard(overhearing: Overhearing): Promise<Found | null> {
    for (const plugin of this.plugins) {
      if (!plugin.overhear || !mayOverhear(plugin, overhearing.event)) {
        continue;
      }
      const overheard = await plugin.overhear(overhearing);
      if (overheard) {
        return { overheard, plugin: plugin.name };
      }
    }
    return null;
  }

  private async routeReaction(event: Inbound, part: ReactionPart) {
    const target = await this.inbox.reactedTo(part.targetMessageId);
    if (!target || !target.action) {
      return;
    }
    const action = target.action;
    const handler = this.registry.actions.get(action.name);
    if (!handler) {
      return;
    }
    const at = await this.inbox.record(event);
    if (!at || at.conversationId !== target.conversationId) {
      return;
    }
    const source = { ...at, isGroup: event.isGroup, sender: event.sender, mentions: [] };
    const reaction = new ReactionMessageContext(this.chat, source, {
      emoji: part.emoji,
      added: part.type === "reaction",
      target: part.targetMessageId,
    });
    await handler(reaction, action.data);
    await this.afterTurn(finished("reaction", reaction, askerOf(event), null));
  }

  private async afterTurn(turn: FinishedTurn) {
    for (const plugin of this.plugins) {
      if (plugin.afterTurn) {
        await plugin.afterTurn(turn);
      }
    }
  }

  private async firstExpectation(heard: Heard): Promise<Expected | null> {
    const expected = await Promise.all(this.plugins.map((plugin) => expectOf(plugin, heard)));
    const first = expected.find(isExpected);
    if (!first) {
      return null;
    }
    return first;
  }

  private async sentText(deliveredId: string | undefined): Promise<string | null> {
    if (!deliveredId) {
      return null;
    }
    const parts = await this.inbox.sentParts(deliveredId);
    if (parts === null) {
      return null;
    }
    return PartUtils.partsText(parts);
  }

  private unheard(event: Inbound, address: Address): boolean {
    if (!event.isGroup || address !== "none") {
      return false;
    }
    if (this.plugins.some((plugin) => mayExpect(plugin, event))) {
      return false;
    }
    return event.replyTo === undefined;
  }

  private addressOf(event: Inbound, part: TextPart): Address {
    if (!event.isGroup) {
      return "direct";
    }
    if (this.trigger.startsWith(part.value) || this.mentionsSelf(part)) {
      return "direct";
    }
    if (this.trigger.isAddressed(part.value)) {
      return "passing";
    }
    return "none";
  }

  private mentionsSelf(part: TextPart): boolean {
    if (!part.mentions) {
      return false;
    }
    return part.mentions.some((mention) => this.self.includes(mention.address));
  }

  private othersMentioned(part: TextPart): Mention[] {
    if (!part.mentions) {
      return [];
    }
    return part.mentions.filter((mention) => !this.self.includes(mention.address));
  }
}

async function expectOf<X extends object>(
  plugin: Plugin<X>,
  heard: Heard,
): Promise<Expected | null> {
  if (!plugin.expect) {
    return null;
  }
  const expectation = await plugin.expect(heard);
  if (expectation === null) {
    return null;
  }
  return { expectation, plugin: plugin.name };
}

function isExpected(expected: Expected | null): expected is Expected {
  return expected !== null;
}

function mayOverhear<X extends object>(plugin: Plugin<X>, event: Inbound): boolean {
  if (!plugin.mayOverhear) {
    return false;
  }
  return plugin.mayOverhear(event);
}

function mayExpect<X extends object>(plugin: Plugin<X>, event: Inbound): boolean {
  if (!plugin.mayExpect) {
    return false;
  }
  return plugin.mayExpect(event);
}

function firstLook<X extends object>(plugin: Plugin<X>, event: Inbound): boolean {
  if (!plugin.firstLook) {
    return false;
  }
  return plugin.firstLook(event);
}

function commandOf<X extends object>(match: ExactMatch<X> | null) {
  if (!match) {
    return null;
  }
  return match.command;
}

function finished(
  kind: FinishedTurn["kind"],
  ctx: Context,
  asker: Asker,
  answeredBy: string | null,
): FinishedTurn {
  return { kind, ctx, asker, answeredBy };
}

function isReaction(part: InboundPart): part is ReactionPart {
  const reactionType = part.type === "reaction" || part.type === "reaction-removed";
  return reactionType && "emoji" in part;
}

function askerOf(event: Inbound): Asker {
  return { chatId: event.chatId, handle: event.sender };
}
