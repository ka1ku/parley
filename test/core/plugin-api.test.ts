import assert from "node:assert/strict";
import { test } from "node:test";
import {
  type Context,
  createBot,
  type Gate,
  type Inbound,
  MemoryStore,
  type OutboxLike,
  type Plugin,
  type PluginApi,
  type SendInput,
  TriggerUtils,
} from "../../src/core/index.js";

const KAI = "+15550001111";
const GROUP_CHAT = "any;+;group1";

class SilentOutbox implements OutboxLike {
  readonly sent: SendInput[] = [];

  send = async (input: SendInput) => {
    this.sent.push(input);
    return {
      id: `out-${this.sent.length}`,
      conversation_id: "c1",
      status: "sent" as const,
      provider_message_id: null,
      last_error: null,
    };
  };

  drain = async () => {};
}

class OnlyKai implements Gate {
  allows = async (event: Inbound) => event.sender === KAI;

  allowsGroup = async (_chatId: string, members: string[]) => members.includes(KAI);
}

class LoosePlugin implements Plugin {
  readonly name = "loose";
  api: PluginApi | null = null;

  setup(api: PluginApi) {
    this.api = api;
  }

  handedAround(): PluginApi {
    if (this.api === null) {
      throw new Error("the plugin was never set up");
    }
    return { ...this.api };
  }
}

function replyPong(ctx: Context) {
  return ctx.reply("pong");
}

function botWith(plugin: LoosePlugin) {
  const store = new MemoryStore();
  return createBot({
    stores: { inbox: store, people: store, outbox: store },
    trigger: TriggerUtils.createTrigger("parley"),
    outbox: new SilentOutbox(),
    plugins: [plugin],
  });
}

test("plugin api members work when handed around on their own", async () => {
  const plugin = new LoosePlugin();
  const bot = botWith(plugin);
  const { command, commands, named, notes, gate, allowsGroup, record } = plugin.handedAround();
  command({ name: "ping", words: ["ping"], run: replyPong });
  gate(new OnlyKai());
  assert.deepEqual(commands().map((registered) => registered.name), ["ping"]);
  assert.equal(named("ping")?.name, "ping");
  assert.deepEqual(notes(), []);
  assert.equal(await allowsGroup(GROUP_CHAT, [KAI]), true);
  assert.equal(await allowsGroup(GROUP_CHAT, ["+15550002222"]), false);
  const event: Inbound = {
    chatId: GROUP_CHAT,
    isGroup: true,
    messageId: "in-guid-1",
    sender: KAI,
    parts: [{ type: "text", value: "lol" }],
  };
  assert.notEqual(await record(event), null);
  assert.equal(bot.commands().length, 1);
});
