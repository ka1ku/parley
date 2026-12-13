import type { FirstMessage, Introduced, Part, Plugin, PluginApi } from "../../core/index.js";
import { cardCommand, type IntroTexts } from "./card-command.js";
import { introduce, type Introduction } from "./introduce.js";

export type IntroOptions<X extends object> = {
  introduction: Introduction;
  card: boolean;
  words?: string[];
  texts?: Partial<IntroTexts>;
  extras?: Partial<X>;
};

const CARD_WORDS = ["card", "contact", "contact card", "save", "number"];

const DEFAULT_TEXTS: IntroTexts = {
  noCard: "no contact card is set up yet",
  heresMyContact: "here's my contact",
  introduceTo: neutralIntroduceTo,
};

export function intro<X extends object>(options: IntroOptions<X>): Intro<X> {
  return new Intro<X>(options);
}

export class Intro<X extends object> implements Plugin<X> {
  readonly name = "intro";

  constructor(private readonly options: IntroOptions<X>) {}

  setup(api: PluginApi<X>) {
    api.command(
      cardCommand<X>({
        card: this.options.card,
        words: wordsOf(this.options.words),
        texts: { ...DEFAULT_TEXTS, ...this.options.texts },
        extras: extrasOf(this.options.extras),
      }),
    );
  }

  introduce = (parts: Part[], where: FirstMessage): Introduced => {
    return introduce(parts, this.options.introduction, where.isGroup);
  };
}

function wordsOf(words: string[] | undefined): string[] {
  if (words === undefined) {
    return CARD_WORDS;
  }
  return words;
}

function extrasOf<X extends object>(extras: Partial<X> | undefined): Partial<X> {
  if (extras === undefined) {
    return {};
  }
  return extras;
}

function neutralIntroduceTo(names: string): string {
  return `hey ${names}, here's my contact`;
}
