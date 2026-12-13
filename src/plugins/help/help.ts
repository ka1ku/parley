import {
  type CommandSpec,
  type Context,
  PartUtils,
  type Plugin,
  type PluginApi,
} from "../../core/index.js";

export type HelpTexts = {
  noNotes: string;
  lead: string;
  hello(shortHelp: string): string;
};

export type HelpOptions<X extends object> = {
  texts?: Partial<HelpTexts>;
  helloEveryMs?: number;
  helpWords?: string[];
  extras?: { help?: Partial<X>; hello?: Partial<X> };
};

const DEFAULT_TEXTS: HelpTexts = {
  noNotes: "ask me for help anytime",
  lead: "here's what you can say",
  hello: neutralHello,
};

const HELLO_EVERY_MS = 10 * 60_000;
const HELP_WORDS = ["help", "?"];

export function help<X extends object>(options: HelpOptions<X>): Help<X> {
  return new Help<X>(options);
}

export class Help<X extends object> implements Plugin<X> {
  readonly name = "help";
  private readonly texts: HelpTexts;
  private api: PluginApi<X> | null = null;

  constructor(private readonly options: HelpOptions<X>) {
    this.texts = { ...DEFAULT_TEXTS, ...options.texts };
  }

  setup(api: PluginApi<X>) {
    this.api = api;
    const extras = extrasOf(this.options.extras);
    const hello: CommandSpec<Record<string, never>, X> = {
      name: "hello",
      words: [""],
      ...partOf(extras.hello),
      run: this.sayHello,
    };
    const helping: CommandSpec<Record<string, never>, X> = {
      name: "help",
      words: this.helpWords(),
      ...partOf(extras.help),
      run: this.replyHelp,
    };
    api.command(hello);
    api.command(helping);
  }

  lines(): string[] {
    const notes = this.needApi().notes();
    if (notes.length === 0) {
      return [this.texts.noNotes];
    }
    return [[this.texts.lead, ...notes].join("\n")];
  }

  shortHelp(): string {
    const first = this.needApi()
      .commands()
      .find((cmd) => cmd.help);
    if (!first || !first.help) {
      return "";
    }
    return first.help;
  }

  private replyHelp = async (ctx: Context) => {
    return ctx.send(PartUtils.textParts(this.lines()));
  };

  private sayHello = async (ctx: Context) => {
    const window = Math.floor(this.needApi().now() / this.helloEveryMs());
    const key = `hello:${ctx.conversationId}:${window}`;
    const text = this.texts.hello(this.shortHelp());
    return ctx.chat.send(ctx.conversationId, key, [{ type: "text", value: text }]);
  };

  private helloEveryMs(): number {
    if (this.options.helloEveryMs === undefined) {
      return HELLO_EVERY_MS;
    }
    return this.options.helloEveryMs;
  }

  private helpWords(): string[] {
    if (this.options.helpWords === undefined) {
      return HELP_WORDS;
    }
    return this.options.helpWords;
  }

  private needApi(): PluginApi<X> {
    if (!this.api) {
      throw new Error("the help plugin isn't set up on a bot yet");
    }
    return this.api;
  }
}

type HelpExtras<X extends object> = NonNullable<HelpOptions<X>["extras"]>;

function extrasOf<X extends object>(extras: HelpExtras<X> | undefined): HelpExtras<X> {
  if (extras === undefined) {
    return {};
  }
  return extras;
}

function partOf<X extends object>(extras: Partial<X> | undefined): Partial<X> {
  if (extras === undefined) {
    return {};
  }
  return extras;
}

function neutralHello(shortHelp: string): string {
  return `hi, ${shortHelp}`;
}
