import type { SupabaseClientLike } from "../client";

export type Row = Record<string, unknown>;

export type FakeAction = { action: string; data: Row };

export type FakeOutbound = { guid: string; parts?: unknown; action?: FakeAction };

export type FakeWorld = {
  people: Row[];
  followUps: Row[];
  knownChats: string[];
  members: Record<string, string[]>;
  conversations: Record<string, Row>;
  inbound: Row[];
  outbound: Record<string, FakeOutbound>;
  queued: Row[];
  removedChats: string[];
  syncedMembers: Record<string, string[]>;
  releaseMode: string;
  allowed: string[];
};

export type FakeRpc = { fn: string; args: Row };

export type FakeWrite = { table: string; value: Row };

export type FakeSupabaseOptions = { now?: () => number };

type UpsertOptions = { onConflict?: string; ignoreDuplicates?: boolean };

type Result = { data: unknown; error: unknown };

export const GROUP_CONVERSATION = "c1";

const CLAIM_LIMIT = 20;
const CLAIM_HOLD_MS = 2 * 60_000;
const OK: Result = { data: null, error: null };
const OFFLINE: Result = {
  data: null,
  error: {
    message: "TypeError: fetch failed",
    details: "Caused by: Error: read ECONNRESET (ECONNRESET)",
  },
};
const DUPLICATE: Result = { data: null, error: { message: "duplicate key value", code: "23505" } };

export class FakeSupabase {
  readonly world: FakeWorld;
  readonly calls: string[] = [];
  readonly rpcs: FakeRpc[] = [];
  readonly recorded: Row[] = [];
  readonly writes: FakeWrite[] = [];
  offlineWrites = 0;
  brokenTable: string | null = null;
  readonly now: () => number;
  private inboundCount = 0;
  private queuedCount = 0;

  constructor(world: Partial<FakeWorld> = {}, options: FakeSupabaseOptions = {}) {
    this.world = { ...emptyWorld(), ...world };
    this.now = clockOf(options.now);
  }

  asClient(): SupabaseClientLike {
    return this as unknown as SupabaseClientLike;
  }

  rpc = async (fn: string, args: Row = {}): Promise<Result> => {
    this.rpcs.push({ fn, args });
    this.calls.push(`rpc ${fn}`);
    return { data: this.answer(fn, args), error: null };
  };

  from = (table: string): FakeQuery => {
    this.calls.push(`from ${table}`);
    return new FakeQuery(this, table);
  };

  written(table: string): Row {
    const write = this.writes.find((candidate) => candidate.table === table);
    if (write === undefined) {
      throw new Error(`nothing was written to ${table}`);
    }
    return write.value;
  }

  writeResult(table: string, value: Row, change: () => void): Result {
    if (this.offlineWrites > 0) {
      this.offlineWrites -= 1;
      return OFFLINE;
    }
    if (this.brokenTable === table) {
      return DUPLICATE;
    }
    this.writes.push({ table, value });
    change();
    return OK;
  }

  conversationOfChat(chatId: string): string | null {
    const saved = Object.entries(this.world.conversations).find(
      ([, columns]) => columns.provider_chat_id === chatId,
    );
    if (saved) {
      return saved[0];
    }
    if (this.world.knownChats.includes(chatId)) {
      return GROUP_CONVERSATION;
    }
    return null;
  }

  conversationRow(id: string): Row {
    const columns = this.world.conversations[id];
    const members = this.world.members[id] || [];
    return {
      id,
      is_group: !id.startsWith("dm:"),
      card_sent: false,
      provider_chats: null,
      ...columns,
      participants: members.map((handle) => ({ handle })),
    };
  }

  updateConversation(id: string, value: Row, onlyIfNull: string | null): void {
    const columns = { ...this.world.conversations[id] };
    if (onlyIfNull !== null && columns[onlyIfNull] !== undefined && columns[onlyIfNull] !== null) {
      return;
    }
    this.world.conversations[id] = { ...columns, ...value };
  }

