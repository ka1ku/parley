# Parley: extracting Mushy's chat framework into an SDK

Status: implemented (phases 0–5; deviations in §6). Branch `parley`. Base commit `7d9596b`.

**After phase 5: `@parley/supabase` was folded into `@mushy/core/storage`.** Its stores ran
on Mushy's own tables and RPCs (`mushy_removed`, `beta_allows`, `release_mode`) and shipped no
migrations, so no other app could use it. Parley now owns only the store interfaces and memory
stores; the Supabase versions are Mushy's, typed by the generated `db/types.ts` (the hand-kept
`ParleySchema` and its guard test are gone). Where this document says `@parley/supabase`, read
`@mushy/core/storage`.
Audience: the agents that implement it. Everything here is grounded in the code at that commit;
file paths are relative to the repo root.

Baseline at `7d9596b` (`npm test`): `@mushy/core` 49 tests, `@mushy/bot` 290, `@mushy/pay` 46
(385 total), all passing.

## 0. What moves, what stays

Decided by the owner (not revisited here):

- SDK name **Parley**, npm scope `@parley/*`, workspace packages in this monorepo, TS source with
  no build step (like `@mushy/core`).
- `@parley/core` is lean: transport interface + capabilities, inbound routing + per-chat lanes,
  commands + exact parsing, the outbox, reactions-to-actions, storage interfaces + an in-memory
  store, plugin hooks, timers. No database, no iMessage, no AI, no Node-only APIs, no Mushy
  wording.
- `@parley/plugins`: drafts, names, intro + contact card, access gate, groups (greeting +
  memberships), help/hello. Built only on core's public hooks; every text and timing is an
  option.
- `@parley/imessage`: the iMessage transport, the sent-log file, the private-API helper script,
  the kit fork dependency.
- `@parley/supabase`: every core and plugin storage interface against today's tables and RPCs,
  runtime-neutral (the pay worker enqueues texts), plus the Realtime wake-up helper.
- `@parley/testing`: fake transport, memory-store wiring, conversation helpers.
- Stays in `apps/bot`: the AI layer (reader, `understand/`, Fireworks, recent-chat context, the
  AI side of addressing), the engine, games, money, review, eval, all wording, style rules, beta
  tester data. `@mushy/core` stays Mushy's domain; its chat-generic modules move to Parley.
- Behavior must not change: same texts, same order, same concurrency guarantees, same database.

Design principles used below:

1. **Core owns the pipeline, plugins own decisions.** The `Router` in
   `apps/bot/src/conversation/routing.ts` becomes a fixed pipeline in core with named hook points.
   Every Mushy-specific branch in it today (drafts, name answers, greeting, membership sync,
   result-question listening, the model) becomes a plugin hook implementation. Section 2.1.9 maps
   every line of `routeText` to its new home.
2. **Commands carry an open extension slot.** Core's `Command<A, X>` is generic over an extension
   object `X`. Mushy sets `X = { understand?: Understand }`, so the bet's `understand` blocks stay
   exactly where they are; core never reads them.
3. **Storage is split by concern.** Each component depends only on the interface slice it uses.
   `@parley/supabase` implements every slice with today's exact queries (same tables, same column
   lists, same RPCs); the memory store implements them for tests.
4. **Wording is configuration.** Every user-visible string a Parley package can send is an option.
   Parley ships neutral English defaults; Mushy passes every one of its own strings from one file
   (`apps/bot/src/wording.ts`), and a test pins that Mushy passes them all.

---

## 1. Packages

### 1.1 Layout

```
packages/parley/
  core/       @parley/core
  plugins/    @parley/plugins
  supabase/   @parley/supabase
  imessage/   @parley/imessage
  testing/    @parley/testing
```

**Why `packages/parley/<pkg>` and not `packages/parley-<pkg>`:** the SDK is one unit with five
packages. One folder gives one workspace glob (`packages/parley/*`), one eslint glob
(`packages/parley/**`), one place for an SDK-level README later, and lets Parley move to its own
repo by moving one directory. `packages/core` stays `@mushy/core` at its current path, so no
Mushy import changes because of the layout.

Each package:

```
packages/parley/<pkg>/
  package.json        "name": "@parley/<pkg>", "type": "module", "private": true,
                      "exports": { ".": "./src/index.ts", ...documented entry points },
                      "scripts": { "test": "node --import tsx --test test/*.test.ts",
                                   "typecheck": "tsc --noEmit" }
  tsconfig.json       { "extends": "../../../tsconfig.node.json", "include": ["src", "test"] }
  src/index.ts        the one public surface
  test/*.test.ts
```

No build step: like `@mushy/core`, packages export TS source, which `tsx` (bot, tests), esbuild
(wrangler, pay) and Vite (dashboard) all compile. Revisit only if Parley is ever published.

### 1.2 Responsibilities

| Package | Owns | Depends on | Runs on |
|---|---|---|---|
| `@parley/core` | Text helpers (trigger, tags, thoughts, list, parts text), `Part`/`Inbound`/`Transport`/capabilities, commands + exact parsing, `Chat`/`Context`, `Bot` (registry, router pipeline, plugin hooks, gates, timers, lanes), outbox (claims, per-conversation send lock, single-flight drain, retry/backoff, sent-log contract), reactions-to-actions, storage interfaces, `MemoryStore`, error reporter (offline detection), concurrency primitives | nothing | Node, Workers, browser |
| `@parley/plugins` | `drafts`, `names`, `intro` (first-message card + `card` command), `access` (beta gate), `groups` (new-group greeting + memberships + member sync + welcome back), `help` (help + hello); their store interfaces and memory stores | `@parley/core` | Node, Workers |
| `@parley/supabase` | Every core + plugin store against today's tables/RPCs; standalone `enqueue`, `conversationWith`, `peopleNames` for the pay worker; `RealtimeWakeups`; the Parley schema subset type | `@parley/core`, `@parley/plugins` (type-only), `@supabase/supabase-js` | Node, Workers |
| `@parley/imessage` | `createIMessage` (Transport + History + Roster), `toInbound`, `recentText`, `FileSentLog`, `vcard`/`writeContactCard`, the private-API helper script, the `@photon-ai/imessage-kit` fork dependency | `@parley/core`, `@photon-ai/imessage-kit`, `better-sqlite3` | Node on macOS |
| `@parley/testing` | `memoryWorld`, `RecordingOutbox`, `FakeTransport`, `Inbounds`, `readOut`, `firstOf`, `TestClock`, `recordCalls` | `@parley/core`, `@parley/plugins` | Node (no `node:` imports) |

Dependency direction (arrows point at what is imported):

```
                @parley/core
               ↗   ↑    ↑   ↖
   @parley/plugins  |    |  @parley/imessage
        ↑    ↖      |    |
        |   @parley/supabase (type-only on plugins)
        |           |
   @parley/testing  |
                    |
@mushy/core ──→ @parley/core/text, @parley/supabase (peopleNames)
@mushy/bot  ──→ every @parley/*, @mushy/core
@mushy/pay  ──→ @parley/supabase, @parley/core/text, @mushy/core
@mushy/dashboard ──→ @parley/core/text, @mushy/core
```

No Parley package imports `@mushy/*`. No Parley package imports another Parley package except as
drawn. `@parley/supabase` imports `@parley/plugins` with `import type` only, so the pay worker's
bundle never pulls plugin code.

### 1.3 Entry points

Each package has one `src/index.ts`. Documented extra entry points, and only these:

| Entry point | Why |
|---|---|
| `@parley/core/text` → `src/text/index.ts` | Pure text helpers and the `Part` type for light consumers: `@mushy/core`, the pay worker, the dashboard (browser). It re-exports a subset of the main index; nothing is only reachable from here. |
| `@parley/imessage/helper` → `src/helper.ts` | `ensureHelper()` for the `predev`/`prestart` script. Separate so the bot's runtime never imports `child_process` helpers. |
| `@parley/supabase/testing` → `src/testing/index.ts` | `FakeSupabase`, the Supabase-shaped fake client (today's `FakeDb` in `apps/bot/test/fake-chat.ts`), used by `@parley/supabase` tests and by Mushy's round-trip guard tests. |

### 1.4 ESLint boundary rules

Add to `eslint.config.mjs` (keeping every existing rule for Mushy code):

```js
const PARLEY_PACKAGES = ["core", "plugins", "supabase", "imessage", "testing"];
const PARLEY_ENTRY_POINTS = [
  "!@parley/core/text",
  "!@parley/imessage/helper",
  "!@parley/supabase/testing",
];
const SIBLING_PACKAGE = `^(\\.\\./)+(${PARLEY_PACKAGES.join("|")})/`;

const noDeepParleyImports = {
  files: ["apps/**/*.{ts,tsx}", "packages/**/*.ts"],
  rules: {
    "no-restricted-imports": ["error", { patterns: [
      { group: ["@parley/*/*", ...PARLEY_ENTRY_POINTS],
        message: "Import a Parley package through its index (or a documented entry point)." },
    ] }],
  },
};
```

Per package (each `files: ["packages/parley/<pkg>/{src,test}/**/*.ts"]`, merged with the deep-import
patterns above because flat config replaces a rule's options per matching block):

| Package | Forbidden import patterns |
|---|---|
| core | `@parley/*`, `@mushy/*`, `node:*`, `@supabase/*`, `@photon-ai/*`, `better-sqlite3`, `stripe`, `hono`, `zod`, regex `SIBLING_PACKAGE` |
| plugins | `@parley/supabase`, `@parley/imessage`, `@parley/testing`, `@mushy/*`, `node:*`, `@supabase/*`, `@photon-ai/*`, `SIBLING_PACKAGE` |
| supabase | `@parley/imessage`, `@parley/testing`, `@mushy/*`, `node:*`, `@photon-ai/*`, `SIBLING_PACKAGE`; plus `@typescript-eslint/no-restricted-imports` on `@parley/plugins` with `allowTypeImports: true` |
| imessage | `@parley/plugins`, `@parley/supabase`, `@parley/testing`, `@mushy/*`, `@supabase/*`, `SIBLING_PACKAGE` |
| testing | `@parley/supabase`, `@parley/imessage`, `@mushy/*`, `node:*`, `@supabase/*`, `@photon-ai/*`, `SIBLING_PACKAGE` |

Plus:

- `@photon-ai/*` is allowed only in `packages/parley/imessage/{src,scripts}/**`. Today's
  `botImports(... kit ...)` exception for `apps/bot/src/adapters/imessage.ts` is removed: no file
  in `apps/bot` imports the kit.
- `packages/parley/core/src/text/**` may import nothing outside `src/text/` (today's `pureDomain`
  idea).
- `workerSafe` (no `node:*`, no Mac-only packages) adds `packages/parley/{core,plugins,supabase}/src/**`.
- The `style` block's `SOURCE` adds `packages/parley/*/{src,test,scripts}/**/*.ts`.
- `@mushy/core` (`packages/core/src/**`) may import `@parley/core/text` and `@parley/supabase`,
  nothing else from Parley.
- In `apps/bot`: the `conversationInternals` rule is replaced by: outside
  `apps/bot/src/understanding/**`, import the AI layer only through `src/understanding/index.ts`.
  `gamesOnlyUseTheEngine` stays.

Root `package.json`: workspaces add `"packages/parley/*"`; `test` becomes
`npm test -w @parley/core -w @parley/plugins -w @parley/supabase -w @parley/imessage -w @parley/testing -w @mushy/core -w @mushy/bot -w @mushy/pay`.
`typecheck` already runs `--workspaces`.

---

## 2. Public API

Signatures are the contract. Names in `code` are exported unless marked internal. Every class
that carries state or dependencies follows the repo style: dependencies in the constructor,
callbacks as arrow-function fields, no `.bind`, no comments.

### 2.1 `@parley/core`

Source layout:

```
src/
  index.ts
  text/       index.ts trigger.ts tags.ts thoughts.ts list.ts mentions.ts parts-text.ts parts.ts json.ts
  transport/  types.ts send-error.ts capabilities.ts
  errors/     offline.ts reporter.ts
  concurrency/ single-flight.ts keyed-single-flight.ts keyed-lock.ts lanes.ts each-limited.ts claims.ts
  commands/   command.ts match.ts
  chat/       chat.ts context.ts
  bot/        bot.ts registry.ts router.ts address.ts directory.ts timers.ts plugin.ts texts.ts
  outbox/     outbox.ts sent-log.ts types.ts
  store/      types.ts memory.ts
```

#### 2.1.1 Text (`@parley/core/text` and main index)

```ts
export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[];

export type Trigger = {
  readonly word: string;
  isAddressed(text: string): boolean;
  startsWith(text: string): boolean;
  after(text: string): string;
};

export const DEFAULT_GREETINGS: readonly string[];

export function createTrigger(
  word: string,
  options?: { greetings?: readonly string[] },
): Trigger;

export type TaggedText = {
  text: string;
  mentions: { address: string; start: number; length: number }[];
};

export function tag(handle: string, names?: Record<string, string>): string;
export function untag(text: string, names?: Record<string, string>): TaggedText;
export function nameTags(text: string, names: Record<string, string>): string;
export function unnamedTags(text: string): string[];
export function displayName(handle: string, names?: Record<string, string>): string;

export function thoughtsOf(text: string, trigger: Trigger): string[];
export function list(names: string[]): string;

export type Mention = { address: string; text: string };
export function withoutMentions(rest: string, mentions: Mention[]): string;

export function partsText(parts: unknown, names?: Record<string, string>): string;
```

- `createTrigger` is `packages/core/src/text/trigger.ts` with `TRIGGER` turned into a parameter.
  `DEFAULT_GREETINGS` is today's list (`hey|hi|hello|yo|ayo|ok|okay|oi|sup|so|and|also|ya|yeah`),
  so `createTrigger("mushy")` builds byte-identical regexes.
- `thoughtsOf` keeps a sentence that starts with the trigger joined to the one before (today's
  `continues`), using the passed trigger.
- Tags keep their private-use marks exactly (stored text in `messages.parts` must still parse).

#### 2.1.2 Parts (outgoing)

```ts
export type TextEffect = "confetti" | "fireworks" | "balloons";

export type TextPart = {
  type: "text";
  value: string;
  react?: true;
  effect?: TextEffect;
  asksName?: true;
  repliesToPrevious?: true;
};

export type Part =
  | TextPart
  | { type: "link"; value: string }
  | { type: "contact" }
  | { type: "pause"; ms: number };

export function pause(ms: number): Part;
export function withLink(text: string, link: string): Part[];
export function textParts(values: string[]): Part[];
```

The shape is unchanged because parts are stored as JSON in `messages.parts` and in the sent log.
`react` marks a text people react to (written by `Chat.ask`); `asksName` marks a text that asks
the recipient for their name (written by the names plugin, read by the intro plugin's
first-message rule). See open question 1.

#### 2.1.3 Transport and capabilities

```ts
export type InboundPart =
  | { type: "text"; value: string; mentions?: Mention[] }
  | { type: "attachment" }
  | { type: "reaction"; emoji: string; targetMessageId: string }
  | { type: "reaction-removed"; emoji: string; targetMessageId: string }
  | { type: "reaction" }
  | { type: "member-added" }
  | { type: "joined" };

export type Inbound = {
  chatId: string;
  isGroup: boolean;
  messageId: string;
  sender: string;
  parts: InboundPart[];
  replyTo?: string;
};

export type Target = { chatId?: string; handles: string[]; isGroup: boolean };
export type Sent = { chatId: string; messageId: string | null };

export type Capabilities = {
  reactions: boolean;
  inlineReplies: boolean;
  mentions: boolean;
  effects: readonly TextEffect[];
  contactCard: boolean;
  pauses: boolean;
};

export interface Sender {
  send(target: Target, parts: Part[]): Promise<Sent>;
}

export interface Transport extends Sender {
  readonly capabilities: Capabilities;
  watch(onEvent: (event: Inbound) => void): Promise<void>;
  close(): Promise<void>;
}

export type RecentText = { messageId: string; sender: string | null; text: string };

export interface History {
  recent(chatId: string, since: Date, limit: number): Promise<RecentText[]>;
}

export type Membership = { chatId: string; joined: boolean; members: string[] };

export interface Roster {
  memberships(): Promise<Membership[]>;
}

export class SendError extends Error {
  constructor(message: string, readonly permanent?: boolean);
}
```

Changes from today:

- `watch`'s callback returns `void`: the transport hands over events in arrival order and does
  not wait; **core** queues them into per-chat lanes (2.1.8). Today the lanes live in the iMessage
  adapter's `Watcher`; behavior (8 chats at once, in order within a chat, errors logged as
  `inbound <messageId>`) is identical.
- `capabilities` is descriptive. Core never refuses a part because of it; transports degrade on
  their own (iMessage without the helper sends mentions as plain text, as today). Plugins may read
  `api.capabilities` (2.1.10), e.g. the intro plugin could skip the card when
  `contactCard` is false. Mushy's iMessage transport declares everything `true`,
  `effects: ["confetti", "fireworks", "balloons"]`.
- `History` and `Roster` are separate capability interfaces. Core uses neither; the groups plugin
  takes a `Roster`, Mushy's AI layer takes a `History`. The iMessage transport implements all
  three on one object, as today.

#### 2.1.4 Error reporting (offline detection)

```ts
export function networkErrorCode(
  error: unknown,
  connectionErrorTypes?: readonly string[],
): string | null;

export class Outage {
  constructor(log?: (line: string) => void, now?: () => number);
  report(label: string, code: string): void;
  recovered(): void;
}

export type Reporter = {
  report(label: string, error: unknown): void;
  recovered(): void;
  isOffline(error: unknown): boolean;
};

export type ReporterOptions = {
  log?: (line: string) => void;
  now?: () => number;
  connectionErrorTypes?: readonly string[];
};

export function createReporter(options?: ReporterOptions): Reporter;
```

`packages/core/src/platform/offline.ts` moves here. The one Stripe-specific line
(`type === "StripeConnectionError"`) becomes the `connectionErrorTypes` option, so the module has
no vendor knowledge. The process-wide singleton disappears from Parley: Mushy creates exactly one
reporter (`apps/bot/src/lib/report.ts`, with `connectionErrorTypes: ["StripeConnectionError"]`) and
passes it to `createBot`, the plugins, `RealtimeWakeups` and its own money/engine/review code, so
"offline" and "back online after Ns (labels…)" are still logged once per outage across
everything, as today. Parley components default to `createReporter()` when none is passed.

#### 2.1.5 Concurrency primitives

Moved unchanged from `apps/bot/src/lib/` (exported because the engine, money, review and the
sent log use them):

```ts
export class SingleFlight {
  constructor(pass: () => Promise<void>);
  readonly run: () => Promise<void>;
}
export class KeyedSingleFlight {
  constructor(pass: (key: string) => Promise<void>);
  readonly run: (key: string) => Promise<void>;
}
export type Release = () => void;
export class KeyedLock {
  acquire(key: string): Promise<Release>;
}
export type LaneOptions<Item> = {
  limit: number;
  keyOf: (item: Item) => string;
  handle: (item: Item) => Promise<void>;
  onError: (item: Item, error: unknown) => void;
};
export class Lanes<Item> {
  constructor(options: LaneOptions<Item>);
  add(item: Item): void;
  get running(): number;
  idle(): Promise<void>;
}
export function eachLimited<Item>(
  items: Item[],
  limit: number,
  work: (item: Item) => Promise<void>,
): Promise<void>;
```

`Claims`/`Claim` (`lib/claims.ts`) move to `concurrency/claims.ts` and stay internal to the outbox.

#### 2.1.6 Commands

```ts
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

export type CommandSpec<A, X extends object = object> =
  Omit<CommandCore<A>, "parse"> &
  Partial<X> & {
    words?: string[];
    parse?: CommandCore<A>["parse"];
  };

export function command<A = Record<string, never>, X extends object = object>(
  spec: CommandSpec<A, X>,
): Command<unknown, X>;
```

- Exactly today's `commands.ts` minus `understand`. `words` → phrase parser (lowercase, curly
  quotes, trailing `.!?` stripped), `usage` defaults to the first phrase, `parse` or `words`
  required.
