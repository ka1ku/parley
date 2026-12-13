import assert from "node:assert/strict";
import { test } from "node:test";
import type { Context } from "../../src/core/index.js";
import { access, MemoryAccessStore, type AccessOptions } from "../../src/plugins/index.js";
import { GROUP, Inbounds, JO, KAI, SAM, worldWith } from "./world.js";

class CountingAccessStore extends MemoryAccessStore {
  checks = 0;
  broken = false;

  async mode(): Promise<string> {
    if (this.broken) {
      throw new Error("mode table unreachable");
    }
    return super.mode();
  }

  async allows(chatId: string, sender: string): Promise<boolean> {
    this.checks += 1;
    return super.allows(chatId, sender);
  }
}

async function replyPong(ctx: Context) {
  return ctx.reply("pong");
}

function accessWorld(more: Partial<AccessOptions> = {}) {
  const store = new CountingAccessStore();
  const plugin = access<object>({ store, ...more });
  const world = worldWith<object>([plugin]);
  world.bot.command({ name: "ping", words: ["ping"], run: replyPong });
  return { ...world, plugin, accessStore: store, inbound: new Inbounds() };
}

test("access: outside the restricted mode everyone is in without asking the store", async () => {
  const { bot, plugin, said, accessStore, inbound } = accessWorld();
  await plugin.refresh();
  await bot.handle(inbound.dm(KAI, "parley ping"));
  assert.equal(await plugin.allowsGroup(GROUP, [KAI, JO]), true);
  assert.deepEqual(said(), ["pong"]);
  assert.equal(accessStore.checks, 0);
});

test("access: in the restricted mode only allowed senders are heard", async () => {
  const { bot, plugin, said, accessStore, inbound } = accessWorld();
  accessStore.currentMode = "beta";
  accessStore.allowed.add(KAI);
  await plugin.refresh();
  await bot.handle(inbound.dm(JO, "parley ping"));
  await bot.handle(inbound.dm(KAI, "parley ping"));
  assert.deepEqual(said(), ["pong"]);
});

test("access: a group is allowed when any member is", async () => {
  const { plugin, accessStore } = accessWorld({ restrictedMode: "closed" });
  accessStore.currentMode = "closed";
  accessStore.allowed.add(SAM);
  await plugin.refresh();
  assert.equal(await plugin.allowsGroup(GROUP, [KAI, JO]), false);
  assert.equal(await plugin.allowsGroup(GROUP, [KAI, SAM]), true);
});

test("access: a failed refresh is reported under its label and keeps the last mode", async () => {
  const { bot, plugin, said, errors, accessStore, inbound } = accessWorld({ label: "gate" });
  accessStore.currentMode = "beta";
  await plugin.refresh();
  accessStore.broken = true;
  await plugin.refresh();
  await bot.handle(inbound.dm(KAI, "parley ping"));
  assert.deepEqual(errors, ["gate"]);
  assert.deepEqual(said(), []);
});
