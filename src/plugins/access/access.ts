import {
  createReporter,
  type Gate,
  type Inbound,
  type Plugin,
  type PluginApi,
  type Reporter,
} from "../../core/index.js";
import type { AccessStore } from "./types.js";

export type AccessOptions = {
  store: AccessStore;
  refreshMs?: number;
  restrictedMode?: string;
  label?: string;
};

export const ACCESS_REFRESH_MS = 10_000;
const RESTRICTED_MODE = "beta";
const LABEL = "access mode";

export function access<X extends object>(options: AccessOptions): Access<X> {
  return new Access<X>(options);
}

export class Access<X extends object> implements Plugin<X>, Gate {
  readonly name = "access";
  private restricted = false;
  private reporter: Reporter = createReporter();
  private readonly store: AccessStore;

  constructor(private readonly options: AccessOptions) {
    this.store = options.store;
  }

  setup(api: PluginApi<X>) {
    this.reporter = api.reporter;
    api.gate(this);
    api.onStart(this.refresh);
    api.every(this.refreshMs(), this.label(), this.refresh);
  }

  refresh = async () => {
    try {
      this.restricted = (await this.store.mode()) === this.restrictedMode();
    } catch (error) {
      this.reporter.report(this.label(), error);
    }
  };

  async allows(event: Inbound): Promise<boolean> {
    if (!this.restricted) {
      return true;
    }
    return this.store.allows(event.chatId, event.sender);
  }

  async allowsGroup(chatId: string, members: string[]): Promise<boolean> {
    if (!this.restricted) {
      return true;
    }
    for (const member of members) {
      if (await this.store.allows(chatId, member)) {
        return true;
      }
    }
    return false;
  }

  private refreshMs(): number {
    if (this.options.refreshMs === undefined) {
      return ACCESS_REFRESH_MS;
    }
    return this.options.refreshMs;
  }

  private restrictedMode(): string {
    if (this.options.restrictedMode === undefined) {
      return RESTRICTED_MODE;
    }
    return this.options.restrictedMode;
  }

  private label(): string {
    if (this.options.label === undefined) {
      return LABEL;
    }
    return this.options.label;
  }
}
