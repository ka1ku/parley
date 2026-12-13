# Parley

Parley is a small SDK for chat bots that live in group chats and DMs: a transport delivers
messages, one fixed pipeline routes them to commands and plugins, and everything the bot says
goes through a durable outbox (one send at a time per conversation, retries, never sent twice).
Design notes and history: `docs/DESIGN.md`.

## Install

```sh
npm install github:ka1ku/parley
```

npm builds `dist/` (JS + `.d.ts`) through the `prepare` script on install. If your npm blocks
dependency install scripts, allow it: `npm install-scripts approve parley`.

One package, six entry points:

| Import | What it owns | Runs on |
|---|---|---|
| `parley` | Utils classes (`TagUtils`, `PartUtils`, `TriggerUtils`, ...), `Part`/`Inbound`/`Transport`, commands, `Chat`/`Context`, `createBot` (router pipeline, plugin hooks, gates, timers, per-chat lanes), the `Outbox`, store interfaces + `MemoryStore`, the error reporter. Imports nothing. | anywhere |
| `parley/utils` | Just the utils classes, for light consumers such as a browser bundle. | anywhere |
| `parley/plugins` | `drafts`, `names`, `intro`, `groups`, `access`, `help`, each with its store interface and a memory store. Built only on core's hooks; every text is an option. | anywhere |
| `parley/imessage` | This Mac's Messages as a `Transport` (+ chat history and group rosters), the sent log file, contact cards, the private API helper. | Node on macOS |
| `parley/imessage/helper` | `ensureHelper`, `helperStatus` for the private API helper. Also a bin: `parley-imessage-helper [--check]`. | Node on macOS |
| `parley/testing` | `memoryWorld`, `FakeTransport`, `RecordingOutbox`, `Inbounds`, `TestClock`, `ReadOutUtils`, `ItemUtils`, `ChatUtils`, the store contract. Test files only. | anywhere |

## Quick start

```ts
import { createBot, MemoryStore, TriggerUtils, type Context } from "parley";
import { help, intro } from "parley/plugins";
import { createIMessage, FileSentLog } from "parley/imessage";

const memory = new MemoryStore();
const stores = { inbox: memory, people: memory, outbox: memory };
const bot = createBot({
  stores,
  trigger: TriggerUtils.createTrigger("parley"),
  transport: createIMessage(),
  sentLog: new FileSentLog("/path/to/sent-not-recorded.json"),
  plugins: [
    intro({ introduction: { kind: "line", text: "hi, i'm parley" }, card: false }),
    help({}),
  ],
});

bot.command({ name: "ping", words: ["ping"], help: "parley ping", run: replyPong });
await bot.start();

async function replyPong(ctx: Context): Promise<void> {
  await ctx.reply("pong");
}
```

"parley ping" in any chat now answers "pong", and "parley help" lists the commands. For tests,
swap the stores for `memoryWorld().stores` and the transport for `new FakeTransport()` from
`parley/testing`, then drive it with `transport.emit(new Inbounds().text(handle, "parley ping"))`
or call `bot.handle(event)` directly.

## Storage

Parley owns no database. It defines the store interfaces (`CoreStores` in `parley`: the
inbox, people and the outbox; each plugin exports its own, such as `DraftStore`) and ships
`MemoryStore` plus a memory store per plugin. A real app implements those interfaces on its
own tables and can run the same `CORE_STORE_CONTRACT` from `parley/testing` that
`MemoryStore` passes.

## Writing a plugin

A plugin is an object with a `name` and any of the hooks in `Plugin` (`parley`):

```ts
import type { Context, Plugin, PluginApi } from "parley";

export class Shout implements Plugin {
  readonly name = "shout";

  setup(api: PluginApi) {
    api.command({ name: "shout", words: ["shout"], run: this.shout });
  }

  shout = async (ctx: Context) => {
    await ctx.reply("HELLO");
  };
}
```

- `setup(api)` registers commands, reaction actions, middleware, timers (`api.every`), gates and
  start-up work (`api.onStart`). `api.chat` sends anywhere; `api.reporter` logs errors.
- Routing hooks, in pipeline order: `firstLook`/`beforeRoute`/`afterRoute` (see every event),
  `mayExpect`/`expect` (claim a text as the answer to a question you asked), `mayOverhear`/
  `overhear` (act on a text not addressed to the bot), `unmatched` (a text for the bot that no
  command parsed), `afterTurn`. The cheap `may…`/`firstLook` checks run from memory so a text
  nobody wants costs no store calls.
- `introduce` rewrites a conversation's first outgoing message (one plugin at most).
- Keep the plugin free of any app: take its store as an interface (with a memory version for
  tests) and every user-visible text as an option with a neutral default.

## Development

```sh
npm install
npm test          # node --test via tsx, every test under test/
npm run typecheck
npm run build     # dist/
npm run helper    # build and load the iMessage private API helper (--check for status)
```

Source is `src/{core,plugins,imessage,testing}`, tests mirror it under `test/`.

## License

MIT, see `LICENSE`.
