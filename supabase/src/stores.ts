import type { CoreStores } from "@parley/core";
import type { AccessStore, DraftStore, GroupStore, NameStore } from "@parley/plugins";
import { SupabaseAccess } from "./access";
import type { SupabaseClientLike } from "./client";
import { SupabaseDrafts } from "./drafts";
import { SupabaseGroups } from "./groups";
import { SupabaseInbox } from "./inbox";
import { SupabaseNames } from "./names";
import { SupabaseOutbox } from "./outbox";
import { SupabasePeople } from "./people";

export type ParleyStores = CoreStores & {
  drafts: DraftStore;
  names: NameStore;
  groups: GroupStore;
  access: AccessStore;
};

export function supabaseStores(client: SupabaseClientLike): ParleyStores {
  return {
    inbox: new SupabaseInbox(client),
    people: new SupabasePeople(client),
    outbox: new SupabaseOutbox(client),
    drafts: new SupabaseDrafts(client),
    names: new SupabaseNames(client),
    groups: new SupabaseGroups(client),
    access: new SupabaseAccess(client),
  };
}
