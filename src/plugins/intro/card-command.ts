import { type CommandSpec, type Context, ListUtils } from "../../core/index.js";

export type IntroTexts = {
  noCard: string;
  heresMyContact: string;
  introduceTo(names: string): string;
};

type CardCommandParts<X extends object> = {
  card: boolean;
  words: string[];
  texts: IntroTexts;
  extras: Partial<X>;
};

export function cardCommand<X extends object>(
  parts: CardCommandParts<X>,
): CommandSpec<Record<string, never>, X> {
  const sender = new CardSender(parts.card, parts.texts);
  const spec: CommandSpec<Record<string, never>, X> = {
    name: "card",
    words: parts.words,
    ...parts.extras,
    run: sender.sendCard,
  };
  return spec;
}

class CardSender {
  constructor(
    private readonly card: boolean,
    private readonly texts: IntroTexts,
  ) {}

  sendCard = async (ctx: Context) => {
    if (!this.card) {
      return ctx.reply(this.texts.noCard);
    }
    return ctx.send([{ type: "text", value: this.cardLine(ctx) }, { type: "contact" }]);
  };

  private cardLine(ctx: Context): string {
    const who = ctx.mentions.map((mention) => ctx.name(mention.address));
    if (!who.length) {
      return this.texts.heresMyContact;
    }
    return this.texts.introduceTo(ListUtils.list(who));
  }
}
