const NETWORK_CODES = [
  "ENOTFOUND",
  "EAI_AGAIN",
  "ECONNRESET",
  "ECONNREFUSED",
  "ECONNABORTED",
  "ETIMEDOUT",
  "ENETDOWN",
  "ENETUNREACH",
  "EHOSTUNREACH",
  "EPIPE",
  "UND_ERR_SOCKET",
  "UND_ERR_CONNECT_TIMEOUT",
  "UND_ERR_HEADERS_TIMEOUT",
  "UND_ERR_BODY_TIMEOUT",
];
const CODE_PATTERN = new RegExp(`\\b(${NETWORK_CODES.join("|")})\\b`);
const FETCH_FAILED = "fetch failed";
const MAX_CAUSES = 5;

export type Log = (line: string) => void;

export function networkErrorCode(
  error: unknown,
  connectionErrorTypes: readonly string[] = [],
): string | null {
  let current: unknown = error;
  for (let depth = 0; depth < MAX_CAUSES && isObject(current); depth += 1) {
    const code = codeIn(current, connectionErrorTypes);
    if (code) {
      return code;
    }
    current = current.cause;
  }
  if (describes(error, FETCH_FAILED)) {
    return FETCH_FAILED;
  }
  return null;
}

export class Outage {
  private since: number | null = null;
  private readonly labels = new Set<string>();

  constructor(
    private readonly log: Log = console.warn,
    private readonly now: () => number = Date.now,
  ) {}

  report(label: string, code: string): void {
    this.labels.add(label);
    if (this.since !== null) {
      return;
    }
    this.since = this.now();
    this.log(`offline (${code}) in ${label}: retrying quietly until the network is back`);
  }

  recovered(): void {
    if (this.since === null) {
      return;
    }
    const seconds = Math.round((this.now() - this.since) / 1000);
    const affected = [...this.labels].join(", ");
    this.since = null;
    this.labels.clear();
    this.log(`back online after ${seconds}s (${affected} retried)`);
  }
}

function codeIn(
  value: Record<string, unknown>,
  connectionErrorTypes: readonly string[],
): string | null {
  if (typeof value.type === "string" && connectionErrorTypes.includes(value.type)) {
    return value.type;
  }
  if (typeof value.code === "string" && NETWORK_CODES.includes(value.code)) {
    return value.code;
  }
  for (const text of [value.message, value.details]) {
    if (typeof text !== "string") {
      continue;
    }
    const match = CODE_PATTERN.exec(text);
    if (match && match[1]) {
      return match[1];
    }
  }
  return null;
}

function describes(error: unknown, text: string): boolean {
  return isObject(error) && typeof error.message === "string" && error.message.includes(text);
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}
