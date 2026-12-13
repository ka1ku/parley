import type { Context } from "../../core/index.js";
import type { NameStore } from "./types.js";

type Learned = { handle: string; name: string };

export class NameLearner {
  constructor(
    private readonly store: NameStore,
    private readonly learnedName: (tagText: string) => string | null,
  ) {}

  use = async (ctx: Context): Promise<void> => {
    const learned = this.taggedNames(ctx);
    if (!learned.length) {
      return;
    }
    await this.store.learn(learned);
  };

  private taggedNames(ctx: Context): Learned[] {
    const learned: Learned[] = [];
    for (const mention of ctx.mentions) {
      const name = this.learnedName(mention.text);
      if (name && mention.address !== ctx.sender) {
        learned.push({ handle: mention.address, name });
      }
    }
    return learned;
  }
}
