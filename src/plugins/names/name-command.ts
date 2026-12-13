import type { CommandSpec, Context, Trigger } from "../../core/index.js";
import type { NameStore, NameTexts } from "./types.js";

export const NAME_COMMAND = "name";

export type NameArgs = { name: string };

type NameCommandParts<X extends object> = {
  store: NameStore;
  trigger: Trigger;
  texts: NameTexts;
  pattern: RegExp;
  usage: string;
  validName(wanted: string): string | null;
  extras: Partial<X>;
};

export function nameCommand<X extends object>(
  parts: NameCommandParts<X>,
): CommandSpec<NameArgs, X> {
  const naming = new NameCommand(parts);
  const spec: CommandSpec<NameArgs, X> = {
    name: NAME_COMMAND,
    usage: parts.usage,
    parse: naming.parse,
    ...parts.extras,
    run: naming.run,
  };
  return spec;
}

export async function saveName(
  store: NameStore,
  validName: (wanted: string) => string | null,
  handle: string,
  wanted: string,
): Promise<string | null> {
  const name = validName(wanted);
  if (!name) {
    return null;
  }
  await store.setName(handle, name, Date.now());
  return name;
}

class NameCommand<X extends object> {
  constructor(private readonly parts: NameCommandParts<X>) {}

  parse = (rest: string): NameArgs | null => {
    const match = rest.match(this.parts.pattern);
    if (!match || match[1] === undefined) {
      return null;
    }
    const wanted = match[1];
    if (!this.parts.validName(wanted) && !this.parts.trigger.startsWith(wanted)) {
      return null;
    }
    return { name: wanted };
  };

  run = async (ctx: Context, { name: wanted }: NameArgs) => {
    const { store, validName, texts } = this.parts;
    const name = await saveName(store, validName, ctx.sender, wanted);
    if (!name) {
      return ctx.reply(texts.pickAnother);
    }
    return ctx.reply(texts.got(name));
  };
}
