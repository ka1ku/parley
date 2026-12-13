import type {
  Asker,
  Command,
  Context,
  Expectation,
  Heard,
  Inbound,
  Plugin,
  PluginApi,
  TextTurn,
} from "../../core/index.js";
import {
  DraftUtils,
} from "../utils/drafts.js";
import type {
  Draft,
  DraftPatterns,
  DraftReader,
  DraftStore,
  DraftTexts,
  SlotReading,
  Slots,
  Turn,
} from "./types.js";

export type DraftsOptions<X extends object> = {
  store: DraftStore;
  slotsOf(command: Command<unknown, X>): Slots | null;
  reader?: DraftReader | null;
  botLabel?: string;
  texts?: Partial<DraftTexts>;
  patterns?: Partial<DraftPatterns>;
  draftMs?: number;
  maxTurns?: number;
  maxMisses?: number;
};

const DEFAULT_TEXTS: DraftTexts = {
  notCaught: "sorry, i didn't get that",
  forgotten: "ok, forget it",
  gaveUp: "no problem, ask again whenever you're ready",
  numberHint: " like 10",
  exampleMarker: " like ",
  stillNeeded: neutralStillNeeded,
};

const DEFAULT_PATTERNS: DraftPatterns = {
  neverMind: /^(nvm|never ?mind|forget it|cancel|stop)\b/i,
  amount: /^\$?\s*(\d+(?:\.\d{1,2})?)$/i,
  numberWord: /\b(one|two|three|four|five|six|seven|eight|nine|ten)\b/,
};

const DRAFT_MS = 10 * 60_000;
const MAX_TURNS = 8;
const MAX_MISSES = 3;

type Step = { ctx: Context; here: Context; asker: Asker };

export function drafts<X extends object>(options: DraftsOptions<X>): Drafts<X> {
  return new Drafts<X>(options);
}

export class Drafts<X extends object> implements Plugin<X> {
  readonly name = "drafts";
  private readonly waitingOn = new Set<string>();
  private loading: Promise<boolean> | null = null;
  private loaded = false;
  private api: PluginApi<X> | null = null;
  private readonly store: DraftStore;
  private readonly slotsOf: (command: Command<unknown, X>) => Slots | null;
  private readonly reader: DraftReader | null;
  private readonly botLabel: string;
  private readonly texts: DraftTexts;
  private readonly patterns: DraftPatterns;
  private readonly draftMs: number;
  private readonly maxTurns: number;
  private readonly maxMisses: number;

  constructor(options: DraftsOptions<X>) {
    this.store = options.store;
    this.slotsOf = options.slotsOf;
    this.reader = readerOf(options.reader);
    this.botLabel = textOr(options.botLabel, "bot");
    this.texts = { ...DEFAULT_TEXTS, ...options.texts };
    this.patterns = { ...DEFAULT_PATTERNS, ...options.patterns };
    this.draftMs = numberOr(options.draftMs, DRAFT_MS);
    this.maxTurns = numberOr(options.maxTurns, MAX_TURNS);
    this.maxMisses = numberOr(options.maxMisses, MAX_MISSES);
  }

  setup(api: PluginApi<X>) {
    this.api = api;
  }

  ready = async () => {
    if (this.loaded) {
      return;
    }
    if (!this.loading) {
      this.loading = this.loadWaiting();
    }
    const loaded = await this.loading;
    this.loading = null;
    this.loaded = loaded;
  };

  async reload() {
    this.loaded = false;
    await this.ready();
  }

  mayExpect(event: Inbound): boolean {
    return this.mayHave({ chatId: event.chatId, handle: event.sender });
  }

  async expect(heard: Heard): Promise<Expectation | null> {
    const draft = await this.open(heard.asker);
    if (draft === null) {
      return null;
    }
    return new DraftAnswer(this, draft);
  }

  isAsking = async (asker: Asker): Promise<boolean> => {
    const draft = await this.open(asker);
    return draft !== null;
  };