- The extension `X` is spread through untouched: `bot.command({ ..., understand })` with
  `X = { understand?: Understand }` keeps `understand` on the stored command, and
  `bot.commands()` returns `Command<unknown, X>[]`.
- Internal (`commands/match.ts`): `firstMatch`, `parsesExactly`, `usageReplyOf(cmd, trigger)`
  (`try: <trigger> <usage>`; `usageReply` wins when set).

#### 2.1.7 Chat and Context

```ts
export type OutboundStatus = "queued" | "sending" | "sent" | "failed";

export type Outbound = {
  id: string;
  conversationId: string;
  status: OutboundStatus;
  deliveredId: string | null;
  lastError: string | null;
};

export type SendInput = {
  conversationId?: string;
  to?: string[];
  parts: Part[];
  idempotencyKey: string;
};

export interface Chat {
  send(conversationId: string, key: string, parts: Part[]): Promise<Outbound>;
  say(conversationId: string, key: string, text: string): Promise<Outbound>;
  sendTo(handles: string[], key: string, parts: Part[]): Promise<Outbound>;
  ask(
    conversationId: string,
    key: string,
    text: string,
    action: string,
    data?: Record<string, Json>,
  ): Promise<Outbound>;
  dm(handle: string, key: string, text: string, link?: string, extra?: Part[]): Promise<Outbound>;
  celebrateDm(handle: string, key: string, texts: string[], link?: string): Promise<Outbound>;
  name(handle: string): string;
  plain(text: string): Promise<string>;
}

export type Context = {
  chat: Chat;
  conversationId: string;
  isGroup: boolean;
  sender: string;
  messageId: string;
  mentions: Mention[];
  heardIn?: string;
  reply(text: string, options?: { link?: string }): Promise<Outbound>;
  send(parts: Part[]): Promise<Outbound>;
  ask(text: string, action: string, data?: Record<string, Json>): Promise<Outbound>;
  name(handle?: string): string;
};

export type ReactionContext = Context & { emoji: string; added: boolean; target: string };

export type ActionHandler = (
  ctx: ReactionContext,
  data: Record<string, Json>,
) => Promise<unknown>;

export type Middleware = (ctx: Context) => Promise<unknown>;

export const REPLY_KEY_PREFIX = "reply:";
```

Behavior kept exactly (from `conversation/context.ts`):

- Every send goes through `ChatSender`: tags without a chosen name are filled from
  `PeopleStore.names` (one lookup, skipped when there are no tags), then the guard throws on any
  text part that starts with the trigger (`refusing to send a message that starts with "<word>"`).
- `ask` writes `{ type: "text", value, react: true }`, then `ActionStore.attach(message.id,
  action, data)` (upsert, duplicates ignored), and warns when the message has no delivered id.
- `Context.reply` and `Context.send` both use the key `reply:<messageId>:0` (the review job and
  the dashboard depend on the `reply:` prefix; a second reply to one message is deduped).
- `dm(handle, key, text, link, extra)`: `withLink` when there's a link, then `extra` appended,
  then names filled. Today's 5th parameter `after: string | null` (a name question) becomes
  `extra: Part[]`; the names plugin builds that part (`askAlongParts`, 2.2.2), so the stored parts
  are identical (`{ type: "text", value: question, asksName: true }`).
- `celebrateDm`: first text with `effect: "confetti"`, the rest plain, link last.
- `sendTo` is new: today's `outbox.send({ to: [handle], parts, ... })` after names and guard. The
  names plugin uses it for `askNameDm`.
- `name(handle)` is `tag(handle)`; `plain(text)` untags with chosen names.

`Outbound` replaces today's `OutboundMessage` (a pick of the DB row). Only `id` and
`provider_message_id` (now `deliveredId`) were read outside `conversation/`, so the rename is
contained.

#### 2.1.8 Bot

```ts
export type Address = "direct" | "passing" | "none";

export type Asker = { chatId: string; handle: string };

export type Recorded = { messageId: string; conversationId: string };

export type Timer = { ms: number; label: string; run: () => Promise<unknown> };

export interface Gate {
  allows(event: Inbound): Promise<boolean>;
  allowsGroup(chatId: string, members: string[]): Promise<boolean>;
}

export type CoreTexts = {
  notUnderstood: string[];
  groupOnly: string;
  startInGroup: string;
};

export type OutboxLike = {
  send(input: SendInput): Promise<Outbound>;
  drain(id?: string): Promise<void>;
};

export type BotOptions<X extends object = object> = {
  store: CoreStore;
  trigger: Trigger;
  self?: string[];
  plugins?: Plugin<X>[];
  texts?: Partial<CoreTexts>;
  dmScope?: "dm" | "lastGroup";
  reporter?: Reporter;
  now?: () => number;
  chatsAtOnce?: number;
  drainEveryMs?: number;
} & (
  | { transport: Transport; sentLog?: SentLog; outbox?: undefined }
  | { outbox: OutboxLike; transport?: undefined }
);

export function createBot<X extends object = object>(options: BotOptions<X>): Bot<X>;

export class Bot<X extends object = object> {
  readonly chat: Chat;
  readonly chats: ChatDirectory;

  command<A>(spec: CommandSpec<A, X>): this;
  action(name: string, handler: ActionHandler): this;
  use(middleware: Middleware): this;
  note(line: string): this;
  every(ms: number, label: string, run: () => Promise<unknown>): this;
  onStart(run: () => Promise<unknown>): this;
  onlyWhen(gate: Gate): this;

  commands(): Command<unknown, X>[];
  named(name: string): Command<unknown, X> | undefined;
  notes(): readonly string[];

  readonly handle: (event: Inbound) => Promise<void>;
  readonly drainOutbox: () => Promise<void>;
  start(): Promise<void>;
  stop(): Promise<void>;
}

export type ChatDirectory = {
  conversationOf(chatId: string): string | null;
  has(chatId: string): boolean;
  remember(chatId: string, conversationId: string): void;
};
```

Option notes:

- `trigger`: the word people say. `self`: the bot's own handles; an @mention of one addresses the
  bot and is dropped from `ctx.mentions` (today `ownHandles(card)`).
- `dmScope: "lastGroup"` reproduces Mushy: a DM text is recorded in the DM, then (one
  `InboxStore.lastGroupOf` call) commands run in the sender's latest group with
  `heardIn = <dm conversation>`. Default `"dm"`.
- `texts` defaults (neutral): `notUnderstood: ["sorry, i didn't get that"]`,
  `groupOnly: "that only works in a group chat"`, `startInGroup: "start that in the group chat"`.
  Mushy passes `thoughtsOf(NOT_CAUGHT, trigger)`, `GROUP_ONLY`, `START_IN_GROUP`.