  saveChat(conversationId: string, chatId: string): void {
    const columns = { ...this.world.conversations[conversationId] };
    const providerChats = { provider_chat_id: chatId };
    this.world.conversations[conversationId] = { ...columns, provider_chats: providerChats };
    this.learnChat(chatId);
  }

  enqueue(value: Row, options: UpsertOptions): void {
    const key = value.idempotency_key;
    const existing = this.world.queued.find((row) => row.idempotency_key === key);
    if (existing && options.ignoreDuplicates) {
      return;
    }
    this.queuedCount += 1;
    this.world.queued.push({
      id: `m${this.queuedCount}`,
      attempts: 0,
      not_before: new Date(this.now()).toISOString(),
      provider_message_id: null,
      last_error: null,
      ...value,
    });
  }

  private answer(fn: string, args: Row): unknown {
    if (fn === "record_inbound") {
      return this.recordInbound(args);
    }
    if (fn === "conversation_for") {
      return this.conversationFor(args.p_handles as string[]);
    }
    if (fn === "claim_outbound") {
      return this.claim(args.p_id as string | undefined);
    }
    if (fn === "sync_group_members") {
      this.world.syncedMembers[args.p_chat_id as string] = args.p_handles as string[];
      return null;
    }
    if (fn === "beta_allows") {
      return this.allows(args.p_chat_id as string, args.p_sender as string);
    }
    return this.removals(fn, args);
  }

  private conversationFor(handles: string[]): string {
    const sorted = [...new Set(handles)].sort();
    const id = conversationIdFor(sorted);
    if (this.world.members[id] === undefined) {
      this.world.members[id] = sorted;
    }
    return id;
  }

  private recordInbound(args: Row): Row[] {
    this.recorded.push(args);
    if (this.world.inbound.some((row) => row.p_message_id === args.p_message_id)) {
      return [];
    }
    this.learnChat(args.p_chat_id as string);
    this.inboundCount += 1;
    const id = `in-${this.inboundCount}`;
    this.world.inbound.push({ id, ...args });
    return [{ message_id: id, conversation_id: inboundConversationOf(args) }];
  }

  private claim(id: string | undefined): Row[] {
    const now = this.now();
    const due = this.world.queued.filter((row) => isClaimable(row, id, now));
    const claimed = due.slice(0, CLAIM_LIMIT);
    for (const row of claimed) {
      row.status = "sending";
      row.attempts = (row.attempts as number) + 1;
      row.not_before = new Date(now + CLAIM_HOLD_MS).toISOString();
    }
    return claimed.map((row) => ({ ...row }));
  }

  private allows(chatId: string, sender: string): boolean {
    return this.world.allowed.includes(chatId) || this.world.allowed.includes(sender);
  }

  private removals(fn: string, args: Row): unknown {
    const chatId = args.p_chat_id as string;
    if (fn === "mushy_removed") {
      this.world.removedChats.push(chatId);
      return null;
    }
    if (fn === "group_conversation") {
      return GROUP_CONVERSATION;
    }
    if (fn === "removed_chats") {
      return [...this.world.removedChats];
    }
    if (fn === "mushy_back" && this.world.removedChats.includes(chatId)) {
      this.world.removedChats = this.world.removedChats.filter((chat) => chat !== chatId);
      return GROUP_CONVERSATION;
    }
    return null;
  }

  private learnChat(chatId: string): void {
    if (!this.world.knownChats.includes(chatId)) {
      this.world.knownChats.push(chatId);
    }
  }
}

export class FakeQuery {
  private filters: Row = {};
  private within: { key: string; values: unknown[] } | null = null;
  private deleting = false;
  private updating: Row | null = null;
  private onlyIfNull: string | null = null;

  constructor(
    private readonly db: FakeSupabase,
    private readonly table: string,
  ) {}

  select = () => this;
  lt = () => this;
  gt = () => this;
  neq = () => this;
  returns = () => this;
  order = () => this;
  limit = () => this;

  update = (value: Row) => {
    this.updating = value;
    return this;
  };

  is = (key: string) => {
    this.onlyIfNull = key;
    return this;
  };

