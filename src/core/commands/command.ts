import type { Context } from "../chat/context.js";
import type { Mention } from "../utils/mentions.js";

export type Input = { mentions: Mention[]; text?: string };

export type CommandCore<A> = {
  name: string;
  usage?: string;
  help?: string;
  groupOnly?: boolean;
  saidInGroup?: boolean;
  parse(rest: string, input: Input): A | "usage" | null;
  usageReply?: string;
  blocked?(ctx: Context): Promise<string | null>;
  insteadWhen?(ctx: Context, args: A): Promise<string | null>;
  run(ctx: Context, args: A): Promise<unknown>;
};

export type Command<A = unknown, X extends object = object> = CommandCore<A> & Partial<X>;

export type CommandSpec<A, X extends object = object> = Omit<CommandCore<A>, "parse"> &
  Partial<X> & {
    words?: string[];
    parse?: CommandCore<A>["parse"];
  };

export function command<A = Record<string, never>, X extends object = object>(
  spec: CommandSpec<A, X>,
): Command<unknown, X> {
  const { words, parse, ...rest } = spec;
  const complete = {
    usage: defaultUsage(words),
    ...rest,
    parse: parserFor(rest.name, parse, words),
  };
  return complete as unknown as Command<unknown, X>;
}

function phrase(rest: string) {
  return rest
    .toLowerCase()
    .replace(/[’‘]/g, "'")
    .replace(/[.!?]+$/, "")
    .trim();
}

function defaultUsage(words: string[] | undefined) {
  if (!words || !words[0]) {
    return undefined;
  }
  return words[0];
}

function parserFor<A>(
  name: string,
  parse: CommandCore<A>["parse"] | undefined,
  words: string[] | undefined,
): CommandCore<A>["parse"] {
  if (parse) {
    return parse;
  }
  if (!words) {
    throw new Error(`command "${name}" needs words or parse`);
  }
  return parseWords<A>(words);
}

function parseWords<A>(words: string[]): CommandCore<A>["parse"] {
  return new PhraseParser<A>(words).parse;
}

class PhraseParser<A> {
  private readonly phrases: Set<string>;

  constructor(words: string[]) {
    this.phrases = new Set(words.map(phrase));
  }

  parse = (rest: string): A | null => {
    if (this.phrases.has(phrase(rest))) {
      return {} as A;
    }
    return null;
  };
}