  async drop(asker: Asker) {
    this.waitingOn.delete(keyOf(asker));
    await this.store.drop(asker);
  }

  async begin(ctx: Context, here: Context, reading: SlotReading, text: string, asker: Asker) {
    const turns: Turn[] = [{ from: "them", text }];
    return this.advance({ ctx, here, asker }, reading, turns, false);
  }

  async answer(turn: TextTurn, draft: Draft): Promise<boolean> {
    if (turn.exact || !answersTheDraft(draft, turn.repliedTo)) {
      await this.drop(turn.asker);
      return false;
    }
    await this.reply(turn, draft);
    return true;
  }

  private mayHave(asker: Asker): boolean {
    if (!this.loaded) {
      return true;
    }
    return this.waitingOn.has(keyOf(asker));
  }

  private async open(asker: Asker): Promise<Draft | null> {
    await this.ready();
    if (!this.mayHave(asker)) {
      return null;
    }
    const found = await this.store.open(asker);
    if (!found) {
      this.waitingOn.delete(keyOf(asker));
      return null;
    }
    if (found.expiresAt <= this.now()) {
      await this.drop(asker);
      return null;
    }
    return found.draft;
  }

  private async reply(turn: TextTurn, draft: Draft) {
    const step = { ctx: turn.ctx, here: turn.here, asker: turn.asker };
    const said = turn.direct ? turn.rest : turn.text;
    if (this.patterns.neverMind.test(said)) {
      await this.drop(turn.asker);
      return turn.here.reply(this.texts.forgotten);
    }
    const found = this.commandNamed(draft.command);
    if (!found) {
      await this.drop(turn.asker);
      return;
    }
    const turns = DraftUtils.recent([...draft.turns, { from: "them", text: said }], this.maxTurns);
    const filled = DraftUtils.fillAsked(found.slots, draft, said, this.patterns);
    if (filled) {
      return this.advance(step, { command: draft.command, fields: filled }, turns, true);
    }
    return this.readReply(turn, step, found.slots, { ...draft, turns }, said);
  }

  private async readReply(turn: TextTurn, step: Step, slots: Slots, draft: Draft, said: string) {
    const result = await this.readOrFail(turn, draft, said);
    if (result === "quiet") {
      return;
    }
    if (result === "none" && !turn.direct) {
      return;
    }
    if (typeof result === "object" && "command" in result) {
      return this.carryOn(step, slots, draft, result, said);
    }
    if (typeof result === "object" && "say" in result) {
      return this.miss(step, slots, draft, result.say);
    }
    return this.miss(step, slots, draft, null);
  }

  private async readOrFail(turn: TextTurn, draft: Draft, said: string) {
    if (!this.reader) {
      return "failed" as const;
    }
    const conversation = { turns: draft.turns.slice(0, -1), draft: DraftUtils.summaryOf(draft) };
    return this.reader.read(turn, { text: said, conversation });
  }

  private async carryOn(
    step: Step,
    slots: Slots,
    draft: Draft,
    result: SlotReading,
    said: string,
  ) {
    if (result.command !== draft.command) {
      return this.advance(step, result, draft.turns, true);
    }
    const known = DraftUtils.groundedIn(slots, draft.known, result.fields, said, this.patterns);
    if (JSON.stringify(known) !== JSON.stringify(draft.known)) {
      const reading = { command: draft.command, fields: known };
      return this.advance(step, reading, draft.turns, true);
    }
    return this.miss(step, slots, draft, null);
  }

