import { createChat } from "../chat/chat.js";
import type { ActionHandler, Chat, Context, Middleware } from "../chat/context.js";
import { command, type Command, type CommandSpec } from "../commands/command.js";
import { Lanes } from "../concurrency/lanes.js";
import { createReporter, type Reporter } from "../errors/reporter.js";
import { Outbox } from "../outbox/outbox.js";
import type { SentLog } from "../outbox/sent-log.js";
import type { FirstMessage, Introduced, OutboxLike } from "../outbox/types.js";
import type { CoreStores, Recorded } from "../store/types.js";
import type { Part } from "../utils/parts.js";
import type { Trigger } from "../utils/trigger.js";
import type { Capabilities, Inbound, Transport } from "../transport/types.js";
import { KnownChats } from "./directory.js";
import type { ChatDirectory, Gate, Plugin, PluginApi, Timer } from "./plugin.js";
import { Registry } from "./registry.js";
import { Router, type DmScope } from "./router.js";
import { DEFAULT_TEXTS, type CoreTexts } from "./texts.js";
import { runTimer } from "./timers.js";

export type BotOptions<X extends object = object> = {
  stores: CoreStores;
  trigger: Trigger;
  self?: string[];
  plugins?: Plugin<X>[];
  texts?: Partial<CoreTexts>;
  dmScope?: DmScope;
  reporter?: Reporter;
  now?: () => number;
  chatsAtOnce?: number;
  drainEveryMs?: number;
} & (
  | { transport: Transport; sentLog?: SentLog; outbox?: undefined }
  | { outbox: OutboxLike; transport?: undefined }
);

const CHATS_AT_ONCE = 8;
const DRAIN_INTERVAL_MS = 5_000;

type Settings<X extends object> = {
  stores: CoreStores;
  trigger: Trigger;
  self: string[];
  plugins: Plugin<X>[];
  texts: CoreTexts;
  dmScope: DmScope;
  reporter: Reporter;
  now: () => number;
  chatsAtOnce: number;
  drainEveryMs: number;
  transport: Transport | undefined;
  outbox: OutboxLike;
};

export function createBot<X extends object = object>(options: BotOptions<X>): Bot<X> {
  const bot = new Bot<X>(settingsFrom(options));
  bot.setUpPlugins();
  return bot;
}

export class Bot<X extends object = object> {
  readonly chat: Chat;
  readonly chats: ChatDirectory = new KnownChats();
  readonly trigger: Trigger;
  readonly reporter: Reporter;
  readonly now: () => number;
  private readonly registry: Registry<X>;
  private readonly router: Router<X>;
  private readonly plugins: Plugin<X>[];
  private readonly outbox: OutboxLike;
  private readonly transport: Transport | undefined;
  private readonly chatsAtOnce: number;
  private readonly drainEveryMs: number;
  private readonly timers: Timer[] = [];
  private readonly running: ReturnType<typeof setInterval>[] = [];
  private readonly starting: (() => Promise<unknown>)[] = [];
  private readonly gates: Gate[] = [];
  private readonly inbox: CoreStores["inbox"];

  constructor(settings: Settings<X>) {
    this.trigger = settings.trigger;
    this.reporter = settings.reporter;
    this.now = settings.now;
    this.plugins = settings.plugins;
    this.outbox = settings.outbox;
    this.transport = settings.transport;
    this.chatsAtOnce = settings.chatsAtOnce;
    this.drainEveryMs = settings.drainEveryMs;
    const stores = settings.stores;
    this.chat = createChat({
      actions: stores.inbox,
      people: stores.people,
      outbox: settings.outbox,
      trigger: settings.trigger,
    });
    this.registry = new Registry<X>(settings.texts);
    this.router = new Router<X>({
      inbox: stores.inbox,
      chat: this.chat,
      chats: this.chats,
      registry: this.registry,
      plugins: settings.plugins,
      trigger: settings.trigger,
      self: settings.self,
      dmScope: settings.dmScope,
      notUnderstood: settings.texts.notUnderstood,
    });
    this.inbox = stores.inbox;
  }