- `transport` builds the real `Outbox` (2.1.11) with `sentLog`; `outbox` lets tests and the eval
  pass a `RecordingOutbox` (today's `outbox:` option, same union).
- `chatsAtOnce` (lanes, default 8), `drainEveryMs` (default 5000) are today's constants.

Removed from today's `Bot` and where each went:

| Today | New home |
|---|---|
| `context(key, provide)` | Mushy AI layer: `understanding.context(key, provide)` |
| `hearAnswers(answers)` | Mushy AI layer: `understanding.hearAnswers(answers)` |
| `reloadDrafts()` | `drafts.reload()` (plugin instance) |
| `nameQuestionFor(handle)` | `names.askAlongParts(handle)` (plugin instance) |
| `holdNameAsksWhile(check)` | `names.holdWhile(check)` |
| `help()` | `help.lines()` (plugin instance) |
| `zones` | Mushy AI layer: `Zones` (app) |
| `onlyWhen(gate)` | stays in core (also used by the access plugin through `api.gate`) |

`start()` order (unchanged): `ready()` (all plugin `ready` hooks) → every `onStart` run in
registration order (plugins' first, since they register in `createBot`) → `transport.watch`
feeding `Lanes` whose `handle` is `bot.handle` → timers: the outbox drain first, then every timer
in registration order, each run once immediately and then on its interval. Timers never overlap
themselves (today's `timersRunning` set), a success calls `reporter.recovered()`, a failure
`reporter.report(label, error)`. `stop()` clears intervals, then `transport.close()`.

#### 2.1.9 The inbound pipeline (`bot/router.ts`)

This is today's `Bot.handle` + `Router` with every Mushy decision moved behind a hook. Step
numbers are referenced by the hooks in 2.1.10.

```
handle(event):
 H1  await ready()                                   plugin.ready (drafts' follow_ups preload)
 H2  if !mightRead(event) and no plugin.firstLook(event): return      zero DB calls
 H3  for each gate: if !(await gate.allows(event)) return
 H4  route(event):
       try:
 R1      for each plugin.beforeRoute(event), in order               groups: greet a new group
 R2      first part text → text pipeline; reaction → reaction pipeline; else nothing
       finally:
 R3      for each plugin.afterRoute(event), in order                groups: members sync

mightRead(event):                                    sync, memory only
 M1  no first part, or a reaction part → true
 M2  not a text part → false
 M3  address = addressOf(event, part)
 M4  unheard = isGroup and address == "none" and no plugin.mayExpect(event) and no replyTo
 M5  !unheard → true;  else → any plugin.mayOverhear(event)

addressOf(event, part):
     DM → "direct"; trigger.startsWith(text) or @mentions a self handle → "direct";
     trigger.isAddressed(text) → "passing"; else "none"

text pipeline:
 T1  if unheard (M4): return overhear(event, part)
 T2  in parallel: repliedTo = partsText(InboxStore.sentParts(event.replyTo)) (null without replyTo)
                  expectations = each plugin.expect(heard)
 T3  called = trigger.isAddressed(text) or mentions self or repliedTo != null
     direct = called or DM
     expectation = first non-null expectation, in plugin order
 T4  if !direct and no expectation: return overhear(event, part)
 T5  recorded = InboxStore.record(event); if null return; chats.remember(chatId, conversationId)
 T6  here = context in the recorded conversation; ctx = here, or with dmScope "lastGroup" and a
     DM: InboxStore.lastGroupOf(sender) → context in that group with heardIn = here's conversation
 T7  exact = direct and some command parses `bare` (not "usage")
 T8  if expectation and await expectation.answer(turn): afterTurn(turn, answeredBy); return
 T9  for each middleware: await middleware(ctx)
 T10 match = first command that parses `bare`; if match and args != "usage": registry.run(ctx, here, …);
     afterTurn; return
 T11 for each plugin.unmatched(turn): if await → true: afterTurn; return
 T12 if address == "passing": afterTurn; return
     if match (usage): here.reply(usageReply); afterTurn; return
     here.send(textParts(texts.notUnderstood)); afterTurn

overhear(event, part):
 O1  conversationId = chats.conversationOf(chatId); null → return
 O2  for each plugin with mayOverhear(event): result = await plugin.overhear(overheard)
       first non-null result wins; none → return (nothing stored)
 O3  recorded = InboxStore.record(event); null → return
 O4  ctx = context in the recorded conversation; every middleware(ctx); await result.act(ctx)
 O5  afterTurn(ctx, answeredBy = that plugin)

reaction pipeline:
 X1  reacted = InboxStore.reactedTo(targetMessageId); no row or no action → return (not stored)
 X2  handler = registered action by name; none → return
 X3  recorded = InboxStore.record(event); null or other conversation → return
 X4  await handler(reactionContext, action.data); afterTurn(reactionContext)

registry.run(group, here, cmd, args):                 unchanged from Registry.run
     insteadWhen → run the named command instead; saidInGroup and DM → here.reply(startInGroup);
     !groupOnly → cmd.run(here); group isn't a group → group.reply(groupOnly); else cmd.run(group)
```

Mapping from today's `routing.ts`:

| Today | New |
|---|---|
| `Bot.handle`: `router.ready()`, `mightRead`/`needsFirstLook`, `gate.allows`, `route` | H1–H4 |
| `needsFirstLook` (`!greeter.knows`, `members.wouldSync`) | groups plugin `firstLook` |
| `route` → `routeOne` → `greeter.greetNewGroup` / finally `members.seen` | R1 / R3 (groups) |
| `unheard(inbound, address, drafts.mayHave(asker))` | M4 with drafts `mayExpect` |
| `listeningTo(inbound) !== null` | M5 with Mushy's `mayOverhear` |
| `Promise.all([drafts.open, names.isWaiting, mushyMessage])` | T2 (same three lookups, still parallel) |
| `if (!direct && !draft && !naming) maybeAnswer` | T4 |
| `recordInbound` | T5 |
| `lastGroupOf` + `heardIn` | T6 (`dmScope`) |
| `naming && !called && !exact && !draft → names.answer` | names expectation (T8); only offered when no draft (first expectation wins, drafts registered first) |
| `draft && !exact && answersTheDraft → drafts.reply` / `if (draft) drafts.drop` | drafts expectation (T8): answers, or drops itself and declines |
| `onText`: middleware, `firstMatch`, `registry.run` | T9–T10 |
| `onText`: everything with `this.reader` | Mushy's `unmatched` (T11); the no-reader branches are T12 |
| `maybeAnswer` | O1–O5 + Mushy's `overhear` |
| `routeReaction` | X1–X4 |
| `askNameWhenFree` after drafts, commands, reactions and overheard answers | `afterTurn` → names plugin (skips when it answered the turn itself, as today's early return) |

Invariants kept: a group text that can't be for the bot costs no store call (M1–M5 read memory
only; H3 runs after H2); nothing is stored before the bot decides to act; the three T2 lookups run
in parallel; reaction lookups happen before storing.

#### 2.1.10 Plugins and hooks

```ts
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
  command<A>(spec: CommandSpec<A, X>): void;
  action(name: string, handler: ActionHandler): void;
  use(middleware: Middleware): void;
  every(ms: number, label: string, run: () => Promise<unknown>): void;
  onStart(run: () => Promise<unknown>): void;
  gate(gate: Gate): void;
  commands(): Command<unknown, X>[];
  named(name: string): Command<unknown, X> | undefined;
  notes(): readonly string[];
  run(group: Context, here: Context, cmd: Command<unknown, X>, args: unknown): Promise<unknown>;
  refusalFor(here: Context, cmd: Command<unknown, X>): string | null;
  allowsGroup(chatId: string, members: string[]): Promise<boolean>;
  record(event: Inbound): Promise<Recorded | null>;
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

export type FirstMessage = { isGroup: boolean };
export type Introduced = { parts: Part[]; introduced: boolean };
```

| Hook | When it runs (pipeline step) | Order | Returns / effect | Rules |
|---|---|---|---|---|
| `setup(api)` | in `createBot`, before the bot returns | plugin order | registers commands (appended after every app command, in plugin order), actions, middleware, timers, start hooks, gates | the only place a plugin registers things |
| `ready()` | H1 on every `handle`, and first in `start()` | plugin order, awaited | nothing; must be cheap once loaded | drafts: load waiting askers once, retry on failure |
| `firstLook(event)` | H2 | any | `true` = the event must be routed even if nothing reads it | sync, memory only, no I/O |
| `mayExpect(event)` | M4 | any | `true` = this plugin may be waiting on this sender in this chat | sync, memory only; `true` when unsure (drafts before loading) |
| `mayOverhear(event)` | M5, O2 | any | `true` = an unaddressed group text might matter to this plugin | sync, memory only |
| `beforeRoute(event)` | R1, after gates | plugin order, awaited | nothing | may store (groups records the `joined` part) |
| `afterRoute(event)` | R3, in `finally` | plugin order, awaited | nothing | runs even when routing threw |
| `expect(heard)` | T2, before storing | all in parallel with core's reply lookup | an `Expectation` or `null` | may read the store; must not write anything visible |
| `Expectation.answer(turn)` | T8 | only the first non-null expectation (plugin order) | `true` = turn handled, stop | when declining, clean up its own state (drafts drops the draft) |
| `overhear(o)` | O2, nothing stored yet | plugin order, only plugins whose `mayOverhear` was true | `Overheard` = act on it (core then stores, runs middleware, calls `act`) or `null` | must not store; core stores only after a non-null result |
| `unmatched(turn)` | T11, after middleware, no exact command | plugin order, until one returns `true` | `true` = handled | the AI layer lives here |
| `afterTurn(turn)` | after T8 (answered), T10–T12, O5, X4 | plugin order, awaited | nothing | `answeredBy` is the plugin whose expectation answered, else null; not called when nothing was stored |
| `introduce(parts, where)` | in the outbox, while preparing a conversation's first message | at most one plugin may define it (`createBot` throws otherwise) | the parts to send and whether this counts as the introduction | pure |

Core texts, ordering and the "first expectation wins" rule mean plugin order matters. Mushy's
order is fixed in `createMushyBot` (section 4.3): drafts, names, intro, help, groups, access,
understanding. It reproduces today's command order (app commands, then `name`, `card`, `hello`,
`help`), timer order (outbox drain, memberships, release mode, then the app's) and the
drafts-before-names precedence.

#### 2.1.11 Outbox

```ts
export type QueuedMessage = { conversationId: string; parts: Part[]; idempotencyKey: string };

export type OutboundRow = {
  id: string;
  conversationId: string;
  parts: Part[];
  attempts: number;
};

export type Destination = {
  isGroup: boolean;
  introduced: boolean;
  handles: string[];
  chatId: string | undefined;
};

export type SentRecord = {
  attempt: {
    row: { id: string; conversation_id: string; parts: unknown; attempts: number };
    conversation: {
      is_group: boolean;
      card_sent: boolean;
      participants: { handle: string }[];
      provider_chats: { provider_chat_id: string } | null;
    };
    chatId: string | undefined;
    parts: Part[];
    introduced: boolean;
  };
  sent: Sent;
};

export interface SentLog {
  load(): Promise<SentRecord[]>;
  save(records: SentRecord[]): Promise<void>;
}

export class MemorySentLog implements SentLog {}

export type OutboxOptions = {
  store: OutboxStore;
  sender: Sender;
  sentLog?: SentLog;
  introduce?: (parts: Part[], where: FirstMessage) => Introduced;
  reporter?: Reporter;
  maxAttempts?: number;
  baseBackoffMs?: number;
  otherDrainWaitMs?: number;
};

export class Outbox implements OutboxLike {
  constructor(options: OutboxOptions);
  readonly send: (input: SendInput) => Promise<Outbound>;
  readonly drain: (id?: string) => Promise<void>;
}
```

Behavior moved verbatim from `conversation/outbox.ts`:

- `send`: resolve the conversation (`to` → `OutboxStore.conversationWith`), `enqueue` (deduped
  on the key), take a claim, `drain(id)`, then wait until this process's claim finishes, or, when
  another process holds it and the row is still `sending`, up to 60s; return
  `OutboxStore.outbound(id)`.
- `drain()` with no id runs through one `SingleFlight`; `drain(id)` claims just that row.
- Each claim: load the sent log once, record anything delivered-but-unrecorded first, then
  `OutboxStore.claim(id)`; rows already in the unrecorded map or claimed by this process are
  skipped.
- One send at a time per conversation (`KeyedLock` on `conversationId`).
- Prepare: `OutboxStore.destination(conversationId)`; first message = `!introduced`; parts =
  `introduce(rowParts, { isGroup })` when first, else unchanged. Without an `introduce` hook,
  parts are unchanged and `introduced` is false.
- Sent: kept in memory and in the sent log until recorded (`saveChatId` when the chat id
  changed, `markIntroduced` only when the flag actually changes, `markSent`). A network error
  while recording leaves it for the next drain (never resent); any other recording error is
  reported and the row is only marked sent.
- Failure: `SendError.permanent` or attempts ≥ 5 → `failed`, else `queued` with
  `notBefore = now + 30s · 2^attempts`, `lastError` = message.
- The 60s wait uses `setTimeout` and calls `unref()` on the handle when the runtime has one
  (feature check, no `node:timers` import), preserving today's `{ ref: false }`.

`SentRecord` keeps **today's JSON field names** (`row.conversation_id`, `conversation.card_sent`,
…) so a `~/.mushy/sent-not-recorded.json` written before the switch is still read and recorded
after it. The outbox converts between `SentRecord` and its internal camelCase attempt in
`outbox/sent-log.ts` (`toSentRecord`, `fromSentRecord`).

#### 2.1.12 Storage interfaces

```ts
export type ReactedMessage = {
  conversationId: string;
  action: { name: string; data: Record<string, Json> } | null;
};

export interface InboxStore {
  record(event: Inbound): Promise<Recorded | null>;
  sentParts(deliveredId: string): Promise<unknown | null>;
  reactedTo(deliveredId: string): Promise<ReactedMessage | null>;
  lastGroupOf(handle: string): Promise<string | null>;
}

export interface ActionStore {
  attach(messageId: string, action: string, data: Record<string, Json>): Promise<void>;
}

export interface PeopleStore {
  names(handles: string[]): Promise<Record<string, string>>;
}

export type Failure = { retry: boolean; notBefore: Date; error: string };

export interface OutboxStore {
  conversationWith(handles: string[]): Promise<string>;
  enqueue(message: QueuedMessage): Promise<string>;
  claim(id: string | undefined): Promise<OutboundRow[]>;
  statusOf(id: string): Promise<OutboundStatus>;
  outbound(id: string): Promise<Outbound>;
  destination(conversationId: string): Promise<Destination>;
  saveChatId(conversationId: string, chatId: string): Promise<void>;
  markIntroduced(conversationId: string): Promise<void>;
  markSent(id: string, deliveredId: string | null, at: Date): Promise<void>;
  markFailed(id: string, failure: Failure): Promise<void>;
}

export type CoreStore = InboxStore & ActionStore & PeopleStore & OutboxStore;
```

Semantics every implementation must keep (the memory store is tested against these):

- `record`: dedupe on `event.messageId` (returns `null` for a repeat); a chat id maps to one
  conversation; a DM's conversation is `conversationWith([sender])`; the sender becomes a
  participant; the parts are stored as given.
- `sentParts`: the parts of an **outgoing** message with that delivered id, else `null`.
- `reactedTo`: the conversation of the message with that delivered id (either direction) and its
  attached action, or `null`.
- `lastGroupOf`: the conversation of the sender's latest **inbound** message in a group.
- `conversationWith`: one conversation per sorted set of handles, group iff more than one.
- `enqueue`: returns the existing id for a repeated key.
- `claim(id?)`: rows `queued` or `sending` whose `notBefore` has passed (only `id` when given),
  oldest `notBefore` first, at most 20; each claimed row becomes `sending`, `attempts + 1`,
  `notBefore = now + 2 min`.

#### 2.1.13 `MemoryStore`

```ts
export type MemoryPerson = { handle: string; name: string | null } & Record<string, unknown>;

export type MemoryMessage = {
  id: string;
  conversationId: string;
  direction: "in" | "out";
  parts: unknown;
  sender: string | null;
  deliveredId: string | null;
  status: OutboundStatus | "received";
  idempotencyKey: string | null;
  attempts: number;
  notBefore: number;
  lastError: string | null;
  createdAt: number;
  action: { name: string; data: Record<string, Json> } | null;
};

export type MemoryConversation = {
  id: string;
  isGroup: boolean;
  introduced: boolean;
  chatId: string | null;
  participants: string[];
} & Record<string, unknown>;

export class MemoryStore implements CoreStore {
  constructor(options?: { now?: () => number });
  readonly people: Map<string, MemoryPerson>;
  readonly conversations: Map<string, MemoryConversation>;
  readonly messages: MemoryMessage[];
  conversationOfChat(chatId: string): string | null;
  addGroup(chatId: string, conversationId?: string): string;
  addSent(input: { conversationId: string; parts: Part[]; deliveredId: string }): MemoryMessage;
}
```

Deterministic ids so tests can name them: group conversations `c1`, `c2`, … in creation order;
DM conversations `dm:<sorted handles joined by ,>`; inbound messages `in-1`, …; outgoing
`out-1`, …. The open `Record<string, unknown>` on people and conversations lets plugin and app
memory stores keep their own columns (name-ask counters, time zone) on the same rows, the way the
Supabase tables are shared.

### 2.2 `@parley/plugins`

Source layout:

```
src/
  index.ts
  drafts/   drafts.ts slots.ts fill.ts store.ts memory.ts texts.ts
  names/    names.ts name-command.ts learn.ts store.ts memory.ts texts.ts
  intro/    intro.ts introduce.ts card-command.ts texts.ts
  groups/   groups.ts greeter.ts memberships.ts rejoin.ts store.ts memory.ts
  access/   access.ts store.ts memory.ts
  help/     help.ts texts.ts
```

Every factory returns an object that is both a `Plugin<X>` and the plugin's instance API.
Commands a plugin registers accept `extras?: Partial<X>` per command so the app can attach its
extension (Mushy's `understand` blocks) without the plugin knowing about it.

#### 2.2.1 `drafts`: follow-up questions

```ts
export type Field =
  | { type: "string"; describe: string }
  | { type: "number"; describe: string }
  | { type: "enum"; values: readonly string[]; describe: string };

export type Slots = {
  fields?: Record<string, Field>;
  toArgs(fields: Record<string, unknown>, input: Input): unknown | null;
  ask?(fields: Record<string, unknown>, input: Input): string | null;
  summary?(fields: Record<string, unknown>): string | null;
};

export type Turn = { from: string; text: string };

export type Draft = {
  command: string;
  known: Record<string, unknown>;
  asking: string;
  question: string;
  turns: Turn[];
  misses: number;
};

export type DraftSummary = { command: string; known: Record<string, unknown>; asking: string };

export type SlotReading = { command: string; fields: Record<string, unknown> };

export type DraftReading =
  | SlotReading
  | { say: string }
  | "quiet"
  | "none"
  | "unclear"
  | "failed";

export type DraftReadInput = {
  text: string;
  conversation: { turns: Turn[]; draft: DraftSummary };
};

export interface DraftReader {
  read(turn: TextTurn, input: DraftReadInput): Promise<DraftReading>;
}

export interface DraftStore {
  open(asker: Asker): Promise<{ draft: Draft; expiresAt: number } | null>;
  save(asker: Asker, draft: Draft, expiresAt: number): Promise<void>;
  drop(asker: Asker): Promise<void>;
  waiting(now: number): Promise<Asker[]>;
}

export type DraftTexts = {
  notCaught: string;
  forgotten: string;
  gaveUp: string;
  numberHint: string;
  exampleMarker: string;
  stillNeeded(summary: string, ask: string): string;
};

export type DraftPatterns = { neverMind: RegExp; amount: RegExp; numberWord: RegExp };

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

export function drafts<X extends object>(options: DraftsOptions<X>): Drafts<X>;

export class Drafts<X extends object> implements Plugin<X> {
  readonly name: "drafts";
  begin(ctx: Context, here: Context, reading: SlotReading, text: string, asker: Asker): Promise<unknown>;
  isAsking(asker: Asker): Promise<boolean>;
  reload(): Promise<void>;
  drop(asker: Asker): Promise<void>;
}

export class MemoryDraftStore implements DraftStore {
  constructor(options?: { now?: () => number });
  readonly rows: { asker: Asker; draft: Draft; expiresAt: number }[];
}
```

Hooks used: `setup` (keeps the api), `ready` (load waiting askers once; on failure report
`open drafts` and retry on the next call; until loaded `mayExpect` is `true`), `mayExpect`
(in-memory `waiting` set), `expect` (`open(asker)`: `null` when not waiting; deletes an expired
one), `Expectation.answer` (2.1.9 T8).

`answer(turn)` = today's `routeText` + `Drafts.reply`:
1. `turn.exact` or (`turn.repliedTo` set and not containing `draft.question`): drop the draft,
   return `false`.
2. `said = turn.direct ? turn.rest : turn.text`; `neverMind` → drop, reply `forgotten`.
3. The command (via `api.named`) or its slots are gone → drop, return.
4. `fillAsked` (exact number/enum answer, `<field>_words` copied for enums) → advance.
5. Otherwise, without a reader → miss. With one: `reader.read(turn, { text: said, conversation:
   { turns: all but the newest, draft: summary } })`: `quiet` → nothing; `none` when not direct →
   nothing; a reading → same command keeps only grounded changes (`groundedIn`), another command
   advances with it; `{ say }` → miss with that text; anything else → miss.
6. Returns `true` in every case past step 1.

`begin` = today's `Drafts.start` (`turns = [{ from: "them", text }]`, then `advance`). `advance`,
`miss`, `save`, `fillAsked`, `slotValue`, `askedField`, `stillNeeded`, `hintFor`, `groundedIn`,
`says`, `sharesAWord` move unchanged (the pure ones into `fill.ts`). `advance` uses
`api.refusalFor` (today `registry.wrongPlace`), `cmd.blocked`, and `api.run`. Mushy's bot turns
are labelled with `botLabel` (Mushy passes `"mushy"`, the value in today's stored drafts and in
the model's input). Defaults: 10 min, 8 turns, 3 misses; default texts are neutral, Mushy passes
`NOT_CAUGHT`, `ok forget it`, `no worries, hit me up whenever you're ready`, `" like 10 bucks"`,
`" like "`, `got it, <summary>. <ask>` and today's three regexes.

#### 2.2.2 `names`: asking people's names, `call me`, names from tags

```ts
export type Person = {
  name: string | null;
  askedNameAt: number | null;
  nameAsks: number;
  turnsSinceAsk: number;
};

export interface NameStore {
  person(handle: string): Promise<Person | null>;
  rememberAsking(handle: string, at: number, asks: number): Promise<void>;
  countTurn(handle: string, turns: number): Promise<void>;
  setName(handle: string, name: string, at: number): Promise<void>;
  learn(names: { handle: string; name: string }[]): Promise<void>;
}

export interface NameReader {
  nameIn(ctx: Context, text: string): Promise<string | null>;
}

export type NameHold = (handle: string) => Promise<boolean>;

export type NameTexts = {
  askDm: string;
  askAgain: string[];
  askAlong: string;
  pickAnother: string;
  got(name: string): string;
};

export type NamesOptions<X extends object> = {
  store: NameStore;
  ask: boolean;
  reader?: NameReader | null;
  validName(wanted: string): string | null;
  learnedName(tagText: string): string | null;
  quietWhile?(asker: Asker): Promise<boolean>;
  texts?: Partial<NameTexts>;
  pattern?: RegExp;
  usage?: string;
  turnsBetweenAsks?: number;
  replyWindowMs?: number;
  extras?: Partial<X>;
};

export const NAME_COMMAND = "name";

export function names<X extends object>(options: NamesOptions<X>): Names<X>;

export class Names<X extends object> implements Plugin<X> {
  readonly name: "names";
  holdWhile(check: NameHold): void;
  askAlong(handle: string): Promise<string | null>;
  askAlongParts(handle: string): Promise<Part[]>;
}

export class MemoryNameStore implements NameStore {
  constructor(people: Map<string, MemoryPerson>);
}
```

Hooks used:
- `setup`: registers the `name` command (`usage` "call me <name>", `pattern` today's
  `NAME_PATTERN`, a match whose name fails `validName` and doesn't start with the trigger is not a
  match; run → `setName` with `validName`, reply `got(name)` or `pickAnother`) with `extras`; and
  middleware learning names from @tags (`learnedName`, never the sender, `learn` ignores people
  who already have a row).
- `expect(heard)`: DMs only; `person(sender)`: unnamed, asked within `replyWindowMs` → an
  expectation whose `answer(turn)` returns `false` when `turn.called || turn.exact`, else asks
  `reader.nameIn(turn.here, turn.text)` (no reader → `false`), saves it under the per-handle lock,
  replies `got(name)`, returns `true`.
- `afterTurn(turn)`: skip when `answeredBy === "names"` or `!ask` or not a group context; skip
  when `quietWhile(asker)`; then today's `countOrAsk` under the per-handle `KeyedLock` (no name;
  not held; `turnsBetweenAsks` counting; `rememberAsking` then `chat.sendTo([handle],
  ask-name:<handle>[:<n>], [{ type: "text", value, asksName: true }])`).
- `askAlong(handle)` (under the same lock): unnamed → `rememberAsking`, return `askAlong` text;
  `askAlongParts` wraps it as `[{ type: "text", value, asksName: true }]` or `[]`.

Mushy passes `validName: typedName`, `learnedName: usableName` (both stay in
`@mushy/core/people/names.ts`), `quietWhile: drafts.isAsking`, its texts, and
`extras: { understand: NAME_UNDERSTANDING }`. `setName`'s timestamp is wall clock (today's
`new Date()`), `rememberAsking`'s is `api.now()` (today's `this.now()`).

#### 2.2.3 `intro`: first-message introduction and the `card` command

```ts
export type Introduction =
  | { kind: "card"; dmLine: string; dmNameLine: string }
  | { kind: "line"; text: string };

export function introduce(parts: Part[], introduction: Introduction, isGroup: boolean): Introduced;

export type IntroTexts = {
  noCard: string;
  heresMyContact: string;
  introduceTo(names: string): string;
};

export type IntroOptions<X extends object> = {
  introduction: Introduction;
  card: boolean;
  words?: string[];
  texts?: Partial<IntroTexts>;
  extras?: Partial<X>;
};

export function intro<X extends object>(options: IntroOptions<X>): Plugin<X>;
```

`introduce` is today's `introduce`/`withCard`/`groupWithCard`/`dmOpening` (only ever called for a
first message now; `introduced = parts changed || parts contain a contact`, which is today's
`introduced` flag). Hooks: `introduce` (2.1.10), `setup` registering `card` (today's
`CARD_WORDS`, `NO_CARD`, `here's my contact`, `hey <list>, i'm mushy, here's my contact` →
`introduceTo`). Mushy builds `introduction` from config exactly as `introductionFor(card,
contactLine)` does today.

#### 2.2.4 `groups`: new-group greeting, memberships, member sync, welcome back

```ts
export interface GroupStore {
  conversationOfChat(chatId: string): Promise<string | null>;
  syncMembers(chatId: string, handles: string[]): Promise<void>;
  markRemoved(chatId: string): Promise<void>;
  markBack(chatId: string): Promise<void>;
  groupConversation(chatId: string): Promise<string>;
  removedChats(): Promise<string[]>;
}

export type GroupsOptions = {
  store: GroupStore;
  roster: Roster | null;
  introduction: Part[];
  checkMs?: number;
  introducedLatelyMs?: number;
};

export function groups<X extends object>(options: GroupsOptions): Groups<X>;

export class Groups<X extends object> implements Plugin<X> {
  readonly name: "groups";
  readonly check: () => Promise<void>;
  introduce(chatId: string, conversationId: string, key: string): Promise<void>;
}

export class MemoryGroupStore implements GroupStore {
  constructor(core: MemoryStore);
  readonly synced: { chatId: string; handles: string[] }[];
  readonly removed: Set<string>;
}
```

Today's `Greeter` + `Memberships` + `Rejoin` in one plugin, unchanged inside:
- `firstLook`: a group whose chat isn't in `api.chats`, or (with a roster) one whose members
  `wouldSync`.
- `beforeRoute`: `greetNewGroup` (known → nothing; `conversationOfChat` → remember; else
  `api.record` a `joined` part under `<messageId>:joined` and introduce with key
  `greeting:<conversation>`).
- `afterRoute`: `seen` (first event from a group after a start syncs its members once).
- `setup`: with a roster, `every(checkMs = 3000, "memberships", check)`.
- `check`: first read is a baseline except removed chats Mushy is in again; out → in welcomes
  (gate `api.allowsGroup`, `markBack`, `groupConversation`, introduce with
  `joined:<chat>:<now>`, sync); in → out `markRemoved`; member changes sync.
- `introduce` skips a chat introduced in the last 10 minutes and sends `introduction` (Mushy
  passes the card, `pause(1000)`, "yo make sure to save my contact" with `repliesToPrevious`, and
  "then text mushy to activate me").
- Greeting writes `api.chats.remember` exactly where `Greeter.known.set` happens today.

#### 2.2.5 `access`: the beta gate

```ts
export interface AccessStore {
  mode(): Promise<string>;
  allows(chatId: string, sender: string): Promise<boolean>;
}

export type AccessOptions = { store: AccessStore; refreshMs?: number; restrictedMode?: string };

export function access<X extends object>(options: AccessOptions): Access<X>;

export class Access<X extends object> implements Plugin<X>, Gate {
  readonly name: "access";
  readonly refresh: () => Promise<void>;
  allows(event: Inbound): Promise<boolean>;
  allowsGroup(chatId: string, members: string[]): Promise<boolean>;
}

export class MemoryAccessStore implements AccessStore {
  mode: string;
  readonly allowed: Set<string>;
}
```

Today's `ReleaseMode` (`restrictedMode` default `"beta"`): `setup` registers itself with
`api.gate`, `onStart(refresh)` and `every(refreshMs = 10_000, "release mode", refresh)`. Outside
the restricted mode everything is allowed without a store call; inside, `allows(chatId, sender)`
per sender and per member for groups. Tester data and `beta_allows`'s rule stay in the database.

#### 2.2.6 `help`: help and hello

```ts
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

export function help<X extends object>(options: HelpOptions<X>): Help<X>;

export class Help<X extends object> implements Plugin<X> {
  readonly name: "help";
  lines(): string[];
  shortHelp(): string;
}
```

Registers `hello` (words `[""]`, key `hello:<conversation>:<10-minute window>`, text
`hello(shortHelp)` where `shortHelp` is the first command with a `help` sentence, in
`api.commands()` order) and `help` (words `help`, `?`; sends `lines()`: `[noNotes]` without notes,
else one text `[lead, ...notes].join("\n")`). Mushy passes `HOW_TO_REACH`, `TRY_THESE`,
`hey, <short>` and `extras.help = { understand: HELP_UNDERSTANDING }`.

### 2.3 `@parley/supabase`

```
src/
  index.ts
  client.ts      SupabaseClientLike, parleyDb(), must()
  schema.ts      ParleySchema: the subset of tables/RPCs Parley touches
  inbox.ts       SupabaseInbox (InboxStore & ActionStore)
  people.ts      SupabasePeople, peopleNames()
  outbox.ts      SupabaseOutbox, enqueue(), conversationWith()
  drafts.ts      SupabaseDrafts
  names.ts       SupabaseNames
  groups.ts      SupabaseGroups
  access.ts      SupabaseAccess
  stores.ts      supabaseStores()
  realtime.ts    RealtimeWakeups, outboxWakeup()
  testing/       index.ts fake-client.ts   (entry @parley/supabase/testing)
```

