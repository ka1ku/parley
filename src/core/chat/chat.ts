import type { OutboxLike } from "../outbox/types.js";
import type { ActionStore, PeopleStore } from "../store/types.js";
import type { Json } from "../utils/json.js";
import { type Part, PartUtils } from "../utils/parts.js";
import { TagUtils } from "../utils/tags.js";
import type { Trigger } from "../utils/trigger.js";
import { replyParts, type Chat } from "./context.js";

type SendOnly = Pick<OutboxLike, "send">;

type Names = Record<string, string>;

type ChatDeps = {
  actions: ActionStore;
  people: PeopleStore;
  outbox: SendOnly;
  trigger: Trigger;
};

export function createChat(deps: ChatDeps): Chat {
  return new ChatSender(deps);
}

class ChatSender implements Chat {
  private readonly actions: ActionStore;
  private readonly people: PeopleStore;
  private readonly outbox: SendOnly;
  private readonly trigger: Trigger;

  constructor(deps: ChatDeps) {
    this.actions = deps.actions;
    this.people = deps.people;
    this.outbox = deps.outbox;
    this.trigger = deps.trigger;
  }

  send = async (conversationId: string, idempotencyKey: string, parts: Part[]) => {
    const namedParts = this.guard(await named(this.people, parts));
    return this.outbox.send({ conversationId, parts: namedParts, idempotencyKey });
  };

  say = (conversationId: string, key: string, text: string) => {
    return this.send(conversationId, key, [{ type: "text", value: text }]);
  };

  sendTo = async (handles: string[], idempotencyKey: string, parts: Part[]) => {
    const namedParts = this.guard(await named(this.people, parts));
    return this.outbox.send({ to: handles, parts: namedParts, idempotencyKey });
  };

  ask = async (
    conversationId: string,
    key: string,
    text: string,
    action: string,
    data: Record<string, Json> = {},
  ) => {
    const parts: Part[] = [{ type: "text", value: text, react: true }];
    const message = await this.send(conversationId, key, parts);
    await this.actions.attach(message.id, action, data);
    if (!message.provider_message_id) {
      console.warn(
        `"${action}" message sent without a chat.db guid; reactions on it can't be matched`,
        message.id,
      );
    }
    return message;
  };

  dm = async (
    handle: string,
    idempotencyKey: string,
    text: string,
    link?: string,
    extra: Part[] = [],
  ) => {
    const parts = [...replyParts(text, link), ...extra];
    return this.sendTo([handle], idempotencyKey, parts);
  };

  celebrateDm = async (handle: string, idempotencyKey: string, texts: string[], link?: string) => {
    const parts = withOptionalLink(withConfetti(texts), link);
    return this.sendTo([handle], idempotencyKey, parts);
  };

  name = (handle: string) => {
    return TagUtils.tag(handle);
  };

  plain = async (text: string) => {
    const names = await this.people.names(TagUtils.unnamedTags(text));
    return TagUtils.untag(text, names).text;
  };

  private guard(parts: Part[]) {
    for (const part of parts) {
      if (part.type === "text" && this.trigger.startsWith(part.value)) {
        const start = part.value.slice(0, 60);
        const word = this.trigger.word;
        throw new Error(`refusing to send a message that starts with "${word}": ${start}`);
      }
    }
    return parts;
  }
}

async function named(store: PeopleStore, parts: Part[]): Promise<Part[]> {
  const tagged = parts.flatMap(unnamedTagsIn);
  const handles = [...new Set(tagged)];
  if (!handles.length) {
    return parts;
  }
  const names = await store.names(handles);
  return parts.map((part) => withNames(part, names));
}

function withNames(part: Part, names: Names): Part {
  if (part.type !== "text") {
    return part;
  }
  return { ...part, value: TagUtils.nameTags(part.value, names) };
}

function withConfetti(texts: string[]): Part[] {
  const [first, ...rest] = texts;
  if (first === undefined) {
    throw new Error("a celebration needs a text");
  }
  return [{ type: "text", value: first, effect: "confetti" }, ...PartUtils.textParts(rest)];
}

function unnamedTagsIn(part: Part): string[] {
  if (part.type !== "text") {
    return [];
  }
  return TagUtils.unnamedTags(part.value);
}

function withOptionalLink(parts: Part[], link: string | undefined): Part[] {
  if (link === undefined) {
    return parts;
  }
  return [...parts, { type: "link", value: link }];
}
