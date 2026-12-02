import type { OutboundMessage } from "../chat/context";
import { Claims, type Claim } from "../concurrency/claims";
import { KeyedLock } from "../concurrency/keyed-lock";
import { SingleFlight } from "../concurrency/single-flight";
import { createReporter, type Reporter } from "../errors/reporter";
import type { Destination, Outbound, OutboundRow, OutboxStore } from "../store/types";
import type { Part } from "../text/parts";
import { SendError } from "../transport/send-error";
import type { Sender, Sent, Target } from "../transport/types";
import {
  fromSentRecord,
  MemorySentLog,
  toSentRecord,
  type Attempt,
  type Attempted,
  type SentLog,
} from "./sent-log";
import type { Introduced, Introducer, OutboxLike, SendInput } from "./types";

export type OutboxOptions = {
  store: OutboxStore;
  sender: Sender;
  sentLog?: SentLog;
  introduce?: Introducer;
  reporter?: Reporter;
};

const MAX_ATTEMPTS = 5;
const BASE_BACKOFF_MS = 30_000;

const NEEDS_RECIPIENT = "send needs a conversationId or recipients";
const OTHER_DRAIN_WAIT_MS = 60_000;

export class Outbox implements OutboxLike {
  private readonly unrecorded = new Map<string, Attempted>();
  private readonly sending = new KeyedLock();
  private readonly claims = new Claims();
  private readonly store: OutboxStore;
  private readonly sender: Sender;
  private readonly sentLog: SentLog;
  private readonly introduce: Introducer;
  private readonly reporter: Reporter;
  private loaded = false;

  constructor(options: OutboxOptions) {
    this.store = options.store;
    this.sender = options.sender;
    this.sentLog = sentLogOf(options.sentLog);
    this.introduce = introducerOf(options.introduce);
    this.reporter = reporterOf(options.reporter);
  }

  send = async (input: SendInput): Promise<OutboundMessage> => {
    const conversationId = await this.conversationIdFor(input);
    const id = await this.store.enqueue({
      conversationId,
      parts: input.parts,
      idempotencyKey: input.idempotencyKey,
    });
    const claim = this.claims.of(id);
    await this.drain(id);
    await this.untilHandled(id, claim);
    return outboundMessageOf(await this.store.outbound(id));
  };

  drain = async (id?: string): Promise<void> => {
    if (id === undefined) {
      return this.drainEverything();
    }
    await this.claimAndSend(id);
  };

  private readonly claimAndSendAll = async () => {
    await this.claimAndSend(undefined);
  };

  private readonly drainEverything = new SingleFlight(this.claimAndSendAll).run;

  private async claimAndSend(id: string | undefined): Promise<void> {
    await this.loadSentLog();
    await this.recordDelivered();
    const rows = await this.store.claim(id);
    const mine = this.takeClaims(rows);
    try {
      for (const row of mine) {
        await this.attemptSend(row);
        this.claims.finish(row.id);
      }
    } finally {
      for (const row of mine) {
        this.claims.finish(row.id);
      }
    }
  }

  private takeClaims(rows: OutboundRow[]): OutboundRow[] {
    const mine: OutboundRow[] = [];
    for (const row of rows) {
      if (this.unrecorded.has(row.id)) {
        continue;
      }
      if (this.claims.take(row.id)) {
        mine.push(row);
      }
    }
    return mine;
  }

  private async untilHandled(id: string, claim: Claim): Promise<void> {
    if (claim.finished) {
      return;
    }
    if (!claim.held && !(await this.stillSending(id))) {
      this.claims.forget(id);
      return;
    }
    await Promise.race([claim.done, unrefSleep(OTHER_DRAIN_WAIT_MS)]);
    this.claims.forget(id);
  }

  private async stillSending(id: string): Promise<boolean> {
    const status = await this.store.statusOf(id);
    return status === "sending";
  }

  private async conversationIdFor({ conversationId, to }: SendInput): Promise<string> {
    if (conversationId) {
      return conversationId;
    }
    if (!to) {
      throw new Error(NEEDS_RECIPIENT);
    }
    return this.store.conversationWith(to);
  }

  private async attemptSend(row: OutboundRow): Promise<void> {
    const release = await this.sending.acquire(row.conversationId);
    try {
      await this.sendNow(row);
    } finally {
      release();
    }
  }

  private async sendNow(row: OutboundRow): Promise<void> {
    const attempt = await this.prepareAttempt(row);
    const sent = await this.trySend(attempt);
    if (!sent) {
      return;
    }
    this.unrecorded.set(row.id, { attempt, sent });
    await this.saveSentLog();
    await this.recordDelivered();
  }