  in = (key: string, values: unknown[]) => {
    this.within = { key, values };
    return this;
  };

  eq = (key: string, value: unknown) => {
    this.filters[key] = value;
    return this;
  };

  delete = () => {
    this.deleting = true;
    return this;
  };

  upsert = async (value: Row | Row[], options: UpsertOptions = {}): Promise<Result> => {
    const values = Array.isArray(value) ? value : [value];
    const first = values[0] === undefined ? {} : values[0];
    return this.db.writeResult(this.table, first, () => this.upsertAll(values, options));
  };

  single = async (): Promise<Result> => ({ data: this.firstRow(), error: null });

  maybeSingle = async (): Promise<Result> => ({ data: this.firstRow(), error: null });

  then = (resolve: (result: Result) => void) => {
    resolve(this.settle());
  };

  private settle(): Result {
    if (this.updating) {
      return this.db.writeResult(this.table, this.updating, this.applyUpdate);
    }
    if (this.deleting) {
      return this.db.writeResult(this.table, this.filters, this.applyDelete);
    }
    return { data: this.rows(), error: null };
  }

  private readonly applyUpdate = () => {
    const value = this.updating;
    if (value === null) {
      return;
    }
    if (this.table === "conversations") {
      this.db.updateConversation(this.filters.id as string, value, this.onlyIfNull);
    }
    if (this.table === "messages") {
      this.updateMessage(value);
    }
  };

  private readonly applyDelete = () => {
    if (this.table === "follow_ups") {
      const world = this.db.world;
      world.followUps = world.followUps.filter((row) => !this.matches(row));
    }
  };

  private updateMessage(value: Row) {
    const row = this.db.world.queued.find((one) => one.id === this.filters.id);
    if (row) {
      Object.assign(row, value);
    }
  }

  private readonly matches = (row: Row) => {
    const equal = Object.entries(this.filters).every(([key, value]) => row[key] === value);
    if (!equal || this.within === null) {
      return equal;
    }
    return this.within.values.includes(row[this.within.key]);
  };

  private firstRow() {
    const [first] = this.rows();
    if (first === undefined) {
      return null;
    }
    return first;
  }

  private rows(): Row[] {
    const world = this.db.world;
    if (this.table === "people") {
      return world.people.filter(this.matches);
    }
    if (this.table === "follow_ups") {
      return world.followUps.filter(this.matches);
    }
    if (this.table === "provider_chats") {
      return this.knownChatRows();
    }
    if (this.table === "messages") {
      return this.messageRows();
    }
    if (this.table === "conversations") {
      return [this.db.conversationRow(this.filters.id as string)];
    }
    if (this.table === "release_mode") {
      return [{ id: true, mode: world.releaseMode }];
    }
    return [];
  }

  private knownChatRows(): Row[] {
    const conversationId = this.db.conversationOfChat(this.filters.provider_chat_id as string);
    if (conversationId === null) {
      return [];
    }
    return [{ conversation_id: conversationId }];
  }

  private messageRows(): Row[] {
    if ("id" in this.filters) {
      return this.messageById(this.filters.id);
    }
    if ("idempotency_key" in this.filters) {
      return this.db.world.queued.filter(this.matches);
    }
    if ("sender_handle" in this.filters) {
      return this.groupRowsOf(this.filters.sender_handle);
    }
    if ("provider_message_id" in this.filters) {
      return this.sentMessageRows(this.filters.provider_message_id);
    }
    return [];
  }

  private messageById(id: unknown): Row[] {
    const queued = this.db.world.queued.find((one) => one.id === id);
    if (queued) {
      return [{ ...queued }];
    }
    const inbound = this.db.world.inbound.find((one) => one.id === id);
    if (!inbound) {
      return [{ conversation_id: GROUP_CONVERSATION }];
    }
    return [{ conversation_id: inboundConversationOf(inbound) }];
  }

  private groupRowsOf(handle: unknown): Row[] {
    const inGroup = this.db.world.inbound.some(
      (row) => row.p_sender_handle === handle && row.p_is_group !== false,
    );
    return inGroup ? [{ conversation_id: GROUP_CONVERSATION }] : [];
  }

