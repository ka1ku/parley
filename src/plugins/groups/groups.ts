import type { Inbound, Part, Plugin, PluginApi, Roster } from "../../core/index.js";
import { Greeter, INTRODUCED_LATELY_MS } from "./greeter.js";
import { MEMBERSHIP_CHECK_MS, Memberships } from "./memberships.js";
import { Rejoin } from "./rejoin.js";
import type { GroupStore } from "./types.js";

export type GroupsOptions = {
  store: GroupStore;
  roster: Roster | null;
  introduction: Part[];
  checkMs?: number;
  introducedLatelyMs?: number;
};

export function groups<X extends object>(options: GroupsOptions): Groups<X> {
  return new Groups<X>(options);
}

export class Groups<X extends object> implements Plugin<X> {
  readonly name = "groups";
  private greeter: Greeter | null = null;
  private memberships: Memberships | null = null;
  private api: PluginApi<X> | null = null;

  constructor(private readonly options: GroupsOptions) {}

  setup(api: PluginApi<X>) {
    this.api = api;
    const greeter = new Greeter({
      groups: this.options.store,
      recorder: api,
      chats: api.chats,
      chat: api.chat,
      now: api.now,
      introduction: this.options.introduction,
      introducedLatelyMs: numberOr(this.options.introducedLatelyMs, INTRODUCED_LATELY_MS),
    });
    this.greeter = greeter;
    if (this.options.roster === null) {
      return;
    }
    this.memberships = new Memberships({
      groups: this.options.store,
      roster: this.options.roster,
      rejoin: new Rejoin(this.options.store, greeter),
      allowed: this.allowsGroup,
      now: api.now,
    });
    api.every(numberOr(this.options.checkMs, MEMBERSHIP_CHECK_MS), "memberships", this.check);
  }

  firstLook(event: Inbound): boolean {
    if (!event.isGroup) {
      return false;
    }
    if (!this.needGreeter().knows(event.chatId)) {
      return true;
    }
    return this.memberships !== null && this.memberships.wouldSync(event);
  }

  async beforeRoute(event: Inbound) {
    if (event.isGroup) {
      await this.needGreeter().greetNewGroup(event);
    }
  }

  async afterRoute(event: Inbound) {
    if (this.memberships) {
      await this.memberships.seen(event);
    }
  }

  readonly check = async () => {
    if (this.memberships) {
      await this.memberships.check();
    }
  };

  async welcome(chatId: string, conversationId: string, key: string) {
    await this.needGreeter().introduce(chatId, conversationId, key);
  }

  private readonly allowsGroup = async (chatId: string, members: string[]) => {
    if (!this.api) {
      throw new Error("the groups plugin isn't set up on a bot yet");
    }
    return this.api.allowsGroup(chatId, members);
  };

  private needGreeter(): Greeter {
    if (!this.greeter) {
      throw new Error("the groups plugin isn't set up on a bot yet");
    }
    return this.greeter;
  }
}

function numberOr(value: number | undefined, fallback: number): number {
  if (value === undefined) {
    return fallback;
  }
  return value;
}
