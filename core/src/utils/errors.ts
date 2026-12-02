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

export class ErrorUtils {
  static networkErrorCode(
    error: unknown,
    connectionErrorTypes: readonly string[] = [],
  ): string | null {
    let current: unknown = error;
    for (let depth = 0; depth < MAX_CAUSES && ErrorUtils.isObject(current); depth += 1) {
      const code = ErrorUtils.codeIn(current, connectionErrorTypes);
      if (code) {
        return code;
      }
      current = current.cause;
    }
    if (ErrorUtils.describes(error, FETCH_FAILED)) {
      return FETCH_FAILED;
    }
    return null;
  }

  private static codeIn(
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

  private static describes(error: unknown, text: string): boolean {
    return (
      ErrorUtils.isObject(error) &&
      typeof error.message === "string" &&
      error.message.includes(text)
    );
  }

  private static isObject(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null;
  }
}
