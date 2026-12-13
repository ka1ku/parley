import {
  KeyedLock,
  type Context,
  type Expectation,
  type FinishedTurn,
  type Heard,
  type Part,
  type Plugin,
  type PluginApi,
  type TextTurn,
} from "../../core/index.js";
import { NameLearner } from "./learn.js";
import { nameCommand, saveName } from "./name-command.js";
import type {
  NameHold,
  NameReader,
  NameStore,
  NameTexts,
  Person,
  QuietWhile,
} from "./types.js";

export type NamesOptions<X extends object> = {
  store: NameStore;
  ask: boolean;
  reader?: NameReader | null;
  validName(wanted: string): string | null;
  learnedName(tagText: string): string | null;
  quietWhile?: QuietWhile;
  texts?: Partial<NameTexts>;
  pattern?: RegExp;
  usage?: string;
  turnsBetweenAsks?: number;
  replyWindowMs?: number;
  extras?: Partial<X>;
};

const DEFAULT_TEXTS: NameTexts = {
  askDm: "hi, what should i call you?",
  askAgain: ["i still don't have a name for you. what should i call you?"],
  askAlong: "also what should i call you?",
  pickAnother: "pick a different name",
  got: neutralGot,
};

const NAME_PATTERN = /^(?:call me|name|my name is|change my name to)\s+(.+)$/i;
const NAME_USAGE = "call me <name>";
const TURNS_BETWEEN_ASKS = 5;
const REPLY_WINDOW_MS = 24 * 60 * 60_000;

export function names<X extends object>(options: NamesOptions<X>): Names<X> {
  return new Names<X>(options);
}

export class Names<X extends object> implements Plugin<X> {
  readonly name = "names";
  private hold: NameHold = neverHold;
  private readonly turns = new KeyedLock();
  private readonly store: NameStore;
  private readonly asking: boolean;
  private readonly reader: NameReader | null;
  private readonly validName: (wanted: string) => string | null;
  private readonly learner: NameLearner;
  private readonly quietWhile: QuietWhile;
  private readonly texts: NameTexts;
  private readonly options: NamesOptions<X>;
  private api: PluginApi<X> | null = null;

  constructor(options: NamesOptions<X>) {
    this.options = options;
    this.store = options.store;
    this.asking = options.ask;
    this.reader = readerOf(options.reader);
    this.validName = options.validName;
    this.learner = new NameLearner(options.store, options.learnedName);
    this.quietWhile = quietOf(options.quietWhile);
    this.texts = { ...DEFAULT_TEXTS, ...options.texts };
  }

  setup(api: PluginApi<X>) {
    this.api = api;
    api.command(
      nameCommand<X>({
        store: this.store,
        trigger: api.trigger,
        texts: this.texts,
        pattern: patternOf(this.options.pattern),
        usage: textOr(this.options.usage, NAME_USAGE),
        validName: this.validName,
        extras: extrasOf(this.options.extras),
      }),
    );
    api.use(this.learner.use);
  }

  holdWhile(check: NameHold) {
    this.hold = check;
  }

  async expect(heard: Heard): Promise<Expectation | null> {
    if (heard.event.isGroup) {
      return null;
    }
    const person = await this.store.person(heard.event.sender);
    if (!person || person.name || person.askedNameAt === null) {
      return null;
    }
    if (this.now() - person.askedNameAt >= this.replyWindowMs()) {
      return null;
    }
    return new NameAnswer(this);
  }

  answer = async (turn: TextTurn): Promise<boolean> => {
    if (turn.called || turn.exact || !this.reader) {
      return false;
    }
    const wanted = await this.reader.nameIn(turn.here, turn.text);
    if (!wanted) {
      return false;
    }
    const name = await this.saveLocked(turn.here.sender, wanted);
    if (!name) {
      return false;
    }
    await turn.here.reply(this.texts.got(name));
    return true;
  };

  async afterTurn(turn: FinishedTurn) {
    if (turn.answeredBy === this.name) {
      return;
    }
    if (await this.quietWhile(turn.asker)) {
      return;
    }
    await this.askIfNameless(turn.ctx);
  }