  private async loadSentLog(): Promise<void> {
    if (this.loaded) {
      return;
    }
    this.loaded = true;
    for (const record of await this.sentLog.load()) {
      const attempted = fromSentRecord(record);
      this.unrecorded.set(attempted.attempt.row.id, attempted);
    }
  }

  private async saveSentLog(): Promise<void> {
    await this.sentLog.save([...this.unrecorded.values()].map(toSentRecord));
  }

  private async trySend(attempt: Attempt): Promise<Sent | null> {
    try {
      return await this.sender.send(targetOf(attempt), attempt.parts);
    } catch (error) {
      await this.recordFailure(attempt.row, error);
      return null;
    }
  }

  private async recordDelivered(): Promise<void> {
    for (const [id, attempted] of this.unrecorded) {
      await this.recordOne(id, attempted);
    }
  }

  private async recordOne(id: string, attempted: Attempted): Promise<void> {
    try {
      await this.recordSent(attempted.attempt, attempted.sent);
    } catch (error) {
      if (this.reporter.isOffline(error)) {
        throw error;
      }
      this.reporter.report(`record sent ${id}`, error);
      await this.markSentOnly(id, attempted.sent);
    }
    this.unrecorded.delete(id);
    await this.saveSentLog();
  }

  private async markSentOnly(id: string, sent: Sent): Promise<void> {
    try {
      await this.store.markSent(id, sent.messageId, new Date());
    } catch (error) {
      if (this.reporter.isOffline(error)) {
        throw error;
      }
      this.reporter.report(`mark sent ${id}`, error);
    }
  }

  private async prepareAttempt(row: OutboundRow): Promise<Attempt> {
    const destination = await this.store.destination(row.conversationId);
    const prepared = this.prepared(row.parts, destination);
    return {
      row,
      destination,
      chatId: destination.chatId,
      parts: prepared.parts,
      introduced: prepared.introduced,
    };
  }

  private prepared(parts: Part[], destination: Destination): Introduced {
    if (destination.introduced) {
      return { parts, introduced: parts.some(isContact) };
    }
    return this.introduce(parts, { isGroup: destination.isGroup });
  }

  private async recordSent(attempt: Attempt, sent: Sent): Promise<void> {
    const { row } = attempt;
    if (sent.chatId !== attempt.chatId) {
      await this.store.saveChatId(row.conversationId, sent.chatId);
    }
    await this.updateConversation(attempt);
    await this.store.markSent(row.id, sent.messageId, new Date());
  }

  private async updateConversation(attempt: Attempt): Promise<void> {
    if (attempt.destination.introduced === cardHandled(attempt)) {
      return;
    }
    await this.store.markIntroduced(attempt.row.conversationId);
  }

  private async recordFailure(row: OutboundRow, error: unknown): Promise<void> {
    const permanent = error instanceof SendError && error.permanent;
    const retry = !permanent && row.attempts < MAX_ATTEMPTS;
    const backoffMs = BASE_BACKOFF_MS * 2 ** row.attempts;
    await this.store.markFailed(row.id, {
      retry,
      notBefore: new Date(Date.now() + backoffMs),
      error: (error as Error).message,
    });
  }
}

function sentLogOf(sentLog: SentLog | undefined): SentLog {
  if (sentLog === undefined) {
    return new MemorySentLog();
  }
  return sentLog;
}

function reporterOf(reporter: Reporter | undefined): Reporter {
  if (reporter === undefined) {
    return createReporter();
  }
  return reporter;
}

function introducerOf(introduce: Introducer | undefined): Introducer {
  if (introduce === undefined) {
    return leaveAsIs;
  }
  return introduce;
}

function leaveAsIs(parts: Part[]): Introduced {
  return { parts, introduced: false };
}

function unrefSleep(ms: number): Promise<void> {
  return new Promise(new UnrefTimer(ms).start);
}

class UnrefTimer {
  constructor(private readonly ms: number) {}

  start = (resolve: () => void) => {
    const handle: unknown = setTimeout(resolve, this.ms);
    unref(handle);
  };
}

function unref(handle: unknown) {
  if (typeof handle !== "object" || handle === null || !("unref" in handle)) {
    return;
  }
  const release = handle.unref;
  if (typeof release === "function") {
    release.call(handle);
  }
}

function cardHandled(attempt: Attempt): boolean {
  return attempt.destination.introduced || attempt.introduced;
}

function isContact(part: Part): boolean {
  return part.type === "contact";
}

function targetOf(attempt: Attempt): Target {
  return {
    chatId: attempt.chatId,
    handles: attempt.destination.handles,
    isGroup: attempt.destination.isGroup,
  };
}

function outboundMessageOf(outbound: Outbound): OutboundMessage {
  return {
    id: outbound.id,
    conversation_id: outbound.conversationId,
    status: outbound.status,
    provider_message_id: outbound.deliveredId,
    last_error: outbound.lastError,
  };
}