  readonly record = (event: Inbound): Promise<Recorded | null> => {
    return this.inbox.record(event);
  };

  setUpPlugins() {
    const api = new BotApi<X>(this, this.registry);
    for (const plugin of this.plugins) {
      if (plugin.setup) {
        plugin.setup(api);
      }
    }
  }

  command<A>(spec: CommandSpec<A, X>) {
    this.registry.addCommand(command<A, X>(spec));
    return this;
  }

  action(actionName: string, handler: ActionHandler) {
    this.registry.actions.set(actionName, handler);
    return this;
  }

  use(fn: Middleware) {
    this.registry.middleware.push(fn);
    return this;
  }

  note(line: string) {
    this.registry.addNote(line);
    return this;
  }

  onStart(run: () => Promise<unknown>) {
    this.starting.push(run);
    return this;
  }

  onlyWhen(gate: Gate) {
    this.gates.push(gate);
    return this;
  }

  every(ms: number, label: string, run: () => Promise<unknown>) {
    this.timers.push({ ms, label, run });
    return this;
  }

  commands(): Command<unknown, X>[] {
    return this.registry.all();
  }

  named(name: string): Command<unknown, X> | undefined {
    return this.registry.named(name);
  }

  notes(): readonly string[] {
    return this.registry.allNotes();
  }

  get capabilities(): Capabilities | null {
    if (!this.transport) {
      return null;
    }
    return this.transport.capabilities;
  }

  handle = async (event: Inbound): Promise<void> => {
    await this.router.ready();
    if (!this.router.mightRead(event) && !this.router.needsFirstLook(event)) {
      return;
    }
    for (const gate of this.gates) {
      if (!(await gate.allows(event))) {
        return;
      }
    }
    await this.router.route(event);
  };

  readonly allowsGroup = async (chatId: string, members: string[]) => {
    for (const gate of this.gates) {
      if (!(await gate.allowsGroup(chatId, members))) {
        return false;
      }
    }
    return true;
  };

  async start() {
    if (!this.transport) {
      throw new Error("start needs a transport");
    }
    await this.router.ready();
    for (const run of this.starting) {
      await run();
    }
    const lanes = new InboundLanes(this.chatsAtOnce, this.handle);
    await this.transport.watch(lanes.add);
    for (const timer of [this.drainTimer(), ...this.timers]) {
      runTimer(timer, this.reporter);
      this.running.push(setInterval(runTimer, timer.ms, timer, this.reporter));
    }
  }

  async stop() {
    for (const interval of this.running.splice(0)) {
      clearInterval(interval);
    }
    if (this.transport) {
      await this.transport.close();
    }
  }

  readonly drainOutbox = async (): Promise<void> => {
    await this.outbox.drain();
  };

  private drainTimer(): Timer {
    return { ms: this.drainEveryMs, label: "outbox drain", run: this.drainOutbox };
  }
}

class BotApi<X extends object> implements PluginApi<X> {
  constructor(
    private readonly bot: Bot<X>,
    private readonly registry: Registry<X>,
  ) {}

  get chat() {
    return this.bot.chat;
  }

  get chats() {
    return this.bot.chats;
  }

  get trigger() {
    return this.bot.trigger;
  }

  get reporter() {
    return this.bot.reporter;
  }

  get now() {
    return this.bot.now;
  }

  get capabilities() {
    return this.bot.capabilities;
  }

  readonly command = <A>(spec: CommandSpec<A, X>) => {
    this.registry.addPluginCommand(command<A, X>(spec));
  };

  readonly action = (actionName: string, handler: ActionHandler) => {
    this.bot.action(actionName, handler);
  };

  readonly use = (middleware: Middleware) => {
    this.bot.use(middleware);
  };

  readonly every = (ms: number, label: string, run: () => Promise<unknown>) => {
    this.bot.every(ms, label, run);
  };

  readonly onStart = (run: () => Promise<unknown>) => {
    this.bot.onStart(run);
  };

  readonly gate = (gate: Gate) => {
    this.bot.onlyWhen(gate);
  };