  private async advance(step: Step, reading: SlotReading, turns: Turn[], saved: boolean) {
    const { ctx, here, asker } = step;
    const found = this.commandNamed(reading.command);
    if (!found) {
      await this.dropIfSaved(asker, saved);
      return here.reply(this.texts.notCaught);
    }
    const { cmd, slots } = found;
    const input = { mentions: ctx.mentions, text: DraftUtils.latestFromThem(turns) };
    const args = slots.toArgs(reading.fields, input);
    if (args !== null) {
      await this.dropIfSaved(asker, saved);
      return this.needApi().run(ctx, here, cmd, args);
    }
    const question = questionOf(slots, reading.fields, input);
    if (!question) {
      await this.dropIfSaved(asker, saved);
      return here.reply(this.texts.notCaught);
    }
    const refusal = this.needApi().refusalFor(here, cmd);
    if (refusal) {
      await this.dropIfSaved(asker, saved);
      return here.reply(refusal);
    }
    const blocked = cmd.blocked ? await cmd.blocked(ctx) : null;
    if (blocked) {
      await this.dropIfSaved(asker, saved);
      return here.reply(blocked);
    }
    await this.save(asker, {
      command: cmd.name,
      known: reading.fields,
      asking: DraftUtils.askedField(slots, reading.fields),
      question,
      turns: DraftUtils.recent([...turns, { from: this.botLabel, text: question }], this.maxTurns),
      misses: 0,
    });
    return here.reply(question);
  }

  private async miss(step: Step, slots: Slots, draft: Draft, say: string | null) {
    const misses = draft.misses + 1;
    if (misses >= this.maxMisses) {
      await this.drop(step.asker);
      return step.here.reply(this.texts.gaveUp);
    }
    const text = say ?? DraftUtils.stillNeeded(slots, draft, this.texts);
    await this.save(step.asker, {
      ...draft,
      turns: DraftUtils.recent([...draft.turns, { from: this.botLabel, text }], this.maxTurns),
      misses,
    });
    return step.here.reply(text);
  }

  private commandNamed(name: string) {
    const cmd = this.needApi().named(name);
    if (!cmd) {
      return null;
    }
    const slots = this.slotsOf(cmd);
    if (!slots) {
      return null;
    }
    return { cmd, slots };
  }

  private async dropIfSaved(asker: Asker, saved: boolean) {
    if (saved) {
      await this.drop(asker);
    }
  }

  private async save(asker: Asker, draft: Draft) {
    await this.store.save(asker, draft, this.now() + this.draftMs);
    this.waitingOn.add(keyOf(asker));
  }

  private async loadWaiting(): Promise<boolean> {
    try {
      const askers = await this.store.waiting(this.now());
      this.waitingOn.clear();
      for (const asker of askers) {
        this.waitingOn.add(keyOf(asker));
      }
      return true;
    } catch (error) {
      this.needApi().reporter.report("open drafts", error);
      return false;
    }
  }

  private now(): number {
    return this.needApi().now();
  }

  private needApi(): PluginApi<X> {
    if (!this.api) {
      throw new Error("the drafts plugin isn't set up on a bot yet");
    }
    return this.api;
  }
}

class DraftAnswer<X extends object> implements Expectation {
  constructor(
    private readonly drafts: Drafts<X>,
    private readonly draft: Draft,
  ) {}

  answer = (turn: TextTurn): Promise<boolean> => {
    return this.drafts.answer(turn, this.draft);
  };
}

function answersTheDraft(draft: Draft, repliedTo: string | null): boolean {
  if (repliedTo === null) {
    return true;
  }
  return repliedTo.includes(draft.question);
}

function questionOf(
  slots: Slots,
  fields: Record<string, unknown>,
  input: { mentions: Context["mentions"]; text?: string },
): string | null | undefined {
  if (!slots.ask) {
    return undefined;
  }
  return slots.ask(fields, input);
}

function keyOf(asker: Asker): string {
  return `${asker.chatId}\n${asker.handle}`;
}

function readerOf(reader: DraftReader | null | undefined): DraftReader | null {
  if (reader === undefined) {
    return null;
  }
  return reader;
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

function neutralStillNeeded(summary: string, ask: string): string {
  return `ok, ${summary}. ${ask}`;
}