```ts
export type SupabaseClientLike = SupabaseClient<any, any, any>;

export type ParleyStores = {
  core: CoreStore;
  drafts: DraftStore;
  names: NameStore;
  groups: GroupStore;
  access: AccessStore;
};

export function supabaseStores(client: SupabaseClientLike): ParleyStores;

export class SupabaseInbox implements InboxStore, ActionStore { constructor(client: SupabaseClientLike) }
export class SupabasePeople implements PeopleStore { constructor(client: SupabaseClientLike) }
export class SupabaseOutbox implements OutboxStore { constructor(client: SupabaseClientLike) }
export class SupabaseDrafts implements DraftStore { constructor(client: SupabaseClientLike) }
export class SupabaseNames implements NameStore { constructor(client: SupabaseClientLike) }
export class SupabaseGroups implements GroupStore { constructor(client: SupabaseClientLike) }
export class SupabaseAccess implements AccessStore { constructor(client: SupabaseClientLike) }

export function enqueue(client: SupabaseClientLike, message: QueuedMessage): Promise<string>;
export function conversationWith(client: SupabaseClientLike, handles: string[]): Promise<string>;
export function peopleNames(
  client: SupabaseClientLike,
  handles: string[],
): Promise<Record<string, string>>;

export type ChangeFilter = { event: "INSERT"; schema: string; table: string; filter?: string };
export type Change = { new: Record<string, unknown> };
export type StatusListener = (status: string, error?: Error) => void;
export type ChangeChannel = {
  on(type: "postgres_changes", filter: ChangeFilter, callback: (change: Change) => void): ChangeChannel;
  subscribe(callback: StatusListener): ChangeChannel;
};
export type ChangeSource = {
  channel(name: string): ChangeChannel;
  removeChannel(channel: ChangeChannel): Promise<unknown>;
};

export type Wakeup = {
  label: string;
  filter: ChangeFilter;
  wake(change: Change): Promise<void>;
  catchUp(): Promise<void>;
};

export type WakeupLog = {
  on: string;
  back: string;
  down(reason: string): string;
};

export type WakeupOptions = {
  channel?: string;
  retryMs?: number;
  log?: (line: string) => void;
  lines?: Partial<WakeupLog>;
  reporter?: Reporter;
};

export class RealtimeWakeups {
  constructor(source: ChangeSource, wakeups: Wakeup[], options?: WakeupOptions);
  isConnected(): boolean;
  readonly start: () => void;
  readonly stop: () => Promise<void>;
}

export function outboxWakeup(drain: () => Promise<void>): Wakeup;
```

- **Typing.** The classes accept any Supabase client (`SupabaseClientLike`) and narrow it once
  in `parleyDb(client)` to `SupabaseClient<ParleySchema>`. `schema.ts` is a hand-kept subset of
  Mushy's generated `Database` (tables `conversations`, `provider_chats`, `participants`,
  `people`, `messages`, `message_actions`, `follow_ups`, `release_mode`; RPCs `record_inbound`,
  `conversation_for`, `claim_outbound`, `sync_group_members`, `mushy_removed`, `mushy_back`,
  `group_conversation`, `removed_chats`, `beta_allows`), columns Parley reads or writes only.
  Drift guard: `apps/bot/test/parley-schema.test.ts` holds type-level assertions that every
  `ParleySchema` row/insert/RPC signature is assignable from Mushy's generated
  `@mushy/core/db/types`, so `npm run typecheck` fails when a migration breaks Parley.
- **Queries are copied, not rewritten**: same `from`/`rpc`, same column strings (for example
  `is_group, card_sent, participants(handle), provider_chats(provider_chat_id)`), same
  `onConflict`/`ignoreDuplicates`, same `maybeSingle`/`single`. Section 3.5 lists each one.
- **Runtime-neutral**: only `@supabase/supabase-js` and web APIs. The pay worker imports
  `enqueue` and `conversationWith`.
- **Realtime** is today's `adapters/realtime.ts` generalized: one channel, one `.on` per wakeup in
  the given order, `catchUp()` of each (in order) on every SUBSCRIBED, rebuild after `retryMs`
  (30s) on any other status, log once down and once back, generation counter so old channels'
  statuses are ignored. `outboxWakeup(drain)` subscribes to `messages` inserts with
  `status=eq.queued` (label `outbox drain (realtime)`). Mushy adds its own `game_events` wakeup
  (4.1) first, and passes its log lines (`realtime on: payments wake mushy right away`, …).
- `FakeSupabase` (entry `@parley/supabase/testing`) is today's `FakeDb` + `FakeQuery` from
  `apps/bot/test/fake-chat.ts`, restricted to Parley tables and RPCs, plus a `calls: string[]`
  log (`from <table>`, `rpc <fn>`) and the chat-outbox test's offline/broken-table switches.

### 2.4 `@parley/imessage`

```
src/
  index.ts
  transport.ts   createIMessage, IMessageTransport (send, watch, close, recent, memberships)
  inbound.ts     toInbound, recentText, reaction/tapback mapping
  render.ts      tags → text + mention ranges, nickname cache
  sent-log.ts    FileSentLog
  vcard.ts       vcard, writeContactCard, Card
  helper.ts      ensureHelper (entry @parley/imessage/helper)
scripts/helper.ts   calls ensureHelper(); what `npm run helper -w @parley/imessage` runs
```

```ts
export type KitSdk = Pick<
  IMessageSDK,
  "send" | "getMessages" | "listGroupMemberships" | "startWatching" | "close" | "nickname"
>;

export type IMessageOptions = { contactCard?: string | null; findSentDelayMs?: number };

export type IMessage = Transport & History & Roster;

export function createIMessage(sdk?: KitSdk, options?: IMessageOptions): IMessage;
export function toInbound(message: ChatDbMessage): Inbound | null;
export function recentText(message: ChatDbMessage): RecentText[];

export class FileSentLog implements SentLog {
  constructor(path: string);
}

export type Card = { name: string; phone: string | null; email: string | null };
export function vcard(card: Card, photoJpeg?: Uint8Array): string;
export function writeContactCard(
  card: Card,
  options: { photo: string | URL; dir?: string },
): Promise<string>;

// @parley/imessage/helper
export function ensureHelper(): void;
```

- `adapters/imessage.ts` moves with one change: `Watcher` loses its `Lanes` (core owns them);
  `watch(onEvent)` calls `onEvent(event)` for each row `toInbound` keeps, in order.
  `capabilities` is all-true (2.1.3).
- `writeContactCard` takes the photo path instead of resolving
  `../../../../assets/contact-photo.jpg` itself; Mushy passes
  `new URL("../../../assets/contact-photo.jpg", import.meta.url)` from `apps/bot/src/main.ts`.
  The default directory becomes `join(tmpdir(), "parley")`; Mushy passes
  `join(tmpdir(), "mushy")` as `dir`, so the card file's path is unchanged.
- `package.json` owns `"@photon-ai/imessage-kit": "github:ka1ku/imessage-kit#mushy"` and
  `better-sqlite3` (moved from `apps/bot/package.json`), and a `helper` script. `apps/bot`'s
  `predev`/`prestart`/`helper` become `npm run helper -w @parley/imessage`. The helper's messages
  name `@parley/imessage` instead of `apps/bot` as the package that pins the fork.
- "iMessage fixes go upstream" still holds: Parley's adapter maps the kit, the kit is fixed in the
  fork.

### 2.5 `@parley/testing`

```ts
export type MemoryWorld = {
  store: MemoryStore;
  drafts: MemoryDraftStore;
  names: MemoryNameStore;
  groups: MemoryGroupStore;
  access: MemoryAccessStore;
  calls: string[];
  stores: {
    core: CoreStore;
    drafts: DraftStore;
    names: NameStore;
    groups: GroupStore;
    access: AccessStore;
  };
};

export type WorldSetup = {
  now?: () => number;
  people?: { handle: string; name: string | null }[];
  groups?: Record<string, string>;
};

export function memoryWorld(setup?: WorldSetup): MemoryWorld;

export function recordCalls<T extends object>(target: T, label: string, log: string[]): T;

export class RecordingOutbox implements OutboxLike {
  constructor(store: MemoryStore);
  readonly sent: SendInput[];
  readonly send: (input: SendInput) => Promise<Outbound>;
  readonly drain: () => Promise<void>;
  said(): string[];
  dms(handle: string): string[];
}

export type ReactionKind = "like" | "dislike" | "love" | "laugh";
export type Tag = { name: string; address: string };

export class Inbounds {
  constructor(defaults?: Partial<Inbound>);
  readonly text: (from: string, value: string, over?: Partial<Inbound>) => Inbound;
  readonly reaction: (
    from: string,
    target: string,
    kind?: ReactionKind,
    removed?: boolean,
  ) => Inbound;
  readonly tagged: (from: string, value: string, tags: Tag[], over?: Partial<Inbound>) => Inbound;
}

export class FakeTransport implements Transport, History, Roster {
  constructor(options?: { capabilities?: Partial<Capabilities> });
  readonly capabilities: Capabilities;
  readonly calls: string[];
  readonly sends: { target: Target; parts: Part[] }[];
  readonly texts: RecentText[];
  emit(event: Inbound): void;
  failNext(error: Error): void;
  setMembership(chatId: string, joined: boolean, members: string[]): void;
  readonly tick: () => Promise<void>;
}

export class TestClock {
  now: number;
  readonly read: () => number;
  advance(ms: number): void;
}

export function readOut(input: SendInput): string;
export function firstOf<T>(items: T[], what: string): T;
```

