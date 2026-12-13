import { ErrorUtils } from "../utils/errors.js";
import { Outage, type Log } from "./offline.js";

export type Reporter = {
  report(label: string, error: unknown): void;
  recovered(): void;
  isOffline(error: unknown): boolean;
};

export type ReporterOptions = {
  log?: Log;
  now?: () => number;
  connectionErrorTypes?: readonly string[];
};

export function createReporter(options: ReporterOptions = {}): Reporter {
  return new OutageReporter(options);
}

class OutageReporter implements Reporter {
  private readonly outage: Outage;
  private readonly connectionErrorTypes: readonly string[];

  constructor(options: ReporterOptions) {
    this.outage = new Outage(options.log, options.now);
    this.connectionErrorTypes = typesOf(options.connectionErrorTypes);
  }

  report = (label: string, error: unknown): void => {
    const code = ErrorUtils.networkErrorCode(error, this.connectionErrorTypes);
    if (code) {
      this.outage.report(label, code);
      return;
    }
    console.error(label, error);
  };

  recovered = (): void => {
    this.outage.recovered();
  };

  isOffline = (error: unknown): boolean => {
    return ErrorUtils.networkErrorCode(error, this.connectionErrorTypes) !== null;
  };
}

function typesOf(types: readonly string[] | undefined): readonly string[] {
  if (types === undefined) {
    return [];
  }
  return types;
}