  readonly commands = () => {
    return this.bot.commands();
  };

  readonly named = (name: string) => {
    return this.bot.named(name);
  };

  readonly notes = () => {
    return this.bot.notes();
  };

  readonly run = (group: Context, here: Context, cmd: Command<unknown, X>, args: unknown) => {
    return this.registry.run(group, here, cmd, args);
  };

  readonly refusalFor = (here: Context, cmd: Command<unknown, X>) => {
    return this.registry.wrongPlace(here, cmd);
  };

  readonly allowsGroup = (chatId: string, members: string[]) => {
    return this.bot.allowsGroup(chatId, members);
  };

  readonly record = (event: Inbound) => {
    return this.bot.record(event);
  };
}

class InboundLanes {
  private readonly lanes: Lanes<Inbound>;

  constructor(limit: number, handle: (event: Inbound) => Promise<void>) {
    this.lanes = new Lanes({ limit, keyOf: chatOf, handle, onError: logInboundError });
  }

  add = (event: Inbound): void => {
    this.lanes.add(event);
  };
}

class PluginIntroducer<X extends object> {
  constructor(private readonly plugin: Plugin<X>) {}

  introduce = (parts: Part[], where: FirstMessage): Introduced => {
    if (!this.plugin.introduce) {
      return { parts, introduced: false };
    }
    return this.plugin.introduce(parts, where);
  };
}

function settingsFrom<X extends object>(options: BotOptions<X>): Settings<X> {
  const plugins = pluginsOf(options.plugins);
  const reporter = reporterOf(options.reporter);
  return {
    stores: options.stores,
    trigger: options.trigger,
    self: listOf(options.self),
    plugins,
    texts: { ...DEFAULT_TEXTS, ...options.texts },
    dmScope: dmScopeOf(options.dmScope),
    reporter,
    now: clockOf(options.now),
    chatsAtOnce: numberOr(options.chatsAtOnce, CHATS_AT_ONCE),
    drainEveryMs: numberOr(options.drainEveryMs, DRAIN_INTERVAL_MS),
    transport: options.transport,
    outbox: outboxFor(options, plugins, reporter),
  };
}

function outboxFor<X extends object>(
  options: BotOptions<X>,
  plugins: Plugin<X>[],
  reporter: Reporter,
): OutboxLike {
  if (options.transport) {
    return new Outbox({
      store: options.stores.outbox,
      sender: options.transport,
      sentLog: options.sentLog,
      introduce: introducerOf(plugins),
      reporter,
    });
  }
  if (!options.outbox) {
    throw new Error("createBot needs a transport or an outbox");
  }
  return options.outbox;
}

function introducerOf<X extends object>(plugins: Plugin<X>[]) {
  const introducing = plugins.filter((plugin) => plugin.introduce);
  if (introducing.length > 1) {
    throw new Error("only one plugin may introduce the bot");
  }
  const [plugin] = introducing;
  if (!plugin) {
    return undefined;
  }
  return new PluginIntroducer(plugin).introduce;
}

function reporterOf(reporter: Reporter | undefined): Reporter {
  if (reporter === undefined) {
    return createReporter();
  }
  return reporter;
}

function pluginsOf<X extends object>(plugins: Plugin<X>[] | undefined): Plugin<X>[] {
  if (!plugins) {
    return [];
  }
  return plugins;
}

function listOf(values: string[] | undefined): string[] {
  if (!values) {
    return [];
  }
  return values;
}

function dmScopeOf(dmScope: DmScope | undefined): DmScope {
  if (dmScope === undefined) {
    return "dm";
  }
  return dmScope;
}

function clockOf(now: (() => number) | undefined): () => number {
  if (now === undefined) {
    return Date.now;
  }
  return now;
}

function numberOr(value: number | undefined, fallback: number): number {
  if (value === undefined) {
    return fallback;
  }
  return value;
}

function chatOf(event: Inbound): string {
  return event.chatId;
}

function logInboundError(event: Inbound, error: unknown) {
  console.error("inbound", event.messageId, error);
}