- `memoryWorld` wires one `MemoryStore` and the plugin memory stores over the same rows (people
  shared by `PeopleStore` and `NameStore`, chats shared by core and groups), wraps every store in
  `recordCalls` so `calls` reads like `core.record`, `drafts.open`, …, and seeds the default group
  `any;+;group1` → `c1` (today's `fakeChat` default).
- `RecordingOutbox` is today's `FakeOutbox`: dedupes on the key, returns `out-N`/`guid-N`, and also
  writes each send into the memory store (`addSent`) so reactions and inline replies to it resolve.
- `Inbounds` is today's `FakeChat.text/reaction/tagged` (messages `in-guid-N`).
- `readOut` joins non-pause parts with ` | ` (texts untagged, others `[type]`), as today.
- Mushy-only fakes stay in the app (`FakeMoney`, the games `MemoryStore`, `RecordingModel`,
  `reading()`).

---

## 3. Move map

Legend: **→** destination; "stays" = remains in place with the noted edits.

### 3.1 `apps/bot/src/conversation/**`

| File | Destination | What changes |
|---|---|---|
| `index.ts` | deleted | Replaced by `@parley/core`'s index and `apps/bot/src/understanding/index.ts`. |
| `bot.ts` | → `packages/parley/core/src/bot/bot.ts` (Bot, createBot, start/stop) + `bot/timers.ts` (`runTimer`) | DB → `store`; builtins/greeter/memberships/names/drafts/zones removed (plugins, app); lanes added to `start`; `CONTACT_LINE`, `FIRST_DM_LINE`, `FIRST_DM_NAME_LINE` → `apps/bot/src/wording.ts`; `introductionFor` → `apps/bot/src/chat.ts`; `ownHandles` → `chat.ts` (`self`). |
| `commands.ts` | → `core/src/commands/command.ts`, `commands/match.ts`; `withoutMentions` → `core/src/text/mentions.ts` | `understand`/`Understand` removed (extension `X`); `Field` → `plugins/src/drafts/slots.ts`; `usageReply` takes the trigger. |
| `registry.ts` | → `core/src/bot/registry.ts` | Keeps commands (app list + plugin list), actions, middleware, notes, `run`, `insteadOf`, `wrongPlace`. `contexts`, `answers` → Mushy understanding; `help()`/`shortHelp()` → help plugin; `recordInbound` → `SupabaseInbox.record`; `HOW_TO_REACH`, `TRY_THESE`, `GROUP_ONLY`, `START_IN_GROUP` → `wording.ts`. |
| `context.ts` | → `core/src/chat/chat.ts` (ChatSender) + `chat/context.ts` (MessageContext, ReactionMessageContext) | `message_actions` upsert → `ActionStore.attach`; `names()` → `PeopleStore.names`; `askNameDm` removed (names plugin uses `sendTo`); `dm`'s `after` → `extra: Part[]`; trigger guard takes the trigger. |
| `routing.ts` | → `core/src/bot/router.ts` (+ `bot/address.ts`, `bot/directory.ts`) | The pipeline of 2.1.9. DB → `InboxStore` (`reactedTo`, `sentParts`, `lastGroupOf`, `record`). Reader calls, `recentChat`, `chatLine`, `replyConversation`, `addressedFor`, `answerIn`, `listeningTo` → `apps/bot/src/understanding/plugin.ts`. |
| `outbox.ts` | → `core/src/outbox/outbox.ts`, `outbox/sent-log.ts`, `outbox/types.ts`; transport types → `core/src/transport/types.ts`; `introduce`/`withCard`/`groupWithCard`/`dmOpening` → `plugins/src/intro/introduce.ts` | DB → `OutboxStore`; `enqueue` → store; `node:timers/promises` sleep → runtime-neutral unref'd timer; `Delivered` → `SentRecord` (same JSON). |
| `drafts.ts` | → `plugins/src/drafts/drafts.ts` + `fill.ts` | DB → `DraftStore`; `Reader` → `DraftReader`; `cmd.understand` → `slotsOf(cmd)`; `registry` → `api`; texts/regexes → options (Mushy values in `wording.ts`); `"mushy"` turn label → `botLabel`. |
| `reader.ts` | → `apps/bot/src/understanding/reader.ts` | Takes `bot.commands()`, its own contexts, `Zones`; `BOT_NAME` stays. |
| `names.ts` | → `plugins/src/names/names.ts` | DB → `NameStore`; `reader.read` → `NameReader`; texts → options; `askNameDm` → `chat.sendTo`. |
| `greeting.ts` | → `plugins/src/groups/greeter.ts` | `provider_chats` lookup → `GroupStore.conversationOfChat`; `recordInbound` → `api.record`; `known` map → `api.chats`; introduction parts → option (`wording.ts`). |
| `memberships.ts` | → `plugins/src/groups/memberships.ts` | `sync_group_members` → `GroupStore.syncMembers`; gate → `api.allowsGroup`. |
| `rejoin.ts` | → `plugins/src/groups/rejoin.ts` | RPCs → `GroupStore`. |
| `beta.ts` | → `plugins/src/access/access.ts` | DB → `AccessStore`; `Gate` type → core; `MODE_REFRESH_MS` → option default. |
| `zones.ts` | → `apps/bot/src/understanding/zones.ts` (stays Mushy) | Reads through an app `ZoneStore` (`SupabaseZoneStore` in the same folder, memory one in tests) so tests don't need a fake Db. |
| `vcard.ts` | → `packages/parley/imessage/src/vcard.ts` | Photo path is a parameter; `Buffer` → `Uint8Array` input (base64 via `Buffer.from` inside, Node package). |
| `builtins/card.ts` | → `plugins/src/intro/card-command.ts` | Texts/words → options; `understand` → `extras` (Mushy's `CARD_UNDERSTANDING`). |
| `builtins/help.ts` | → `plugins/src/help/help.ts` | Texts → options; `understand` → `extras`. |
| `builtins/people.ts` | → `plugins/src/names/name-command.ts` + `names/learn.ts` | DB → `NameStore`; `typedName`/`usableName` → options; `NAME_DESCRIBE`/`NAME_FIELD`/`NAME_EXAMPLES`/`nameArgs` → `apps/bot/src/understanding/builtins.ts`; `gotName`, "pick a different name" → `wording.ts`. |
| `builtins/index.ts` | deleted | |
| `understand/types.ts` | → `apps/bot/src/understanding/types.ts` | Adds `Understand<A>` (= `Slots` + `describe`, `examples`, `answersQuestions`, `movesMoney`, `ownWordsOnly`, `listensFor`) and `Ai = { understand: Understand<unknown> }`; `Command` → `Command<unknown, Ai>`. |
| `understand/check.ts` | → `apps/bot/src/understanding/check.ts` | Imports `Field` from `@parley/plugins`. |
| `understand/policy.ts` | → `apps/bot/src/understanding/policy.ts` | none |
| `understand/schema.ts` | → `apps/bot/src/understanding/schema.ts` | `Field` from `@parley/plugins`. |
| `understand/prompt.ts` | → `apps/bot/src/understanding/prompt.ts` | none |
| `understand/system-prompt.ts` | → `apps/bot/src/understanding/system-prompt.ts` | none |

New in `apps/bot/src/understanding/`: `index.ts` (barrel), `plugin.ts` (`Understanding`, the
Parley plugin: `mayOverhear`, `overhear`, `unmatched`, contexts, answers), `readers.ts`
(`DraftReader` and `NameReader` over `Reader`), `recent-chat.ts` (History → `ChatLine[]`),
`builtins.ts` (understand blocks for `name`, `card`, `help`), `command.ts` (`understanding()`
helper that fills a default `toArgs`, today's `understandWithArgs`).

### 3.2 `apps/bot/src/adapters/**`

| File | Destination | What changes |
|---|---|---|
| `imessage.ts` | → `packages/parley/imessage/src/transport.ts`, `inbound.ts`, `render.ts` | Lanes removed; types from `@parley/core`; `capabilities` added. |
| `sent-log.ts` | → `packages/parley/imessage/src/sent-log.ts` | `Delivered` → `SentRecord`; `SingleFlight` from `@parley/core`. |
| `realtime.ts` | → `packages/parley/supabase/src/realtime.ts` (generic) | Fixed filters → `Wakeup[]`; log lines → options. Mushy's `game_events` wakeup → new `apps/bot/src/adapters/wakeups.ts`. |
| `fireworks.ts` | stays | Imports `check`, `prompt`, `schema`, types from `../understanding`. |

### 3.3 `apps/bot/src/lib/**`

| File | Destination |
|---|---|
| `claims.ts` | → `packages/parley/core/src/concurrency/claims.ts` (internal) |
| `each-limited.ts` | → `core/src/concurrency/each-limited.ts` (exported) |
| `keyed-lock.ts` | → `core/src/concurrency/keyed-lock.ts` (exported) |
| `keyed-single-flight.ts` | → `core/src/concurrency/keyed-single-flight.ts` (exported) |
| `lanes.ts` | → `core/src/concurrency/lanes.ts` (exported) |
| `single-flight.ts` | → `core/src/concurrency/single-flight.ts` (exported) |
| `fail-open.ts` | stays; imports `reportError` from `./report` |
| (new) `report.ts` | Mushy's one `Reporter`: `createReporter({ connectionErrorTypes: ["StripeConnectionError"] })`, exported as `reporter` and `reportError` |

### 3.4 Chat-generic parts of `packages/core/src/**` (`@mushy/core`)

| File | Destination | Notes |
|---|---|---|
| `messages/parts.ts` | → `packages/parley/core/src/text/parts.ts` | `Part` etc. via `@parley/core/text`. |
| `messages/queue.ts` | → `packages/parley/supabase/src/outbox.ts` (`enqueue`) | Pay worker imports from `@parley/supabase`. |
| `messages/text.ts` | → `core/src/text/parts-text.ts` | Dashboard (`src/lib/reviews.ts`) and review import `partsText` from `@parley/core/text`. |
| `text/trigger.ts` | → `core/src/text/trigger.ts` as `createTrigger`; **stays** in `@mushy/core` as a 10-line module: `export const trigger = createTrigger("mushy")`, `TRIGGER`, and the three named wrappers | Keeps `style.ts`, `names.ts` and Mushy callers unchanged. |
| `text/tags.ts` | → `core/src/text/tags.ts` | `@mushy/core/people/directory.ts`, pay test and Mushy import from `@parley/core/text`. |
| `text/thoughts.ts` | → `core/src/text/thoughts.ts` | Trigger becomes a parameter. |
| `text/list.ts` | → `core/src/text/list.ts` | Engine index re-exports it from `@parley/core`. |
| `text/style.ts` | stays | Mushy's style rules. |
| `platform/offline.ts` | → `core/src/errors/offline.ts` + `errors/reporter.ts` | Stripe type → option; singleton → Mushy's `lib/report.ts`. |
| `people/names.ts` | stays | `typedName`, `usableName` passed to the names plugin; `firstName` used by pay. |
| `people/directory.ts` | stays | `names` re-exports `peopleNames` from `@parley/supabase`; `tag` from `@parley/core/text`. |
| `db/*`, `platform/env.ts`, `platform/hono.ts`, `time/*`, `money/*`, `payments/*`, `checkout/*`, `people/phone.ts` | stay | Mushy domain. |

`@mushy/core` tests: `thoughts.test.ts`, `messages-text.test.ts`, `offline.test.ts` and the tag/trigger
cases in `text.test.ts` → `packages/parley/core/test/`; a trigger test that pins
`createTrigger("mushy")` stays in `@mushy/core` with `style.test.ts`.

### 3.5 Where every Supabase query moves

| Query (unchanged) | Today | New home |
|---|---|---|
| `rpc record_inbound` | `registry.recordInbound` | `SupabaseInbox.record` |
| `messages` select `conversation_id, message_actions(action, data)` by `provider_message_id`, `maybeSingle` | `routing.reactedMessage` | `SupabaseInbox.reactedTo` |
| `messages` select `parts` by `provider_message_id`, `direction = out`, `maybeSingle` | `routing.mushyMessage` | `SupabaseInbox.sentParts` |
| `messages` select `conversation_id, conversations!inner(is_group)`, in, by sender, group, newest, limit 1 | `routing.lastGroupOf` | `SupabaseInbox.lastGroupOf` |
| `message_actions` upsert, `onConflict message_id`, ignore duplicates | `context.recordAction` | `SupabaseInbox.attach` |
| `people` select `handle, name` in handles | `@mushy/core` `people/directory.names` | `SupabasePeople.names` / `peopleNames` |
| `messages` upsert on `idempotency_key` ignore duplicates + select `id` | `@mushy/core` `messages/queue.enqueue` | `SupabaseOutbox.enqueue` / `enqueue` |
| `rpc conversation_for` | `outbox.conversationIdFor`; pay `destination.ts` | `SupabaseOutbox.conversationWith` / `conversationWith` |
| `rpc claim_outbound` | `outbox.claimAndSend` | `SupabaseOutbox.claim` |
| `messages` select `status` by id | `outbox.stillSending` | `SupabaseOutbox.statusOf` |
| `messages` select `id, conversation_id, status, provider_message_id, last_error` by id | `outbox.send` | `SupabaseOutbox.outbound` |
| `conversations` select `is_group, card_sent, participants(handle), provider_chats(provider_chat_id)` | `outbox.prepareAttempt` | `SupabaseOutbox.destination` |
| `provider_chats` upsert | `outbox.saveChatId` | `SupabaseOutbox.saveChatId` |
| `conversations` update `card_sent` | `outbox.updateConversation` | `SupabaseOutbox.markIntroduced` |
| `messages` update sent | `outbox.markSent` | `SupabaseOutbox.markSent` |
| `messages` update queued/failed + `not_before` + `last_error` | `outbox.recordFailure` | `SupabaseOutbox.markFailed` |
| `follow_ups` select `data, expires_at` by chat + handle | `drafts.open` | `SupabaseDrafts.open` |
| `follow_ups` delete | `drafts.drop` | `SupabaseDrafts.drop` |
| `follow_ups` upsert `onConflict chat_id,handle` | `drafts.save` | `SupabaseDrafts.save` |
| `follow_ups` select `chat_id, handle` not expired | `drafts.loadWaiting` | `SupabaseDrafts.waiting` |
| `people` select `name, asked_name_at, name_asks, turns_since_ask` | `names.person` | `SupabaseNames.person` |
| `people` upsert asked / turns | `names.rememberAsking` / `countTurn` | `SupabaseNames.rememberAsking` / `countTurn` |
| `people` upsert `handle, name, updated_at` | `builtins/people.saveName` | `SupabaseNames.setName` |
| `people` upsert learned names, ignore duplicates | `builtins/people.use` | `SupabaseNames.learn` |
| `provider_chats` select `conversation_id` by chat | `greeting.conversationFor` | `SupabaseGroups.conversationOfChat` |
| `rpc sync_group_members` | `memberships.sync` | `SupabaseGroups.syncMembers` |
| `rpc mushy_removed` / `mushy_back` / `group_conversation` / `removed_chats` | `rejoin.*` | `SupabaseGroups.*` |
| `release_mode` select `mode` | `beta.load` | `SupabaseAccess.mode` |
| `rpc beta_allows` | `beta.allowed` | `SupabaseAccess.allows` |
| `conversations` select `time_zone, participants(handle)`; update `time_zone` where null | `zones.ts` | stays Mushy: `apps/bot/src/understanding/zones.ts` (`SupabaseZoneStore`) |
| Realtime channel on `game_events` + `messages` | `adapters/realtime.ts` | `RealtimeWakeups` (`@parley/supabase`) + `gameWakeup` (`apps/bot/src/adapters/wakeups.ts`) |
| Engine, money, review, winnings, fees queries | `engine/store.ts`, `money/*`, `review/*` | stay |

Optional SQL changes (not needed, not part of this work; each would be its own migration):
- `bot_removed`/`bot_back` as the canonical names with `mushy_removed`/`mushy_back` kept as
  wrappers, so a non-Mushy Parley user doesn't call `mushy_*`.
- A view or generated column `conversations.introduced` aliasing `card_sent`.
- One `enqueue_outbound(...)` RPC returning the id, saving the second round trip of `enqueue`
  (a speed change, so only with the owner's go-ahead).
- `record_inbound` returning `is_group` with the conversation would let `dmScope` skip nothing
  today; not worth it.

### 3.6 `apps/bot/test/**`

| File | Destination | What changes |
|---|---|---|
| `fake-chat.ts` | split: generic parts → `@parley/testing` (`Inbounds`, `RecordingOutbox`, `readOut`, `firstOf`, `memoryWorld`); `FakeDb`/`FakeQuery` → `@parley/supabase/testing`; `FakeMoney`, games `MemoryStore`, `RecordingModel`, `reading()`, `sentAction` → `apps/bot/test/fakes.ts` | |
| `bet-table.ts` | stays | Built on `memoryWorld` + `RecordingOutbox` + `createMushyBot`. |
| `chat-bot.test.ts` | split: routing/commands/gates/usage/group-only/reply keys/ask+reactions/tags/`use`/trigger guard/celebrate/start-stop/names-in-send/words/link → `packages/parley/core/test/bot.test.ts`; added/removed/members/greets-once/new-group → `packages/parley/plugins/test/groups.test.ts`; model paths ("anything else goes to the model", "always hears back", "not the exact syntax goes to the model", "a missing detail…", "model sees plain names") → `apps/bot/test/understanding.test.ts` | Core tests register a stub `unmatched` plugin where today's used a stub interpreter. |
| `chat-builtins.test.ts` | card/names/contact/tag names → `packages/parley/plugins/test/{intro,names}.test.ts`; vCard tests → `packages/parley/imessage/test/vcard.test.ts` | |
| `chat-outbox.test.ts` | `introduce` cases → `plugins/test/intro.test.ts`; outbox behavior (backoff, permanent, give up, sent-not-recorded, restart during outage, concurrency) → `core/test/outbox.test.ts` on `MemoryStore` with switches for offline/broken writes; DB-shape assertions ("records the guid", "last_error") → `supabase/test/outbox.test.ts` on `FakeSupabase`; "file log keeps entries" → `imessage/test/sent-log.test.ts` | Every test name kept. |
| `imessage.test.ts` | → `packages/parley/imessage/test/imessage.test.ts` | "watch hands the bot only rows worth reading, as events, in order" asserts the `onEvent` order; lane behavior is covered in core. |
| `realtime.test.ts` | → `packages/parley/supabase/test/realtime.test.ts`, except "a new game event drains only its own conversation" → `apps/bot/test/wakeups.test.ts` | |
| `lanes.test.ts`, `keyed-lock.test.ts` | → `packages/parley/core/test/` | Plus a new core test: `start()` routes transport events through lanes. |
| `chat-interpret.test.ts`, `recent-chat.test.ts`, `listening.test.ts`, `zones.test.ts`, `chat-names.test.ts` | stay (understanding/AI) | On the testing kit; the zero-DB test reads `world.calls`. |
| `engine.test.ts`, `bet*.test.ts`, `money*.test.ts`, `winnings.test.ts`, `review.test.ts`, `fees.test.ts`, `payout-cash-out.test.ts`, `config.test.ts`, `fail-open.test.ts` | stay | Import updates only (`createMushyBot`, `@parley/core` types). |
| (new, Phase 0) `golden-prompt.test.ts` | stays | Pins `prompt(...)` and `schema(...)` for Mushy's full command set. |
| (new, Phase 0) `round-trips.test.ts` | stays | Pins the exact store call sequence per scenario over `FakeSupabase` (5.2). |
| (new) `parley-schema.test.ts`, `wording.test.ts` | stays | Schema drift guard; every Parley text option set from `wording.ts`. |

`apps/bot/eval/**` stays; `harness.ts`'s `Stage` is rebuilt on `memoryWorld`,
`RecordingOutbox`, `createMushyBot` and `apps/bot/test/fakes.ts` (seeding drafts through
`world.drafts.rows`, replied-to texts through `world.store.addSent`, the DM's last group through
an inbound row, people through `world.store.people`). `Winnings` still needs a Mushy `Db`; the
eval passes a small Mushy-tables fake (`apps/bot/test/fakes.ts` `fakeMushyDb()`, today's
`FakeDb` behavior for `payout_accounts`, returning nothing).

---

## 4. Mushy on Parley

### 4.1 `apps/bot/src/main.ts`

```ts
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { createDb } from "@mushy/core/db/client";
import { createIMessage, FileSentLog, writeContactCard } from "@parley/imessage";
import { outboxWakeup, RealtimeWakeups, supabaseStores } from "@parley/supabase";
import { gameWakeup, WAKEUP_LINES } from "./adapters/wakeups";
import { loadConfig, type Config } from "./config";
import { reporter } from "./lib/report";
import { assembleMushy } from "./mushy";

const SENT_LOG_PATH = join(homedir(), ".mushy", "sent-not-recorded.json");
const CARD_DIR = join(tmpdir(), "mushy");
const CONTACT_PHOTO = new URL("../../../assets/contact-photo.jpg", import.meta.url);

const config = loadConfig();
const db = createDb(config.supabase.url, config.supabase.secretKey);
const imessage = createIMessage(undefined, { contactCard: await contactCardFile(config) });
const mushy = await assembleMushy({
  config,
  db,
  stores: supabaseStores(db),
  transport: imessage,
  history: imessage,
  roster: imessage,
  sentLog: new FileSentLog(SENT_LOG_PATH),
});

const wakeups = new RealtimeWakeups(
  db,
  [gameWakeup(mushy.drainGames, mushy.drainGamesIn), outboxWakeup(mushy.chat.bot.drainOutbox)],
  { lines: WAKEUP_LINES, reporter },
);

await mushy.chat.bot.start();
wakeups.start();
```

`contactCardFile` calls `writeContactCard(config.card, { photo: CONTACT_PHOTO, dir: CARD_DIR })`;
the startup line and `shutdown` are unchanged.

### 4.2 `apps/bot/src/mushy.ts`

```ts
export type MushyInput = {
  config: Config;
  db: Db;
  stores: ParleyStores;
  transport: Transport;
  history: History;
  roster: Roster;
  sentLog?: SentLog;
};

export type Mushy = {
  chat: MushyChat;
  money: Money | null;
  drainGames: () => Promise<void>;
  drainGamesIn: (conversationId: string) => Promise<void>;
  extras: string;
};

export async function assembleMushy(input: MushyInput): Promise<Mushy> {
  const chat = createMushyBot(chatOptionsFor(input));
  await keepFeesFresh(chat.bot, input.db);
  const stripes = stripesFor(input.config);
  const money = moneyFor(input.config, input.db, chat.bot, stripes);
  if (money && input.config.stripe && stripes) {
    addPayouts(chat, input.db, money, stripes, input.config.stripe.payUrl);
  }
  const engine = createEngine(chat, { store: dbStore(input.db), money }).add(bet);
  addReview(chat.bot, input);
  return {
    chat,
    money,
    drainGames: engine.drain,
    drainGamesIn: engine.drainIn,
    extras: extrasLine(input.config, money),
  };
}
```

`addPayouts` now calls `chat.names.holdWhile(money.hasPendingLink)` and registers
`Winnings` commands with `chat.bot.command(understood(command))`, **before** `createEngine`, as
today (command order = winnings, bet, then plugin commands). The release-mode refresh moves into
the access plugin (`onStart` + timer); fees keep their awaited first load here.

### 4.3 `apps/bot/src/chat.ts`: Mushy's bot on Parley

```ts
export type MushyStores = Pick<ParleyStores, "core" | "drafts" | "names" | "groups" | "access">;

export type MushyChatOptions = {
  stores: MushyStores;
  zones: ZoneStore;
  card: Card | null;
  contactLine: string;
  interpret: Interpreter | null;
  askNames: boolean;
  history: History | null;
  roster: Roster | null;
  now?: () => number;
  gated?: boolean;
} & ({ transport: Transport; sentLog?: SentLog } | { outbox: OutboxLike });

export type MushyChat = {
  bot: Bot<Ai>;
  understanding: Understanding;
  zones: Zones;
  drafts: Drafts<Ai>;
  names: Names<Ai>;
  help: Help<Ai>;
  groups: Groups<Ai>;
};

export function createMushyBot(options: MushyChatOptions): MushyChat;
```

Inside, in this order (order is behavior, see 2.1.10):

1. `zones = new Zones(options.zones, machineZone())`.
2. `understanding = new Understanding({ interpret, history, now, zones })`.
3. `drafts({ store, slotsOf: understandingOf, reader: understanding.draftReader, botLabel:
   "mushy", texts: DRAFT_TEXTS, patterns: DRAFT_PATTERNS })`.
4. `names({ store, ask: askNames, reader: understanding.nameReader, validName: typedName,
   learnedName: usableName, quietWhile: drafts.isAsking, texts: NAME_TEXTS,
   extras: { understand: NAME_UNDERSTANDING } })`.
5. `intro({ introduction: introductionFor(card, contactLine), card: card !== null, texts:
   INTRO_TEXTS, extras: { understand: CARD_UNDERSTANDING } })`.
6. `help({ texts: HELP_TEXTS, extras: { help: { understand: HELP_UNDERSTANDING } } })`.
7. `groups({ store, roster, introduction: GROUP_INTRODUCTION })`.
8. `access({ store })` only when `gated` (production); tests add gates with `bot.onlyWhen`.
9. `createBot<Ai>({ store: stores.core, trigger, self: ownHandles(card), dmScope: "lastGroup",
   texts: CORE_TEXTS, reporter, now, plugins: [drafts, names, intro, help, groups, access?,
   understanding], ...io })`.

Tests and the eval call `createMushyBot` with `memoryWorld()` stores and a `RecordingOutbox`,
which replaces today's `createBot({ db, outbox, interpret, card, askNames })`.

### 4.4 The AI layer as a Parley plugin (`apps/bot/src/understanding/plugin.ts`)

```ts
export type Ai = { understand: Understand<unknown> };

export type Answers = {
  command: string;
  hears(conversationId: string, who: string): boolean;
  answer(ctx: Context, args: unknown): Promise<unknown>;
};

export type ContextProvider = (ctx: Context) => Promise<unknown>;

export class Understanding implements Plugin<Ai> {
  readonly name = "understanding";
  readonly draftReader: DraftReader;
  readonly nameReader: NameReader;
  get enabled(): boolean;

  context(key: string, provide: ContextProvider): this;
  hearAnswers(answers: Answers): this;

  setup(api: PluginApi<Ai>): void;
  mayOverhear(event: Inbound): boolean;
  overhear(heard: Overhearing): Promise<Overheard | null>;
  unmatched(turn: TextTurn): Promise<boolean>;
}
```

- **Rule 1/2 (addressing).** Core computes `address` ("direct" when it starts with the trigger,
  @mentions Mushy, or is a DM; "passing" for "mushy" mid-sentence) and `repliedTo`. `unmatched`
  turns that into the model's `addressed` (`yes`/`in_passing`/`no`, today's `addressedFor`) and
  keeps `asAddressed`/`clearlyForMushy` in `reader.ts`. Without an interpreter `unmatched`
  returns `false`, and core does today's no-reader behavior (silent when passing, usage hint,
  `NOT_CAUGHT` as two texts).
- **`unmatched(turn)`** is today's `onText` after the exact match: `reader.read(turn.ctx, { text:
  turn.rest, typed: turn.text.trim(), conversation: replyConversation(turn.repliedTo), addressed,
  recent: recentChat(turn.event) })` → `quiet` nothing; passing and not an object nothing;
  failed/unclear/none → `turn.here.send(textParts(thoughtsOf(NOT_CAUGHT, trigger)))`; `{ say }` →
  `turn.here.send(textParts(thoughtsOf(say, trigger)))`; a command → `drafts.begin(turn.ctx,
  turn.here, reading, turn.rest, turn.asker)`. Returns `true`.
- **Rule 3 (typed answer to the open result question).** `hearAnswers(answers)` collects the
  engine's `GameAnswers`. `mayOverhear(event)`: a group, `api.chats.conversationOf(chatId)` known,
  and some `answers.hears(conversationId, sender)`. `overhear(o)`: no interpreter → `null`; else
  `reader.read(o.ctx, { text, typed: text, addressed: "listening" })`, only the listened-for
  command, `understand.toArgs` → `null` or an `Overheard` whose `act(ctx)` is
  `answers.answer(ctx, args)`. Core then stores, runs middleware, acts and calls `afterTurn`,
  exactly today's `maybeAnswer`.
- **Rule 4 (drafts).** `draftReader.read(turn, input)` = `reader.read(turn.ctx, { text:
  input.text, conversation: input.conversation, addressed: turn.direct ? "yes" : "no", recent:
  recentChat(turn.event) })`, mapping `{ say, asking }` → `{ say }`.
- **Names.** `nameReader.nameIn(ctx, text)` = today's `NameAsker.nameIn` (model with the
  conversation `[{ from: "mushy", text: "what should i call you?" }]`, `NAME_COMMAND`, `said`).
- **Context providers** (`context(key, provide)`) and the money re-read (`needsOwnWords`) stay in
  `Reader`; it reads commands from `api.commands()` captured in `setup`.
- `recentChat(event)` (`recent-chat.ts`) is today's `Router.recentChat`/`chatLine`: 15 texts, 20
  minutes, failure reported and dropped.

### 4.5 Engine, hearing, money, review, eval

- `createEngine(chat: MushyChat, options: EngineOptions)` uses only public APIs:
  `chat.bot.command(...)` (with `understood(...)` filling `toArgs`), `chat.bot.action(REACT,
  …)`, `chat.bot.every(POLL_MS, "games", drain)`, `chat.bot.onStart(loadHearing)`,
  `chat.bot.note(line)`, `chat.understanding.context("open_<game>"/"last_<game>", …)`,
  `chat.understanding.hearAnswers(new GameAnswers(...))`, `chat.zones.of(...)` in
  `ruleContext`, and in effects `chat.bot.chat.*` plus `chat.names.askAlongParts(who)` as
  `dm`'s `extra` (today `bot.nameQuestionFor`).
- `engine/hearing.ts`: `Answers` and `Context` come from `../understanding` and `@parley/core`;
  logic unchanged.
- `engine/index.ts` re-exports `list` from `@parley/core` instead of `@mushy/core/text/list`.
- `money/*`: `Chat` from `@parley/core`; `reportError` from `../lib/report`; `SingleFlight` from
  `@parley/core`. `Winnings.commands()` return `CommandSpec<Record<string, never>, Ai>`.
- `review/*`: `partsText` from `@parley/core`, `SingleFlight` from `@parley/core`, `names` from
  `@mushy/core/people/directory`; the `reply:` prefix is core's `REPLY_KEY_PREFIX` contract.
- `eval/harness.ts`: as in 3.6. The eval's `LoggedRun` keeps wrapping `command.run` on the objects
  from `bot.commands()` (still mutable, still the ones the router runs).

### 4.6 Pay worker and dashboard

- `apps/pay/src/app.ts` and `destination.ts`: `enqueue` and `conversationWith` from
  `@parley/supabase` (today `enqueue` from `@mushy/core/messages/queue` and a raw
  `conversation_for` RPC), same keys and parts. `apps/pay/test/app.test.ts` imports `tag` from
  `@parley/core/text`.
- `apps/dashboard/src/lib/reviews.ts`: `partsText` from `@parley/core/text`; the dashboard's
  `package.json` adds `@parley/core`.

---

## 5. Implementation phases

Every phase ends with `npm run lint`, `npm run typecheck`, `npm test` green, committed on
`parley` (staging only the phase's files). Test counts are checked with a name inventory, not
just totals: Phase 0 adds `scripts/test-names.mjs`, which runs every workspace's tests with
`--test-reporter=spec` and writes the sorted list of test names. Each phase diffs it against the
previous; a name may only disappear with an entry in `docs/parley/renamed-tests.md` (old name →
new name and file).

### Phase 0: guard rails and skeletons (one agent)

1. Record the baseline (`core 49 / bot 290 / pay 46`) and the name inventory.
2. Add `apps/bot/test/golden-prompt.test.ts`: the full Mushy command set (`assembleMushy`'s
   registrations with fakes) → `prompt(BOT_NAME, commands)` and `schema(commands)` byte-equal to
   `apps/bot/test/golden/prompt.txt` and `schema.json`.
3. Add `apps/bot/test/round-trips.test.ts` over today's `FakeDb`: the exact ordered list of
   `from`/`rpc` calls for: an unaddressed group text; `mushy status`; a DM text (last group
   lookup); a draft answer filled by code; a reaction on an ask message; a first text from an
   unknown group; a typed result answer while listening; a name answer in a DM; an outbox send to
   a new DM. These must not change in any later phase.
4. Create the five `packages/parley/*` skeletons (package.json, tsconfig, empty `src/index.ts`,
   one smoke test each), add the workspace glob and test script, move the kit and
   `better-sqlite3` dependencies to `@parley/imessage` (adding `@parley/*` deps to `apps/bot`,
   `apps/pay`, `apps/dashboard`, `packages/core`), run `npm install` once. **No later phase edits
   `package-lock.json`.**

Verification: green; bot 290 + new golden/round-trip tests; five smoke tests.

### Phase 1: storage seam, in place (one agent)

Only `apps/bot/src/conversation/**` and `apps/bot/test/fake-chat.ts` (if a type needs exporting).

- Add `conversation/store.ts` with the exact interfaces of 2.1.12 and 2.2 (`InboxStore`,
  `ActionStore`, `PeopleStore`, `OutboxStore`, `DraftStore`, `NameStore`, `GroupStore`,
  `AccessStore`), and `conversation/supabase/*.ts` implementing them with today's queries moved
  verbatim (3.5).
- Replace every `db.` call in `conversation/` with a store call. `createBot` still takes `db` and
  builds the Supabase stores itself, so no test changes.

Verification: every existing test passes unchanged; `round-trips.test.ts` identical; golden
prompt identical.

### Phase 2: hook seam, in place (one agent)

`apps/bot/src/conversation/**`, `apps/bot/src/engine/**`, `apps/bot/src/mushy.ts`,
`apps/bot/src/main.ts`, `apps/bot/src/adapters/**`, `apps/bot/test/**` setup helpers.

- Inside `conversation/`, create the final shapes as folders: `conversation/core/` (Bot, router
  pipeline 2.1.9, registry, chat, commands, outbox), `conversation/plugins/{drafts,names,intro,
  groups,access,help}/`, and `src/understanding/` (Mushy's AI layer, 4.4).
- Add `apps/bot/src/chat.ts` (`createMushyBot`) and `wording.ts`. Keep a temporary
  compatibility `createBot(options)` in `conversation/index.ts` that calls `createMushyBot` and
  returns a facade with today's methods (`context`, `hearAnswers`, `reloadDrafts`, `zones`,
  `holdNameAsksWhile`, `nameQuestionFor`, `help`), so the test files don't change yet.
- Move lanes from the iMessage `Watcher` into core `start()`.
- Engine takes `MushyChat` (the facade exposes it).

Verification: all tests pass unchanged; round trips and golden prompt identical;
**run the eval** (`npm run eval -w @mushy/bot -- --model <default> --repeat 3`): zero money-safety
violations and each run within ±3 of the latest baseline in `apps/bot/eval/baselines/`.

### Phase 3: extract packages

3a. **`@parley/core`** (one agent, first). Move `conversation/core/**`, `lib/` primitives,
`@mushy/core` text/messages/offline (3.4) into `packages/parley/core/src/`; update every import
in `apps/bot`, `packages/core`, `apps/pay`, `apps/dashboard`; `@mushy/core/text/trigger.ts`
becomes the `createTrigger("mushy")` module. Move the core-only tests (lanes, keyed lock, thoughts,
offline, messages-text, tags). Verification: green; name inventory unchanged except moved files;
`npx wrangler deploy --dry-run` in `apps/pay`; `npm run build -w @mushy/dashboard`.

Then in parallel (disjoint files; each leaves a one-line re-export shim at the old folder's
`index.ts` so `apps/bot` imports keep working, and touches nothing else in `apps/bot`):

3b. **`@parley/plugins`**: move `conversation/plugins/**` → `packages/parley/plugins/src/`, add
memory stores, port `introduce` and builtin tests.
3c. **`@parley/supabase`**: move `conversation/supabase/**` + generic realtime + `enqueue` →
`packages/parley/supabase/src/`, add `schema.ts`, `FakeSupabase` (`testing/`), port the
DB-shape outbox tests and realtime tests.
3d. **`@parley/imessage`**: move `adapters/imessage.ts`, `sent-log.ts`, `vcard.ts`,
`scripts/helper.ts`; port imessage, vcard and sent-log tests; check `npm run helper -w
@parley/imessage` builds or reports the helper.

3e. **`@parley/testing`** (after 3b): `memoryWorld`, `RecordingOutbox`, `FakeTransport`,
`Inbounds`, helpers, with self-tests; then the store contract test: one suite in
`packages/parley/testing/test/contract.test.ts` run against `MemoryStore` (and, in
`packages/parley/supabase/test/contract.test.ts`, the parts of it `FakeSupabase` can answer).

Verification per sub-phase: green; name inventory unchanged except moves; lint rule for the
package's own forbidden imports turned on in the same commit.

### Phase 4: rewire the app and port tests

4a. **App wiring** (one agent): remove the shims and the compatibility facade; new `main.ts`,
`mushy.ts`, `chat.ts` (4.1–4.3); engine, money, review, fireworks imports; `wakeups.ts`;
`lib/report.ts`; pay and dashboard imports.
4b. **Framework tests** (one agent, parallel with 4c): move/split `chat-bot`, `chat-builtins`,
`chat-outbox` into the Parley packages on the testing kit (3.6).
4c. **App tests + eval** (one agent, parallel with 4b): `fake-chat.ts` split into
`apps/bot/test/fakes.ts`, `bet-table.ts`, every remaining app test, `eval/harness.ts`,
`parley-schema.test.ts`, `wording.test.ts`; `round-trips.test.ts` re-pointed at
`createMushyBot` + `supabaseStores(new FakeSupabase(...))` with the same expected sequences.

4b and 4c start after 4a lands (they import its exports); they touch disjoint files (4b: Parley
`test/` folders and deleting the moved app test files; 4c: everything else under
`apps/bot/test` and `apps/bot/eval`).

Verification: green; total tests ≥ baseline + Phase 0 additions; name inventory matches except
documented renames; round trips and golden prompt identical; eval (3 repeats) as in Phase 2.

### Phase 5: boundaries, docs, final checks (one agent)

- Turn on every rule of 1.4; remove the old `botImports` kit exception and the
  `conversationInternals` rule.
- Update `CLAUDE.md` (layout, architecture arrows, "The bot" section pointing at Parley, the
  kit section naming `@parley/imessage`).
- Final: lint, typecheck, tests, name inventory, eval × 3, `wrangler deploy --dry-run` for pay,
  dashboard build, `npm run helper -w @parley/imessage`, then the owner runs `npm run dev:bot`
  once and texts the bot: a group text without mushy (silent), `mushy help`, a bet start, a 👍, a
  first DM (card + line), and checks `~/.mushy/sent-not-recorded.json` handling by restarting.

### Parallelism summary

| Phase | Agents | Can run together |
|---|---|---|
| 0 | 1 | — |
| 1 | 1 | — |
| 2 | 1 | — |
| 3a | 1 | — |
| 3b, 3c, 3d | 3 | yes (disjoint package dirs + their own old folders; no lockfile edits) |
| 3e | 1 | after 3b |
| 4a | 1 | — |
| 4b, 4c | 2 | yes (disjoint test trees) |
| 5 | 1 | — |

Phases 1 and 2 are deliberately serial and in place: they change behavior-bearing code while the
290 untouched tests and the golden/round-trip guards watch it. Extraction (3) is then mostly file
moves and import edits.

### Risks and mitigations

| Risk | Mitigation |
|---|---|
| Router refactor changes when or whether something is stored, or adds round trips | Round-trip golden test (Phase 0) over the real Supabase query code; zero-DB test on `world.calls`; the three-way parallel lookup kept in T2 (code review checklist: T2, `Reader.inputFor`'s `Promise.all`, engine `ruleContext`'s `Promise.all`). |
| Command or plugin order changes the model prompt/schema | Golden prompt/schema test; plugin order fixed in `createMushyBot` with a test asserting `bot.commands().map(name)`. |
| Wording drift (a default Parley text leaks into Mushy) | `wording.test.ts` asserts every Parley text option is set from `wording.ts`; the existing tests assert exact texts. |
| Sent-log file from before the switch can't be read | `SentRecord` keeps today's JSON names; a test loads a fixture written by today's `FileSentLog`. |
| Stored drafts from before the switch | Same `follow_ups.data` shape and `"mushy"` turn label; test with a fixture row (today's listening test already seeds one). |
| Two reporters → "offline" logged twice or never "back online" | One `reporter` in `lib/report.ts`, passed everywhere; a test that an outbox outage and a money outage log one line each way. |
| Supabase schema subset drifts from migrations | `parley-schema.test.ts` type assertions in `npm run typecheck`. |
| Pay worker bundle pulls Node code or plugin code | `workerSafe` lint on Parley core/plugins/supabase; `import type` only from plugins in supabase; `wrangler deploy --dry-run` in 3a and 5. |
| Kit fork dependency moves packages | Moved in Phase 0 with one `npm install`; `npm ls @photon-ai/imessage-kit`; helper check in 3d. |
| Lanes moved from transport to core | Core test for ordering/limit; imessage test for `onEvent` order; tests calling `bot.handle` directly are unaffected. |
| Chat directory now also filled after `record` | Only skips a redundant `provider_chats` lookup after a deduped `joined` record (2.2.4); covered by the greeting tests. |
| History read for draft answers starts after code-filled checks instead of before | Only matters when the model is called; a few microseconds. Accepted. |
| Concurrent sessions editing the repo | Work only on `parley`; stage per-phase files; never `git add -A`. |

---

## 6. Open questions

1. **`asksName` and `react` in core's `Part`.** They are plugin semantics (names, intro,
   reactions) living in a core type. Generalizing (e.g. `marks: string[]`) would change stored
   JSON in `messages.parts` and the sent log. **Recommendation:** keep both fields as they are,
   documented as "stored flags"; revisit only with a data migration.
2. **Turn label `"mushy"` in stored drafts and model input.** **Recommendation:** `botLabel`
   option (default `"bot"`), Mushy passes `"mushy"`; no data or prompt change.
3. **`@mushy/core` depending on `@parley/supabase` for `names()`.** The alternative is two copies
   of the same eight-line query. **Recommendation:** depend on it (`peopleNames`), it's
   runtime-neutral and keeps one home for the query.
4. **Neutral defaults vs required texts in Parley.** Required texts make every Parley app spell
   out every string; defaults risk Mushy silently using one. **Recommendation:** neutral
   defaults, plus Mushy's `wording.test.ts` that fails if any option is left to its default.
5. **Should core fill the chat directory after `record`, or only the groups plugin?**
   **Recommendation:** core fills it too (rule 3 listening then works without the groups plugin);
   the only difference is one fewer redundant lookup in a dedupe edge case.
6. **`dmScope: "lastGroup"` in core vs an app hook.** It's one DB call on every DM and changes
   where commands run, which is routing, not wording. **Recommendation:** keep it a core option.
7. **RPC names `mushy_removed`/`mushy_back` and column `card_sent` in `@parley/supabase`.**
   **Recommendation:** use them as they are now; the optional SQL in 3.5 can rename later with
   wrappers.
8. **Where the per-chat lanes live.** The brief puts them in core; that means every transport
   gets ordering for free and the iMessage adapter loses it. **Recommendation:** core (as
   designed); transports must deliver in arrival order and not await.
9. **Publishing Parley.** Not needed for Mushy. **Recommendation:** stay private TS source; add a
   build step only if Parley leaves the monorepo.

### Deviations (recorded while implementing)

- **Phase 0, round-trip log format.** `apps/bot/test/round-trips.test.ts` records more than the
  bare `from`/`rpc` names: each entry is the whole query chain with column names and written keys
  (`from people select(handle, name) in(handle)`, `rpc record_inbound(p_chat_id, …)`), so "queries
  moved verbatim" is checked too. Values are left out, so clocks and ids don't matter. The very
  first event a bot handles also shows the drafts preload and the known-group lookup; the
  "unaddressed text" scenario pins that first event and then that a second one costs nothing.
- **Phase 0, the outbox scenario** runs the real `createOutbox` over a small fake in the test file,
  because `FakeDb` can't answer `claim_outbound`.
- **Phase 0, inventory file.** `scripts/test-names.mjs` writes `docs/parley/test-names.txt`
  (test names only, sorted, no package, so a move between packages is not a change);
  `node scripts/test-names.mjs --check` lists added names and fails on a name that is gone
  without a mention in `docs/parley/renamed-tests.md`.
- **Phase 0, lint.** The `style` block's `SOURCE` already covers `packages/parley/*/{src,test,scripts}`
  so new Parley code is styled from its first line; the boundary rules of 1.4 still come later.
- **Phase 1, constructors the tests call.** `Greeter`, `Memberships`, `Rejoin`, `Zones`,
  `ReleaseMode` and `createOutbox` are built with a `Db` by existing tests (and `mushy.ts`), so
  they keep that signature and build their Supabase store inside. Everything only `createBot`
  builds (`Router`, the chat, `Drafts`, `NameAsker`, the `people` builtin, `Outbox`) takes the
  stores from `supabaseStores(db)`. Phase 2 replaces these classes with plugins that take stores.
- **Phase 1, store slices.** `conversation/supabase/stores.ts` returns
  `{ inbox, people, outbox, drafts, names, groups, access, zones }` rather than a combined
  `core: CoreStore`, because a combined object would be a class of pass-through methods. 3c builds
  the `ParleyStores` shape of 2.3.
- **Phase 1, `ZoneStore`.** 3.1 names an app `ZoneStore` without a shape; it is
  `facts(conversationId) → { timeZone, handles } | null` and `remember(conversationId, zone)`,
  with `SupabaseZones` beside the other stores (it moves to `src/understanding/` later).
- **Phase 1, `Outbox.send` result.** It still returns today's snake_case row
  (`OutboundMessage`), mapped from the store's `Outbound`, because the chat, the engine and the
  tests' `FakeOutbox` all use that shape; the rename to `Outbound` comes with the chat in 2/3a.
- **Phase 1, `OutboundStatus`** is the design's four states; a row read back as `received` or
  `delivered` throws (nothing ever writes either for an outgoing row).
- **Phase 1, sent log.** `toSentRecord`/`fromSentRecord` already live in `conversation/outbox.ts`;
  the file keeps today's JSON names, and `attempt.row` now holds only `id`, `conversation_id`,
  `parts` and `attempts` (the only fields ever read back) instead of the whole `messages` row, so
  files written before still load.
- **Phase 1, shared queries.** `SupabasePeople.names` and `SupabaseOutbox.enqueue` call
  `@mushy/core`'s `names`/`enqueue` rather than copying them; 3c moves those two queries.
- **Phase 2, layout.** `apps/bot/src/conversation/core/` (Bot, router pipeline, registry, chat,
  context, commands, outbox, plugin types, `KnownChats`, timers, store interfaces, transport
  types, `Trigger`), `conversation/plugins/{drafts,names,intro,groups,access,help}/` (each with
  its own store interface and an `index.ts`), `src/understanding/` (the AI layer: reader,
  policy, schema, prompt, check, `Understanding` plugin, `MushyDraftReader`/`MushyNameReader`,
  `RecentChat`, `Zones` + `ZoneStore` + `SupabaseZones`, understand blocks for `name`/`card`/
  `help`, `understood()`), `src/chat.ts` (`createMushyBot`, `MUSHY_TRIGGER`, `MushyChat`,
  `EngineChat`) and `src/wording.ts` (every Mushy string a plugin or core takes).
  `conversation/supabase/stores.ts` no longer returns zones.
- **Phase 2, compatibility shims.** So no test file changed, the old paths stay as small
  re-exports or Db-taking subclasses: `conversation/{bot,compat,outbox,beta,commands,reader,
  zones,greeting,memberships,rejoin}.ts`, `conversation/understand/*.ts`,
  `conversation/builtins/index.ts`. `compat.ts` holds `createBot(options)` (today's options,
  builds `supabaseStores(db)` + `SupabaseZones` and calls `createMushyBot`) and the facade `Bot`
  with today's methods. The old 4-argument `introduce(parts, introduction, firstMessage,
  isGroup)` lives on in `conversation/outbox.ts` for the outbox tests. Phase 4 deletes all of
  these.
- **Phase 2, lint.** `src/understanding/**`, `src/chat.ts` and `src/wording.ts` may import
  conversation internals (they stand in for the `@parley/*` consumers of phase 3); everything
  else in `apps/bot/src` still goes through `conversation/index.ts`.
- **Phase 2, core options.** `createBot` takes `stores: CoreStores` (`{ inbox, people, outbox }`
  slices, as in phase 1) instead of one `store: CoreStore`, and `trigger: Trigger` as an object
  (Mushy's `MUSHY_TRIGGER` wraps `@mushy/core`'s trigger functions; 3a swaps in
  `createTrigger("mushy")`). There is no `reporter` option yet: core and plugins still call
  `@mushy/core/platform/offline` (`reportError`, `outage`); 3a adds `createReporter` and the
  option everywhere.
- **Phase 2, `Transport.capabilities` is optional** for now, because the test fakes that
  implement `Transport` (chat-bot, golden-prompt) don't declare it. The iMessage transport
  declares all-true. Make it required when 4b moves those fakes.
- **Phase 2, pipeline details kept from today** where 2.1.9 differs: T12's usage hint replies
  through `ctx` (the group, for a DM with `dmScope: "lastGroup"`), not `here`; "passing" at T12
  means `address === "passing"` and not a reply to the bot (today's `in_passing`). The names
  plugin's `afterTurn` awaits `quietWhile` (drafts' `isAsking`) before checking `ask` and the
  group, as today's `askNameWhenFree` did, so the `follow_ups` reads don't change.
  `api.record` only records; core's T5 remembers the chat (open question 5).
- **Phase 2, names.** `Groups` exposes `welcome(chatId, conversationId, key)` (not `introduce`,
  which is the `Plugin` hook's name and would make it an introducer). The access plugin takes a
  `label` option (timer and error label, default `"access mode"`; Mushy passes
  `"release mode"`). The engine takes `EngineChat = Pick<MushyChat, "bot" | "understanding" |
  "zones" | "names">` because the compatibility facade's `help()` method can't also be a `help`
  plugin field. `assembleMushy` returns both `bot` (the core bot, used by `main.ts` and the
  golden test) and `chat`.
- **Phase 2, wiring order.** `Understanding` is built first (drafts and names take its readers),
  then gets the drafts plugin with `startDraftsWith(drafts)` for `begin`. The release-mode
  refresh moved from `assembleMushy` into the access plugin's `onStart` (still before the
  transport is watched) and its timer.
- **Phase 2, lanes.** Core `start()` feeds `transport.watch` through `Lanes` (8 chats, in order
  per chat, errors logged as `inbound <messageId>`); the iMessage `Watcher` now just maps rows
  with `toInbound` and calls `onEvent`. New test `apps/bot/test/bot-lanes.test.ts`.
- **Phase 2, eval.** `apps/bot/eval/runs/parley-phase2.md` (3 repeats): 134/136, 0 money-safety
  violations, flaky only `settle-what-if-win` and `name-lakers` (latest before: v10-listening
  135/137). An earlier full run scored 131/136: two cases lost to model-call timeouts and
  `settle-derrick-didnt-win` failed twice, but it then passed 6/6 alone and 3/3 within the
  settling set, so it reads as model noise.
- **Phase 3a, no shims for core.** Every importer was repointed instead: `conversation/core/` and
  the moved `lib/` files are gone, and `conversation/plugins/**`, `conversation/supabase/**`,
  `understanding/**`, the engine, money, review, adapters, tests and the eval import
  `@parley/core` directly. The only compatibility names left are `Delivered` (an alias of
  `SentRecord`) in the `conversation/index.ts` and `conversation/outbox.ts` shims.
  `@mushy/core/messages/queue.ts` stays until 3c. The pay test (`tag`) and the dashboard
  (`partsText`) already import `@parley/core/text` (4.6 had them in 4a).
- **Phase 3a, `OutboundMessage` stays.** `Chat`, `Context` and `OutboxLike` still return
  today's snake_case `OutboundMessage` (`id`, `conversation_id`, `status`,
  `provider_message_id`, `last_error`), exported from `@parley/core`, because the test fakes
  (`FakeOutbox`, the round-trip outbox) return that shape. The rename to `Outbound` moves with
  the fakes in 4a/4b. `createBot` still takes `stores: CoreStores` slices (phase 2's note).
- **Phase 3a, the reporter landed early.** `@mushy/core/platform/offline` (and its process-wide
  `outage`) is gone, so Mushy's one reporter, `apps/bot/src/lib/report.ts` (`reporter`,
  `reportError`, `connectionErrorTypes: ["StripeConnectionError"]`), exists now rather than in
  4a: every `reportError` in the bot uses it, `createMushyBot` passes it to `createBot`, core's
  timers, outbox and `api.reporter` use it, the access and drafts plugins report through
  `api.reporter`, and payouts ask `reporter.isOffline`. Still one outage line each way.
  `networkErrorCode(error, connectionErrorTypes)` takes the type list as a parameter.
- **Phase 3a, exports beyond 2.1.** `@parley/core` also exports `KnownChats` (the groups
  plugin's `Greeter` builds one), `DmScope`, `CoreStores`, `OutboundMessage`, `Introducer`,
  `OutboxOptions`, `Outage`, `Log`, `DEFAULT_TEXTS`, `TriggerOptions`, `TextPart`, `Release`,
  `LaneOptions`, and the `Memory*` row types. `firstMatch`, `parsesExactly`, `usageReplyOf`,
  `createContext` and `Claims` stay internal. Layout differs slightly from 2.1: no
  `bot/address.ts` (addressing stays a `Router` method), `transport/types.ts` holds the
  capabilities type, `outbox/types.ts` holds `SendInput`/`OutboxLike`/`FirstMessage`/
  `Introduced`/`Introducer`, and the outbox has no `maxAttempts`/`baseBackoffMs`/
  `otherDrainWaitMs` options yet (same constants).
- **Phase 3a, trigger.** `@mushy/core/text/trigger.ts` exports `trigger =
  createTrigger("mushy")` beside `TRIGGER` and the three wrappers; `MUSHY_TRIGGER` in
  `apps/bot/src/chat.ts` is that one instance. `thoughtsOf(text, trigger)` callers pass it
  (`wording.ts`) or `api.trigger` (the understanding plugin).
- **Phase 3a, lint.** Core's own rule is on: `src` and `test` may not import `@parley/*`,
  `@mushy/*`, `@supabase/*`, `@photon-ai/*`, `better-sqlite3`, `stripe`, `hono`, `zod` or a
  sibling package by path; `node:*` is forbidden in `src` only (tests need `node:test`);
  `src/text/**` may not import `../*`. The deep-import rule (`@parley/*/*`) waits for phase 5,
  because a flat-config block for `apps/**` would replace the `botImports` patterns.
- **Phase 3a, tests.** `text.test.ts`'s tag and display-name cases moved to
  `packages/parley/core/test/tags.test.ts`; its two trigger cases stay in `@mushy/core` as the
  `createTrigger("mushy")` pin. "knows a Stripe connection error" passes the type list. New:
  `trigger`, `reporter`, `memory-store` and `outbox` tests in `packages/parley/core/test/`,
  including the risk table's old-format sent log (a record exactly as 7d9596b's `FileSentLog`
  wrote it, whole `messages` row and all, is recorded on the first drain and never resent).
  No test was renamed.

#### Phase 3b

- **Layout.** `conversation/plugins/{access,drafts,groups,help,intro,names}/` moved as they were
  into `packages/parley/plugins/src/<name>/`. Each folder keeps its `types.ts` (store interface,
  texts, readers) instead of 2.2's `store.ts`/`slots.ts`/`texts.ts` split, and default texts
  stay beside their plugin. New per folder: `memory.ts` (`MemoryDraftStore`, `MemoryNameStore`,
  `MemoryGroupStore`, `MemoryAccessStore`). Every default text was already neutral; Mushy's
  strings stay in `apps/bot/src/wording.ts`.
- **Public API beyond 2.2.** So the old-path shims keep compiling without deep imports, the
  index also exports `Greeter`, `GreeterDeps`, `INTRODUCED_LATELY_MS`, `Memberships`,
  `MembershipDeps`, `MEMBERSHIP_CHECK_MS`, `Rejoin`, `GroupCheck`, `Recorder`, `Intro`,
  `NameArgs`, `QuietWhile`, `OpenDraft`, `ACCESS_REFRESH_MS`, `sharesAWord`, `MemoryDraftRow`
  and `SyncedMembers`. Phase 4a can drop the group internals from the index once
  `conversation/{greeting,memberships,rejoin}.ts` are gone.
- **Shims.** `apps/bot/src/conversation/plugins/index.ts` and each
  `conversation/plugins/<name>/index.ts` are one line, `export * from "@parley/plugins"`.
  Phase 4a repoints `chat.ts`, `wording.ts`, `compat.ts`, `understanding/**` and
  `conversation/supabase/**` at `@parley/plugins` and deletes them.
- **Memory stores.** `MemoryAccessStore`'s mode is the field `currentMode` (2.2.5's `mode` field
  would clash with `AccessStore.mode()`); `allows` is true for a handle or a chat id in
  `allowed`. `MemoryNameStore` keeps `askedNameAt`, `nameAsks`, `turnsSinceAsk` and `namedAt` on
  core's `MemoryPerson` rows (missing counts read as 0, like the columns' defaults) and `learn`
  only adds handles with no row. `MemoryDraftStore` has no `now` option: `waiting(now)` already
  takes the time. `MemoryGroupStore.groupConversation` adds the group to core's `MemoryStore`
  when it isn't there.
- **Bug fixed: memberships never welcomed a group.** `Groups.setup` handed
  `api.allowsGroup` to `Memberships` as a bare function, but `BotApi.allowsGroup` is a method,
  so every out → in membership change threw (`this` undefined) inside the timer and no group
  was ever welcomed on the parley branch. The app tests build `Memberships` through the old
  Db shim with their own check, so nothing caught it. `Groups` now passes its own arrow field
  that calls `api.allowsGroup`. Worth making `BotApi`'s members arrow fields in core (or
  documenting that `PluginApi` methods must be called on the api).
- **Lint.** `@parley/plugins`' own rule is on (`parleyPlugins` in `eslint.config.mjs`): `src`
  and `test` may not import `@parley/supabase`, `@parley/imessage`, `@parley/testing`, any deep
  `@parley/*/*` path (including `@parley/core/text`), `@mushy/*`, `@supabase/*`,
  `@photon-ai/*`, `better-sqlite3`, `stripe`, `hono`, `zod` or a sibling package by path;
  `node:*` is forbidden in `src` only.
- **Tests.** New plugin-level tests in `packages/parley/plugins/test/`
  (`intro`, `names`, `drafts`, `groups`, `access`, `help`, plus an export check in
  `package.test.ts`), on a small local harness (`test/world.ts`: `worldWith` over core's
  `createBot` + `MemoryStore` with a recording transport, `Inbounds`, `TestClock`) with the
  trigger `parley`, until `@parley/testing` (3e) replaces it. They have new names; the
  `introduce` and builtin cases in `apps/bot/test/chat-outbox.test.ts` and
  `chat-builtins.test.ts` were left untouched (the inventory is a multiset, so same-name
  copies would make 4b's deletion of the originals read as "gone"). When 4b moves those files
  it can delete the Mushy-worded originals and list them in `renamed-tests.md`, or move them
  as they are.

- **Phase 3d, layout.** `packages/parley/imessage/src/`: `transport.ts` (`createIMessage`, the
  exported `IMessageTransport` class, `KitSdk`, `IMessageOptions`, `IMessage`), `inbound.ts`
  (`toInbound`, `recentText`, the tapback map, and the exported `ChatDbMessage` row type),
  `render.ts` (an internal `Renderer` class: tags → text + mention ranges with the 10-minute
  nickname cache), `sent-log.ts`, `vcard.ts`, `helper.ts`. The code moved as it was; only log and
  error strings became named constants.
- **Phase 3d, shims.** `apps/bot/src/adapters/imessage.ts` and `adapters/sent-log.ts` are
  one-line re-exports of `@parley/imessage`. `apps/bot/src/conversation/vcard.ts` keeps today's
  `writeContactCard(card, dir = tmpdir()/mushy)` signature (`chat-builtins.test.ts` and
  `main.ts` call it) and passes `assets/contact-photo.jpg` as the package's `photo` option, so
  the card file is still `<tmp>/mushy/Mushy.vcf`; it also re-exports `vcard` and `Card`
  (`chat.ts`, `compat.ts`, `builtins/index.ts`). `main.ts` is untouched; 4a moves it to
  `@parley/imessage` with `{ photo, dir }`.
- **Phase 3d, card file name.** A card whose name has no usable characters is written as
  `contact.vcf` instead of `Mushy.vcf` (Mushy's card is named "Mushy", so its file is unchanged).
- **Phase 3d, helper.** `apps/bot/scripts/helper.ts` is gone; the bot's `predev`, `prestart`
  and `helper` scripts are `npm run helper -w @parley/imessage --` (the trailing `--` passes
  arguments through). `@parley/imessage/helper` also exports `helperStatus()` (kit root and
  version, dylib path, built/stale, SIP), and `scripts/helper.ts --check` prints it without
  building anything or touching Messages: `npm run helper -w @mushy/bot -- --check` is the dry
  check. The fork error now says `@parley/imessage pins github:ka1ku/imessage-kit#mushy`.
- **Phase 3d, lint.** The `botImports` kit exception for `adapters/imessage.ts` is removed (the
  shim doesn't import the kit, and every `apps/bot` file now gets "Only @parley/imessage talks to
  iMessage"). `parleyImessage` (after `...parleyCore`) forbids `@parley/plugins`,
  `@parley/supabase`, `@parley/testing`, `@mushy/*`, `@supabase/*` and sibling paths in
  `packages/parley/imessage/{src,test,scripts}`. `node:*` and the kit are allowed there.
- **Phase 3d, tests.** `apps/bot/test/imessage.test.ts` moved whole to
  `packages/parley/imessage/test/` (imports only; names kept). The vCard tests and "file log keeps
  entries" stay in `chat-builtins.test.ts`/`chat-outbox.test.ts` for 4b; the package adds its own:
  `sent-log.test.ts` (round trip, and a 7d9596b-format file with the whole `messages` row loads as
  it was) and `vcard.test.ts` (photo bytes, `{ photo, dir }`, the `contact.vcf` fallback).

#### Phase 3c

- **Layout.** `packages/parley/supabase/src/`: `client.ts` (`SupabaseClientLike`, `ParleyDb`,
  `parleyDb`, `must`), `schema.ts`, one file per store (`inbox`, `people`, `outbox`, `drafts`,
  `names`, `groups`, `access`), `stores.ts`, `realtime.ts`, and `testing/` (`fake-client.ts`,
  entry `@parley/supabase/testing`). Every query moved verbatim (the round-trip log is
  unchanged); only the client type changed, from Mushy's `Db` to `ParleyDb`.
- **`supabaseStores` returns slices.** `ParleyStores` is `CoreStores & { drafts, names, groups,
  access }` (`{ inbox, people, outbox, drafts, names, groups, access }`), not 2.3's
  `{ core: CoreStore, … }`, because `createBot` takes `CoreStores` slices (phase 2/3a notes) and a
  combined `core` object would be a class of pass-through methods.
- **Schema.** `ParleySchema` is hand-kept in `schema.ts`: the eight tables (Row, a narrow Insert,
  `Update = Partial<Row>`, and the foreign keys the embedded selects need), the nine RPCs and the
  two message enums, with `__InternalSupabase.PostgrestVersion` as Mushy's generated file has it.
  `messages` keeps every column (Parley reads or writes all of them). The drift guard
  `apps/bot/test/parley-schema.test.ts` landed now rather than in 4c: rows and RPC returns must
  be assignable from Mushy's generated types, inserts, updates and RPC args to them, so a
  migration that breaks Parley fails `npm run typecheck` (checked by breaking a column and an
  arg by hand). `parleyDb(client)` is one cast; `SupabaseClientLike` is
  `SupabaseClient<any, any, any>` behind an `eslint-disable-next-line` for `no-explicit-any`.
- **Shared queries.** `enqueue`, `conversationWith` and `peopleNames` live in `@parley/supabase`;
  `@mushy/core/messages/queue.ts` is one line (`export { enqueue } from "@parley/supabase"`) and
  `@mushy/core/people/directory.ts`'s `names(db, handles)` calls `peopleNames`. The pay worker
  still imports them through `@mushy/core` and still calls `conversation_for` itself in
  `destination.ts`; 4a repoints pay at `@parley/supabase` (`enqueue`, `conversationWith`).
  `wrangler deploy --dry-run` bundles, with no plugin code in it.
- **Realtime.** `RealtimeWakeups(source, wakeups, { channel, retryMs, log, lines, reporter })` and
  `outboxWakeup(drain)` as in 2.3; neutral default lines and channel `parley-wakeups`, the
  default reporter is a fresh `createReporter()`. Each wakeup's errors are reported under its
  `label`, a failed close under `realtime close`. `apps/bot/src/adapters/realtime.ts` stays as
  Mushy's file (not yet `wakeups.ts`): `gameWakeup(drains)` and a `RealtimeWakeups` subclass with
  today's constructor `(source, { games, gamesIn, outbox }, { retryMs, log })` that passes
  `[gameWakeup, outboxWakeup]`, channel `mushy-wakeups`, Mushy's three log lines and the
  reporter from `lib/report.ts`, so `main.ts` is untouched. 4a can rename it to
  `adapters/wakeups.ts` and build the generic class in `main.ts`.
- **Shims.** `apps/bot/src/conversation/supabase/{groups,inbox,outbox,stores}.ts` are one-line
  re-exports (`stores.ts` exports `ParleyStores as ConversationStores`), because
  `conversation/{index,compat,outbox,greeting,memberships,rejoin}.ts` import them; `access`,
  `drafts`, `names` and `people` had no importers and are gone. 4a deletes the rest.
- **`FakeSupabase`** (`@parley/supabase/testing`) is `FakeDb` + `FakeQuery` from
  `apps/bot/test/fake-chat.ts`, ported to Parley's tables, with `calls` (`from <table>`,
  `rpc <fn>`), `rpcs`, `recorded`, `writes`/`written(table)`, the chat-outbox test's
  `offlineWrites`/`brokenTable` switches, `asClient()`, and enough of the outbox to run core's
  `Outbox` end to end (enqueue on `idempotency_key`, `claim_outbound` with the 2-minute hold,
  `messages` updates, `conversation_for`, `provider_chats` upserts). It keeps `FakeDb`'s
  simplifications: every group is conversation `c1` (`GROUP_CONVERSATION`), a DM is
  `dm:<handle>`, a message looked up by an unknown id answers `c1`, reactions resolve against
  `world.outbound` (plus sent `world.queued` rows). Differences 4c must know before pointing
  `fake-chat.ts` at it: `in(...)` filters for real (`FakeDb` ignored it, so `names` returned
  every named person); a second `message_actions` upsert with `ignoreDuplicates` keeps the
  first action (`FakeDb` overwrote it; the database and `MemoryStore` keep the first);
  `conversations` rows are generic (`id`, `is_group`, `card_sent`, `provider_chats`,
  `participants` from `world.members`, plus any columns in `world.conversations[id]`), so Mushy's
  `time_zone` lives in `world.conversations[id].time_zone` and reads `undefined` until set (an
  update with `.is(column, null)` only writes when the column is unset or null);
  `conversation_for`, `claim_outbound`, `sync_group_members` and `beta_allows` answer
  (`FakeDb` returned `null`); `calls` says `from people` where `FakeChat.queried` said `people`.
  `fake-chat.ts` itself is untouched, so `round-trips.test.ts` runs exactly as before.
- **Lint.** `parleySupabase` (after `parleyImessage`) forbids `@parley/imessage`,
  `@parley/testing`, any deep `@parley/*/*`, `@mushy/*`, `@photon-ai/*`, `better-sqlite3`,
  `stripe`, `hono`, `zod` and sibling paths in `packages/parley/supabase/{src,test}`, `node:*` in
  `src` only, and `@typescript-eslint/no-restricted-imports` allows `@parley/plugins` only as
  `import type` (checked with a probe file).
- **Tests.** `apps/bot/test/realtime.test.ts` moved to `packages/parley/supabase/test/` with its
  six generic tests (names kept; a test-local `game_events` wakeup stands in for Mushy's games
  drain, and the failing-drain test also checks the reported label). "a new game event drains
  only its own conversation" stays in the app file, plus a new "mushy listens for game events
  before queued texts and logs its own lines". New in the package: `outbox.test.ts` (core's
  `Outbox` over `SupabaseOutbox` + `FakeSupabase`: guid and status recorded, chat id saved,
  introduced once, backoff + `last_error`, permanent failure, dedupe, claim hold, dropped write
  not resent, `received` refused), `stores.test.ts` (each store's queries) and export checks.
  They have new names; the DB-shape originals in `chat-outbox.test.ts` stay for 4b (same
  reasoning as 3b). No test was renamed.

#### Phase 3e

- **Layout.** `packages/parley/testing/src/`: `world.ts` (`memoryWorld`), `record-calls.ts`,
  `outbox.ts` (`RecordingOutbox`), `inbounds.ts`, `transport.ts` (`FakeTransport`), `clock.ts`
  (`TestClock`), `read-out.ts` (`readOut`, `readParts`, `firstOf`), `contract.ts`.
- **`MemoryWorld.stores` is slices.** Like `supabaseStores` (3c), `stores` is
  `{ inbox, people, outbox, drafts, names, groups, access }` (type `WorldStores`), so it can be
  handed to `createBot` (`CoreStores`) and to the plugins as it is. The three core slices are the
  same recorded `MemoryStore`, so `calls` reads `core.record`, `core.names`, …, then
  `drafts.open`, `names.person`, `groups.syncMembers`, `access.mode`. A `groups` setup entry for a
  chat that is already known (the default `any;+;group1` → `c1`) is skipped.
- **API beyond 2.5.** `Inbounds` also has `dm(from, value)` (chat `dmChatOf(from)`, i.e.
  `any;-;<handle>`) and `group(from, value, chatId?)`; defaults given to the constructor apply
  before each call's `over`. Exported helpers: `DEFAULT_GROUP_CHAT`, `dmChatOf`, `readParts`,
  `FakeTransportOptions`, `TransportSend`. `FakeTransport` also has `said()` (every send read
  out); a DM send without a chat id answers chat `dmChatOf(handles)`; `tick()` waits one
  macrotask so core's lanes can run an emitted event; `calls` logs `watch`, `send <chat>`,
  `recent <chat>`, `memberships`, `close`. `TestClock(start?)` defaults to
  `2026-11-30T10:00:00Z`. `RecordingOutbox.send` resolves `to` with
  `MemoryStore.conversationWith` (a DM is `dm:<handle>`, where `FakeOutbox` always said `c1`),
  returns the store's own `out-N` id with `guid-N` (N = sends so far), and marks the stored
  message with its idempotency key. It still returns the snake_case `OutboundMessage`
  (3a note); `firstOf` throws `no <what>` like `fake-chat.ts`.
- **Store contract.** `CORE_STORE_CONTRACT` (exported, no `node:` imports, its own deep-equal)
  is 15 cases over `CoreStores` + a `TestClock` + an `addPerson` seed; each case is a named
  function. `packages/parley/testing/test/contract.test.ts` runs all of them on `MemoryStore`
  ("memory store contract: …"); `packages/parley/supabase/test/contract.test.ts` runs every
  case not marked `distinctGroups` on the Supabase stores over `FakeSupabase` ("supabase store
  contract: …"), since the fake keeps every group as `c1`. For that, `FakeSupabase` now also
  dedupes `record_inbound` on the message id (returns no row, like the RPC; `FakeDb` didn't) and
  attaches `message_actions` to rows the outbox queued. 4c: two more differences from `FakeDb`.
- **Lint and dependencies.** `parleyTesting` forbids `@parley/supabase`, `@parley/imessage`,
  deep `@parley/*/*`, `@mushy/*`, `@supabase/*`, `@photon-ai/*`, `better-sqlite3`, `stripe`,
  `hono`, `zod` and sibling paths, `node:*` in `src` only. 1.4 forbids `@parley/testing` in the
  plugins and supabase packages; their **tests** may import it now (the plugin harness and the
  supabase contract run on it), their `src` still may not. Both packages list `@parley/testing`
  as a devDependency (`package-lock.json` gained only those two entries).
- **Plugins harness.** `packages/parley/plugins/test/world.ts` keeps `worldWith` (the bot
  wiring, a recording reporter, `KAI`/`JO`/`SAM`/`GROUP`/`TRIGGER`) but is built on the kit:
  `FakeTransport` replaces `RecordingTransport`, the kit's `TestClock` replaces its own (its
  `read` is what the old `now` function was), `Inbounds` is the kit's with
  `chatId: GROUP` as default (DMs are now `any;-;<handle>`, messages `in-guid-N`), tags are
  `{ name, address }`, and `said()` is `FakeTransport.said()` (pauses are skipped, as
  `readOut` does; no plugin test sent one). Test names unchanged.
- **Tests.** New: `testing/test/kit.test.ts` (8 tests, including a bot started over a memory
  world and driven through `FakeTransport.emit`) and the two contract suites. No test was
  renamed.

#### Phase 4

- **One agent, 4a–4c together.** Deleting the shims breaks every app test at once, so the
  rewiring and the test ports landed in one commit (`Parley phase 4: …`), followed by a small
  core commit (`Parley core: …`, below), each green on its own.
- **What's left in `apps/bot/src`.** `src/conversation/` is gone entirely. Mushy keeps
  `main.ts`, `mushy.ts`, `chat.ts` (`createMushyBot`, plugin order), `wording.ts`, `config.ts`,
  `understanding/` (the AI layer as a plugin, readers, zones), `adapters/fireworks.ts`,
  `adapters/wakeups.ts`, `engine/`, `games/`, `money/`, `review/` and `lib/` (`report.ts`,
  `fail-open.ts`). Every Parley import is a package index (`@parley/core`, `@parley/plugins`,
  `@parley/supabase`, `@parley/imessage`); tests also use `@parley/testing` and
  `@parley/supabase/testing`.
- **Deleted.** `conversation/compat.ts` and every old path: `conversation/{index,bot,beta,
  commands,outbox,reader,zones,greeting,memberships,rejoin,vcard}.ts`, `conversation/builtins/`,
  `conversation/understand/`, `conversation/plugins/**`, `conversation/supabase/**`,
  `adapters/imessage.ts`, `adapters/sent-log.ts`, and `@mushy/core/messages/queue.ts`. The
  plugin index no longer exports `Greeter`, `GreeterDeps`, `INTRODUCED_LATELY_MS`,
  `Memberships`, `MembershipDeps`, `MEMBERSHIP_CHECK_MS`, `Rejoin`, `GroupCheck`, `Recorder`,
  `ACCESS_REFRESH_MS`, `sharesAWord`, `MemoryDraftRow`, `SyncedMembers`, `NameArgs` or
  `QuietWhile` (`OpenDraft` stays: `SupabaseDrafts` uses it).
- **`mushy.ts`.** `MushyInput` takes `stores: ParleyStores` (4.1); `Mushy` no longer returns
  `bot` (use `mushy.chat.bot`).
- **Wake-ups.** `adapters/realtime.ts` → `adapters/wakeups.ts` with `gameWakeup`,
  `WAKEUP_LINES`, `WAKEUP_CHANNEL` and `mushyWakeups(source, drains, { retryMs, log })`, which
  builds `RealtimeWakeups` with `[gameWakeup, outboxWakeup]`, Mushy's channel, lines and
  reporter. `main.ts` calls `mushyWakeups` instead of spelling that out (4.1), so
  `test/wakeups.test.ts` (was `realtime.test.ts`) can pin the order and the log lines.
- **Pay.** `app.ts` and `destination.ts` import `enqueue` from `@parley/supabase`;
  `destination.ts` finds the DM with `conversationWith(db, [handle])` (same `conversation_for`
  RPC). The dry-run bundle has no plugin code.
- **Core API.** `PluginApi`'s members are `readonly` function properties and `BotApi` implements
  them as arrow fields, so a member handed around unbound works (3b's bug); new test
  `packages/parley/core/test/plugin-api.test.ts`. `Transport.capabilities` is required (phase 2
  note); the app test transports declare `CAPABILITIES` from `test/fake-chat.ts`.
- **App test harness.** `test/fake-chat.ts` keeps its name (3.6 said `fakes.ts`) and runs on
  `FakeSupabase` (stores from `supabaseStores`, zones from `SupabaseZones`) plus the kit's
  `Inbounds`, `readOut` and `firstOf`; `chat.mushy(options)` is `createMushyBot` with the old
  `createBot` defaults (no card, no name asks, no reader, history or roster, not gated). The
  outbox fake stays Mushy's (`FakeOutbox`: dedupes on the key, conversation `c1`, writes
  `world.outbound`) because the kit's `RecordingOutbox` writes into a `MemoryStore`, while
  reactions over `FakeSupabase` resolve against `world.outbound`. Of 3c's listed differences
  only the zone one needed test edits: `time_zone` lives in `world.conversations[id]`
  (`zones.test.ts` reads it there; `world.zones` is gone). `memoryWorld` isn't used by the app
  tests or the eval (3.6 planned `bet-table` and the eval on it); keeping the Supabase query
  code under every app test seemed worth more.
- **Round trips.** All nine expected sequences are unchanged, and the test is now entirely on
  `FakeSupabase`: the bet table through `fake-chat.ts`, and the new-DM outbox scenario (its
  `NewDmDb` fake is gone) through core's `Outbox` + `SupabaseOutbox` + the intro plugin's
  `introduce`.
- **Framework tests (4b), narrower than 3.6.** `chat-bot.test.ts` stays in the app as the test
  of Mushy's assembled chat (Mushy's texts, command order, `createMushyBot`); the phase 3 package
  tests already cover the generic pipeline (plugins' groups/names/intro/drafts, the kit's bot
  test), and core's tests can't use the testing kit (core imports nothing; a devDependency would
  edit the lockfile). Its membership cases now drive the real groups plugin
  (`mushy.groups.check()`, member sync through `bot.handle`) instead of hand-built
  `Greeter`/`Memberships`/`Rejoin`. `chat-builtins.test.ts` keeps its four Mushy-worded cases;
  the two vCard cases moved to `packages/parley/imessage/test/vcard.test.ts` (names kept; the
  photo is generated bytes instead of `assets/contact-photo.jpg`). `chat-outbox.test.ts` is
  gone: its 14 drain cases moved whole to `packages/parley/supabase/test/outbox-drain.test.ts`
  (names and Supabase-shaped fakes kept, `createOutbox` rebuilt there from core's `Outbox`,
  `SupabaseOutbox` and the intro plugin's `introduce`), and five duplicates of package tests
  were deleted and listed in `docs/parley/renamed-tests.md`. The old "only the first time"
  assertion (`introduce(…, firstMessage = false)`) went with them: `introduce` no longer takes
  `firstMessage`, the outbox decides (covered by "a group that already had the card never gets
  it again" and "intro: only a conversation's first message is introduced").
- **Lint.** `@parley/supabase`'s **tests** may import `@parley/plugins` values (the drain cases
  use `introduce`); its `src` is still type-only. Nothing else changed: the `botImports`
  `**/conversation/**` rule and `CONVERSATION_INTERNALS` now match nothing and are left for
  phase 5.
- **No `wording.test.ts`.** `wording.ts` types every text object as the full Parley type
  (`CoreTexts`, `DraftTexts`, `DraftPatterns`, `NameTexts`, `IntroTexts`, `HelpTexts`), so a
  missing Mushy text fails `npm run typecheck`, and the app tests pin the exact texts.
- **Counts.** Before: core 33, plugins 39, supabase 39, imessage 30, testing 24, `@mushy/core`
  34, bot 268, pay 46 (513). After: 34, 39, 53, 32, 24, 34, 247, 46 (509): bot −21 (19 outbox,
  2 vCard moved or deleted), supabase +14, imessage +2, core +1, five duplicates gone.
  `node scripts/test-names.mjs --check` passes; the inventory is regenerated.
- **Eval.** `apps/bot/eval/runs/parley-phase4.md` (3 repeats): 135/136, 0 money-safety
  violations across 408 runs, flaky only `ask-jos-money-too` (2 of 3); phase 2 was 134/136.
- **Checks.** Golden prompt and schema byte-identical; `npm run build` (website and dashboard
  with placeholder `VITE_*` vars on the command line); `npx wrangler deploy --dry-run` in
  `apps/pay`; `npm run helper -w @mushy/bot -- --check` reports the fork kit `3.0.1-mushy.6`,
  helper built and current.
- **Notes for phase 5.** Turn on 1.4's rules for `apps/**` (the deep-import rule can now replace
  `botImports`' `**/conversation/**` pattern; outside `src/understanding/**`, import the AI layer
  only through `src/understanding/index.ts`); drop `CONVERSATION_INTERNALS`. Rewrite `CLAUDE.md`
  (it still describes `conversation/`, `adapters/imessage.ts`, `adapters/realtime.ts` and
  `@mushy/core/messages/queue`). Decide whether the generic cases still in `chat-bot.test.ts`
  (gates, usage, reply keys, words, start/stop) should also get Parley-named copies in a
  package. Then the final checks and the owner's live run.

#### Phase 5

- **Boundaries as named rules, not one `no-restricted-imports`.** 1.4 sketched merging the
  deep-import patterns into each block, because flat config replaces a rule's options wherever
  two blocks match a file. That was already biting: `pureDomain` replaced `workerSafe` on
  `@mushy/core`'s `text/`, `time/` and `money/` (no `node:*` check there), and
  `gamesOnlyUseTheEngine` replaced the kit rule on `games/`. Instead every boundary is its own
  rule, `boundaries/<name>`: a copy of ESLint's `no-restricted-imports` (or typescript-eslint's,
  for `allowTypeImports`) with its options built in, so any number stack on a file and a lint
  error names the boundary. `eslint.config.mjs` lists them as data (`name`, `files`,
  `ignores`, `options`).
- **Rules (24).** Shared: `parley-entry-points` (no `@parley/*/*` except `core/text`,
  `imessage/helper`, `supabase/testing`), `testing-kits-only-in-tests` (`@parley/testing`,
  `@parley/*/testing` in no `src`/`scripts` outside the kits themselves),
  `kit-only-in-parley-imessage` (`@photon-ai/*`, `better-sqlite3`), `runs-anywhere` (no
  `node:*`, `@hono/node-server` or `@parley/imessage` in `@mushy/core`, pay and
  `@parley/{core,plugins,supabase,testing}` sources; 1.4 left `testing` out of `workerSafe`, but
  its `src` already had no `node:` imports), `apps-share-through-core` (no app imports another,
  by name or path, including from `@mushy/core`). `@mushy/core`:
  `mushy-core-uses-parley-text-and-supabase`, `pure-domain` (now also `@parley/supabase`).
  Web: `pay-worker-stays-lean` (no plugins, imessage or testing),
  `browser-apps-use-parley-text` (dashboard and website: only `@parley/core/text`). Parley:
  `parley-stays-generic` (no `@mushy/*`, no `apps/`/`packages/` paths, siblings by name only),
  `parley-no-app-libraries` (stripe, hono, zod; 1.4 didn't forbid them in `imessage`, which
  never used them), `parley-no-database-outside-supabase`, and one per package
  (`parley-core-imports-nothing`, `parley-core-text-is-pure`, `parley-plugins-use-only-core`,
  `parley-supabase-without-imessage`, `parley-supabase-plugin-types-only`,
  `parley-imessage-uses-only-core`, `parley-testing-uses-core-and-plugins`). Bot:
  `games-only-use-the-engine`, `bot-folders-through-their-index` (`understanding/`, `engine/`,
  `money/`, `review/`, `games/<game>/` only through their index from elsewhere in `src`),
  `understanding-stays-below-the-engine` (the AI layer imports only itself, `../wording`,
  `../lib/*`), `money-only-behind-the-engine` (`../money` only from `engine/`, `money/`,
  `mushy.ts`), `stripe-only-in-money` (`stripe`, `@mushy/core/payments/*`,
  `@mushy/core/checkout/*` only in `money/` and `mushy.ts`). Each matches what was true at
  `c9ccbd2`; tests and the eval may still import deep (`../src/money/winnings`).
- **Gone:** `CONVERSATION_INTERNALS`, `botImports` and its `**/conversation/**` pattern,
  `workerSafe`, the per-package helper functions and `apps/bot/scripts/**` in `SOURCE`
  (the folder no longer exists).
- **Proof.** A throwaway file per area (15 files: bot `src`, `games/bet`, `understanding`,
  `review`, `engine`, pay, dashboard, `@mushy/core` and its `text/`, and each Parley package's
  `src`, plus core's `text/`) imported one forbidden thing per rule; `eslint` reported all 24
  rules by name (44 errors), including `parley-supabase-plugin-types-only` on a value import of
  `@parley/plugins`. The files were deleted and `npm run lint` is clean.
- **Docs.** `CLAUDE.md` describes Parley (packages, hooks, how Mushy builds on it, the testing
  kit), Mushy's app layout, the boundaries, testing guards and the helper's new home;
  `packages/parley/README.md` has the quick start and plugin authoring (both examples
  type-checked in place, then removed).
- **Generic bot tests.** `packages/parley/testing/test/bot.test.ts` adds ten Parley-named
  copies of the generic cases still in `apps/bot/test/chat-bot.test.ts` (exact syntax, gates,
  usage, group-only in a DM, reply keys/redelivery, not-understood, middleware, the trigger
  guard, link parts, timers at start/stop) on `memoryWorld` + `RecordingOutbox`/
  `FakeTransport` with the trigger `parley` and core's default texts. They live in the testing
  package because core's tests can't use the kit (3a/4 notes). The app originals stay (they pin
  Mushy's texts). Inventory 509 → 519, regenerated.
- **Checks.** `npm run lint`, `npm run typecheck`, `npm test` (core 34, plugins 39, supabase 53,
  imessage 32, testing 34, `@mushy/core` 34, bot 247, pay 46: 519),
  `node scripts/test-names.mjs --check`, `npm run build` (placeholder `VITE_*` on the command
  line), `npx wrangler deploy --dry-run` in `apps/pay` (no plugin or kit code in the bundle) and
  `npm run helper -w @mushy/bot -- --check` (kit `3.0.1-mushy.6`; this worktree's
  `node_modules` has no built dylib, which `npm run dev:bot` builds). No prompt or policy
  change, so no eval. Left for the owner: the live run from 5 (texts, a bet, a 👍, a first DM,
  the sent-log restart).
