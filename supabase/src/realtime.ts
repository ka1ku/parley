import { createReporter, type Reporter } from "@parley/core";

export const REALTIME_RETRY_MS = 30_000;

const CHANNEL_NAME = "parley-wakeups";
const SUBSCRIBED = "SUBSCRIBED";
const OUTBOX_LABEL = "outbox drain (realtime)";
const CLOSE_LABEL = "realtime close";

const NEW_QUEUED_TEXTS: ChangeFilter = {
  event: "INSERT",
  schema: "public",
  table: "messages",
  filter: "status=eq.queued",
};

const DEFAULT_LINES: WakeupLog = {
  on: "realtime on: wake-ups arrive right away",
  back: "realtime back: wake-ups arrive right away again",
  down: downLine,
};

export type ChangeFilter = {
  event: "INSERT";
  schema: string;
  table: string;
  filter?: string;
};

export type StatusListener = (status: string, error?: Error) => void;

export type Change = { new: Record<string, unknown> };

export type ChangeChannel = {
  on(
    type: "postgres_changes",
    filter: ChangeFilter,
    callback: (change: Change) => void,
  ): ChangeChannel;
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

export function outboxWakeup(drain: () => Promise<void>): Wakeup {
  return new OutboxWakeup(drain);
}

export class RealtimeWakeups {
  private readonly channelName: string;
  private readonly retryMs: number;
  private readonly log: (line: string) => void;
  private readonly lines: WakeupLog;
  private readonly reporter: Reporter;
  private readonly listeners: WakeupListener[];
  private channel: ChangeChannel | null = null;
  private generation = 0;
  private connected = false;
  private everConnected = false;
  private reportedDown = false;
  private retry: ReturnType<typeof setTimeout> | null = null;
  private stopped = true;

  constructor(
    private readonly source: ChangeSource,
    wakeups: Wakeup[],
    options: WakeupOptions = {},
  ) {
    this.channelName = channelNameOf(options.channel);
    this.retryMs = retryMsOf(options.retryMs);
    this.log = logOf(options.log);
    this.lines = { ...DEFAULT_LINES, ...options.lines };
    this.reporter = reporterOf(options.reporter);
    this.listeners = wakeups.map((wakeup) => new WakeupListener(wakeup, this.reporter));
  }

  isConnected(): boolean {
    return this.connected;
  }

  start = (): void => {
    this.stopped = false;
    this.open();
  };

  stop = async (): Promise<void> => {
    this.stopped = true;
    this.cancelRetry();
    await this.close();
  };

  private open(): void {
    this.generation += 1;
    const listener = new GenerationListener(this.generation, this.onStatus);
    try {
      let channel = this.source.channel(this.channelName);
      for (const wakeup of this.listeners) {
        channel = channel.on("postgres_changes", wakeup.filter, wakeup.heard);
      }
      this.channel = channel.subscribe(listener.heard);
    } catch (error) {
      this.wentDown(errorText(error));
    }
  }

  private async close(): Promise<void> {
    const channel = this.channel;
    this.channel = null;
    this.connected = false;
    this.generation += 1;
    if (channel === null) {
      return;
    }
    try {
      await this.source.removeChannel(channel);
    } catch (error) {
      this.reporter.report(CLOSE_LABEL, error);
    }
  }

  private readonly onStatus = (generation: number, status: string, error?: Error) => {
    if (this.stopped || generation !== this.generation) {
      return;
    }
    if (status === SUBSCRIBED) {
      this.cameUp();
      return;
    }
    this.wentDown(statusText(status, error));
  };

  private cameUp(): void {
    this.connected = true;
    this.cancelRetry();
    if (this.reportedDown) {
      this.log(this.lines.back);
    }
    if (!this.everConnected) {
      this.log(this.lines.on);
    }
    this.everConnected = true;
    this.reportedDown = false;
    for (const wakeup of this.listeners) {
      wakeup.catchUp();
    }
  }

  private wentDown(reason: string): void {
    this.connected = false;
    if (!this.reportedDown) {
      this.reportedDown = true;
      this.log(this.lines.down(reason));
    }
    this.scheduleRetry();
  }

  private scheduleRetry(): void {
    if (this.retry !== null || this.stopped) {
      return;
    }
    this.retry = setTimeout(this.retryNow, this.retryMs);
  }

  private cancelRetry(): void {
    if (this.retry === null) {
      return;
    }
    clearTimeout(this.retry);
    this.retry = null;
  }

  private readonly retryNow = async () => {
    this.retry = null;
    if (this.stopped || this.connected) {
      return;
    }
    await this.close();
    if (this.stopped) {
      return;
    }
    this.open();
  };
}

class WakeupListener {
  readonly filter: ChangeFilter;

  constructor(
    private readonly wakeup: Wakeup,
    private readonly reporter: Reporter,
  ) {
    this.filter = wakeup.filter;
  }

  readonly heard = (change: Change) => {
    this.wakeup.wake(change).catch(this.failed);
  };

  readonly catchUp = () => {
    this.wakeup.catchUp().catch(this.failed);
  };

  private readonly failed = (error: unknown) => {
    this.reporter.report(this.wakeup.label, error);
  };
}

class OutboxWakeup implements Wakeup {
  readonly label = OUTBOX_LABEL;
  readonly filter = NEW_QUEUED_TEXTS;

  constructor(private readonly drain: () => Promise<void>) {}

  wake = (): Promise<void> => {
    return this.drain();
  };

  catchUp = (): Promise<void> => {
    return this.drain();
  };
}

class GenerationListener {
  constructor(
    private readonly generation: number,
    private readonly onStatus: (generation: number, status: string, error?: Error) => void,
  ) {}

  readonly heard = (status: string, error?: Error) => {
    this.onStatus(this.generation, status, error);
  };
}

function downLine(reason: string): string {
  return `realtime down (${reason}): polling carries on, retrying quietly`;
}

function channelNameOf(channel: string | undefined): string {
  if (channel === undefined) {
    return CHANNEL_NAME;
  }
  return channel;
}

function retryMsOf(retryMs: number | undefined): number {
  if (retryMs === undefined) {
    return REALTIME_RETRY_MS;
  }
  return retryMs;
}

function logOf(log: ((line: string) => void) | undefined): (line: string) => void {
  if (log === undefined) {
    return console.warn;
  }
  return log;
}

function reporterOf(reporter: Reporter | undefined): Reporter {
  if (reporter === undefined) {
    return createReporter();
  }
  return reporter;
}

function statusText(status: string, error?: Error): string {
  if (!error) {
    return status;
  }
  return `${status}: ${error.message}`;
}

function errorText(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }
  return String(error);
}