  askAlong = async (handle: string): Promise<string | null> => {
    if (!this.asking) {
      return null;
    }
    const release = await this.turns.acquire(handle);
    try {
      return await this.rememberAskingAlong(handle);
    } finally {
      release();
    }
  };

  askAlongParts = async (handle: string): Promise<Part[]> => {
    const question = await this.askAlong(handle);
    if (question === null) {
      return [];
    }
    return [{ type: "text", value: question, asksName: true }];
  };

  private async askIfNameless(ctx: Context) {
    if (!this.asking || !ctx.isGroup) {
      return;
    }
    const release = await this.turns.acquire(ctx.sender);
    try {
      await this.countOrAsk(ctx);
    } finally {
      release();
    }
  }

  private async countOrAsk(ctx: Context) {
    const person = await this.store.person(ctx.sender);
    if (person && person.name) {
      return;
    }
    if (await this.hold(ctx.sender)) {
      return;
    }
    const asks = asksOf(person);
    const turns = person ? person.turnsSinceAsk + 1 : 0;
    if (asks > 0 && turns < this.turnsBetweenAsks()) {
      return this.store.countTurn(ctx.sender, turns);
    }
    await this.store.rememberAsking(ctx.sender, this.now(), asks + 1);
    const question: Part = { type: "text", value: this.askingFor(asks), asksName: true };
    await ctx.chat.sendTo([ctx.sender], askKey(ctx.sender, asks), [question]);
  }

  private async rememberAskingAlong(handle: string): Promise<string | null> {
    const person = await this.store.person(handle);
    if (person && person.name) {
      return null;
    }
    await this.store.rememberAsking(handle, this.now(), asksOf(person) + 1);
    return this.texts.askAlong;
  }

  private async saveLocked(handle: string, wanted: string) {
    const release = await this.turns.acquire(handle);
    try {
      return await saveName(this.store, this.validName, handle, wanted);
    } finally {
      release();
    }
  }

  private askingFor(asks: number): string {
    if (asks === 0) {
      return this.texts.askDm;
    }
    const again = this.texts.askAgain;
    return again[(asks - 1) % again.length];
  }

  private turnsBetweenAsks(): number {
    return numberOr(this.options.turnsBetweenAsks, TURNS_BETWEEN_ASKS);
  }

  private replyWindowMs(): number {
    return numberOr(this.options.replyWindowMs, REPLY_WINDOW_MS);
  }

  private now(): number {
    if (!this.api) {
      throw new Error("the names plugin isn't set up on a bot yet");
    }
    return this.api.now();
  }
}

class NameAnswer<X extends object> implements Expectation {
  constructor(private readonly names: Names<X>) {}

  answer = (turn: TextTurn): Promise<boolean> => {
    return this.names.answer(turn);
  };
}

function asksOf(person: Person | null): number {
  if (!person) {
    return 0;
  }
  return person.nameAsks;
}

function askKey(handle: string, asks: number) {
  if (asks === 0) {
    return `ask-name:${handle}`;
  }
  return `ask-name:${handle}:${asks + 1}`;
}

async function neverHold(): Promise<boolean> {
  return false;
}

async function neverQuiet(): Promise<boolean> {
  return false;
}

function quietOf(quietWhile: QuietWhile | undefined): QuietWhile {
  if (quietWhile === undefined) {
    return neverQuiet;
  }
  return quietWhile;
}

function readerOf(reader: NameReader | null | undefined): NameReader | null {
  if (reader === undefined) {
    return null;
  }
  return reader;
}

function patternOf(pattern: RegExp | undefined): RegExp {
  if (pattern === undefined) {
    return NAME_PATTERN;
  }
  return pattern;
}

function extrasOf<X extends object>(extras: Partial<X> | undefined): Partial<X> {
  if (extras === undefined) {
    return {};
  }
  return extras;
}

function textOr(value: string | undefined, fallback: string): string {
  if (value === undefined) {
    return fallback;
  }
  return value;
}

function numberOr(value: number | undefined, fallback: number): number {
  if (value === undefined) {
    return fallback;
  }
  return value;
}

function neutralGot(name: string): string {
  return `got it, ${name}`;
}
