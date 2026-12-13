import type { ActionHandler, Chat, Context, Middleware } from "../chat/context.js";
import type { Command, CommandSpec } from "../commands/command.js";
import type { Reporter } from "../errors/reporter.js";
import type { FirstMessage, Introduced } from "../outbox/types.js";
import type { Recorded } from "../store/types.js";
import type { Mention } from "../utils/mentions.js";
import type { Part } from "../utils/parts.js";
import type { Trigger } from "../utils/trigger.js";
import type { Capabilities, Inbound } from "../transport/types.js";

export type Address = "direct" | "passing" | "none";

export type Asker = { chatId: string; handle: string };

export type Timer = { ms: number; label: string; run: () => Promise<unknown> };

export interface Gate {
  allows(event: Inbound): Promise<boolean>;
  allowsGroup(chatId: string, members: string[]): Promise<boolean>;
}

export type ChatDirectory = {
  conversationOf(chatId: string): string | null;
  has(chatId: string): boolean;
  remember(chatId: string, conversationId: string): void;
};

export type Heard = {
  event: Inbound;
  text: string;
  address: Address;
  asker: Asker;
};

export type TextTurn = Heard & {
  rest: string;
  bare: string;
  mentions: Mention[];
  repliedTo: string | null;
  called: boolean;
  direct: boolean;
  exact: boolean;
  usage: Command | null;
  here: Context;
  ctx: Context;
};

export type Expectation = {
  answer(turn: TextTurn): Promise<boolean>;
};

export type Overhearing = {
  event: Inbound;
  text: string;
  mentions: Mention[];
  conversationId: string;
  ctx: Context;
};

export type Overheard = {
  act(ctx: Context): Promise<unknown>;
};

export type FinishedTurn = {
  kind: "text" | "reaction" | "overheard";
  ctx: Context;
  asker: Asker;
  answeredBy: string | null;
};

export interface Plugin<X extends object = object> {
  readonly name: string;
  setup?(api: PluginApi<X>): void;
  ready?(): Promise<void>;
  firstLook?(event: Inbound): boolean;
  mayExpect?(event: Inbound): boolean;
  mayOverhear?(event: Inbound): boolean;
  beforeRoute?(event: Inbound): Promise<void>;
  afterRoute?(event: Inbound): Promise<void>;
  expect?(heard: Heard): Promise<Expectation | null>;
  overhear?(heard: Overhearing): Promise<Overheard | null>;
  unmatched?(turn: TextTurn): Promise<boolean>;
  afterTurn?(turn: FinishedTurn): Promise<void>;
  introduce?(parts: Part[], where: FirstMessage): Introduced;
}

export type PluginApi<X extends object = object> = {
  readonly chat: Chat;
  readonly chats: ChatDirectory;
  readonly trigger: Trigger;
  readonly reporter: Reporter;
  readonly now: () => number;
  readonly capabilities: Capabilities | null;
  readonly command: <A>(spec: CommandSpec<A, X>) => void;
  readonly action: (name: string, handler: ActionHandler) => void;
  readonly use: (middleware: Middleware) => void;
  readonly every: (ms: number, label: string, run: () => Promise<unknown>) => void;
  readonly onStart: (run: () => Promise<unknown>) => void;
  readonly gate: (gate: Gate) => void;
  readonly commands: () => Command<unknown, X>[];
  readonly named: (name: string) => Command<unknown, X> | undefined;
  readonly notes: () => readonly string[];
  readonly run: (
    group: Context,
    here: Context,
    cmd: Command<unknown, X>,
    args: unknown,
  ) => Promise<unknown>;
  readonly refusalFor: (here: Context, cmd: Command<unknown, X>) => string | null;
  readonly allowsGroup: (chatId: string, members: string[]) => Promise<boolean>;
  readonly record: (event: Inbound) => Promise<Recorded | null>;
};
