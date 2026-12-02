export type Trigger = {
  readonly word: string;
  isAddressed(text: string): boolean;
  startsWith(text: string): boolean;
  after(text: string): string;
};

export type TriggerOptions = { greetings?: readonly string[] };

export const DEFAULT_GREETINGS: readonly string[] = [
  "hey",
  "hi",
  "hello",
  "yo",
  "ayo",
  "ok",
  "okay",
  "oi",
  "sup",
  "so",
  "and",
  "also",
  "ya",
  "yeah",
];

export class TriggerUtils {
  static createTrigger(word: string, options: TriggerOptions = {}): Trigger {
    return new WordTrigger(word, TriggerUtils.greetingsOf(options));
  }

  private static greetingsOf(options: TriggerOptions): readonly string[] {
    if (options.greetings === undefined) {
      return DEFAULT_GREETINGS;
    }
    return options.greetings;
  }
}

class WordTrigger implements Trigger {
  private readonly leading: RegExp;
  private readonly anyWord: RegExp;
  private readonly anywhere: RegExp;

  constructor(
    readonly word: string,
    greetings: readonly string[],
  ) {
    const greeting = greetings.join("|");
    this.leading = new RegExp(`^\\s*(?:(?:${greeting})[\\s,!]+)?@?${word}\\b[\\s,:!.?-]*`, "i");
    this.anyWord = new RegExp(`\\b${word}\\b`, "i");
    this.anywhere = new RegExp(`[\\s,]*@?\\b${word}\\b[,:!.?]*`, "i");
  }

  isAddressed = (text: string): boolean => {
    return this.anyWord.test(text);
  };

  startsWith = (text: string): boolean => {
    return this.leading.test(text);
  };

  after = (text: string): string => {
    if (this.startsWith(text)) {
      return text.replace(this.leading, "").trim();
    }
    return text.replace(this.anywhere, " ").replace(/\s+/g, " ").trim();
  };
}