  private sentMessageRows(guid: unknown): Row[] {
    const queued = this.db.world.queued.find((one) => one.provider_message_id === guid);
    if (queued) {
      return [{ message_actions: null, ...queued }];
    }
    const outbound = Object.values(this.db.world.outbound);
    const hit = outbound.find((message) => message.guid === guid);
    if (!hit) {
      return [];
    }
    const actions = actionOf(hit);
    return [{ conversation_id: GROUP_CONVERSATION, parts: hit.parts, message_actions: actions }];
  }

  private upsertAll(values: Row[], options: UpsertOptions) {
    for (const value of values) {
      this.upsertOne(value, options);
    }
  }

  private upsertOne(value: Row, options: UpsertOptions) {
    if (this.table === "message_actions") {
      this.saveAction(value, options);
    }
    if (this.table === "follow_ups") {
      this.saveFollowUp(value);
    }
    if (this.table === "people") {
      this.savePerson(value, options);
    }
    if (this.table === "messages") {
      this.db.enqueue(value, options);
    }
    if (this.table === "provider_chats") {
      this.db.saveChat(value.conversation_id as string, value.provider_chat_id as string);
    }
  }

  private saveAction(value: Row, options: UpsertOptions) {
    const queued = this.db.world.queued.find((row) => row.id === value.message_id);
    if (queued) {
      this.saveQueuedAction(queued, value, options);
      return;
    }
    const message = this.db.world.outbound[value.message_id as string];
    if (!message) {
      return;
    }
    if (message.action && options.ignoreDuplicates) {
      return;
    }
    message.action = { action: value.action as string, data: dataOf(value.data) };
  }

  private saveQueuedAction(queued: Row, value: Row, options: UpsertOptions) {
    const kept = queued.message_actions !== undefined && queued.message_actions !== null;
    if (kept && options.ignoreDuplicates) {
      return;
    }
    queued.message_actions = { action: value.action, data: dataOf(value.data) };
  }

  private saveFollowUp(value: Row) {
    const world = this.db.world;
    world.followUps = world.followUps.filter(
      (followUp) => !(followUp.chat_id === value.chat_id && followUp.handle === value.handle),
    );
    world.followUps.push(value);
  }

  private savePerson(value: Row, options: UpsertOptions) {
    const people = this.db.world.people;
    const index = people.findIndex((person) => person.handle === value.handle);
    if (index < 0) {
      people.push(value);
      return;
    }
    if (!options.ignoreDuplicates) {
      people[index] = { ...people[index], ...value };
    }
  }
}

function emptyWorld(): FakeWorld {
  return {
    people: [],
    followUps: [],
    knownChats: [],
    members: {},
    conversations: {},
    inbound: [],
    outbound: {},
    queued: [],
    removedChats: [],
    syncedMembers: {},
    releaseMode: "release",
    allowed: [],
  };
}

function clockOf(now: (() => number) | undefined): () => number {
  if (now === undefined) {
    return Date.now;
  }
  return now;
}

function inboundConversationOf(inbound: Row): string {
  if (inbound.p_is_group === false) {
    return `dm:${inbound.p_sender_handle}`;
  }
  return GROUP_CONVERSATION;
}

function conversationIdFor(sorted: string[]): string {
  if (sorted.length === 1) {
    return `dm:${sorted[0]}`;
  }
  return GROUP_CONVERSATION;
}

function isClaimable(row: Row, id: string | undefined, now: number): boolean {
  if (id !== undefined && row.id !== id) {
    return false;
  }
  if (row.status !== "queued" && row.status !== "sending") {
    return false;
  }
  return Date.parse(row.not_before as string) <= now;
}

function actionOf(outbound: FakeOutbound): FakeOutbound["action"] | null {
  if (outbound.action === undefined) {
    return null;
  }
  return outbound.action;
}

function dataOf(data: unknown): Row {
  if (typeof data !== "object" || data === null) {
    return {};
  }
  return data as Row;
}
