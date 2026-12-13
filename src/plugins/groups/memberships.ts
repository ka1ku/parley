import type { Inbound, Membership, Roster } from "../../core/index.js";
import type { Rejoin } from "./rejoin.js";
import type { GroupCheck, GroupStore } from "./types.js";

export const MEMBERSHIP_CHECK_MS = 3_000;

type Snapshot = Map<string, Membership>;

export type MembershipDeps = {
  groups: GroupStore;
  roster: Roster;
  rejoin: Rejoin;
  allowed: GroupCheck;
  now: () => number;
};

export class Memberships {
  private last: Snapshot | null = null;
  private readonly synced = new Set<string>();
  private readonly groups: GroupStore;
  private readonly roster: Roster;
  private readonly rejoin: Rejoin;
  private readonly allowed: GroupCheck;
  private readonly now: () => number;

  constructor(deps: MembershipDeps) {
    this.groups = deps.groups;
    this.roster = deps.roster;
    this.rejoin = deps.rejoin;
    this.allowed = deps.allowed;
    this.now = deps.now;
  }

  check = async () => {
    const current = snapshotOf(await this.roster.memberships());
    const before = this.last;
    this.last = current;
    if (before === null) {
      await this.welcomeMissedReturns(current);
      return;
    }
    for (const membership of current.values()) {
      await this.compare(before.get(membership.chatId), membership);
    }
  };

  wouldSync(inbound: Inbound): boolean {
    if (!inbound.isGroup || this.synced.has(inbound.chatId)) {
      return false;
    }
    return this.last !== null && this.last.has(inbound.chatId);
  }

  async seen(inbound: Inbound) {
    if (!inbound.isGroup || this.synced.has(inbound.chatId)) {
      return;
    }
    const membership = this.last?.get(inbound.chatId);
    if (!membership) {
      return;
    }
    this.synced.add(inbound.chatId);
    await this.sync(membership);
  }

  private async compare(was: Membership | undefined, now: Membership) {
    const wasIn = was !== undefined && was.joined;
    if (wasIn && !now.joined) {
      await this.rejoin.markRemoved(now.chatId);
      return;
    }
    if (!wasIn && now.joined) {
      await this.joined(now);
      return;
    }
    if (was && this.synced.has(now.chatId) && !sameMembers(was, now)) {
      await this.sync(now);
    }
  }

  private async joined(membership: Membership) {
    if (!(await this.allowed(membership.chatId, membership.members))) {
      return;
    }
    this.synced.add(membership.chatId);
    const key = `joined:${membership.chatId}:${this.now()}`;
    await this.rejoin.welcome(membership.chatId, key);
    await this.sync(membership);
  }

  private async welcomeMissedReturns(current: Snapshot) {
    for (const chatId of await this.rejoin.removedChats()) {
      const membership = current.get(chatId);
      if (membership && membership.joined) {
        await this.joined(membership);
      }
    }
  }

  private async sync(membership: Membership) {
    await this.groups.syncMembers(membership.chatId, membership.members);
  }
}

function snapshotOf(memberships: Membership[]): Snapshot {
  return new Map(memberships.map((membership) => [membership.chatId, membership]));
}

function sameMembers(a: Membership, b: Membership): boolean {
  if (a.members.length !== b.members.length) {
    return false;
  }
  return a.members.every((handle) => b.members.includes(handle));
}
