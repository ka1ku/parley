import type {
  Draft,
  DraftPatterns,
  DraftSummary,
  DraftTexts,
  Field,
  Slots,
  Turn,
} from "./types";

const NUMBER = /^\d+$/;

export function fillAsked(
  slots: Slots,
  draft: Draft,
  said: string,
  patterns: DraftPatterns,
): Record<string, unknown> | null {
  const field = fieldsOf(slots)[draft.asking];
  const reply = said.trim().replace(/[.!]+$/, "");
  if (!field || !reply || reply.endsWith("?")) {
    return null;
  }
  const value = slotValue(field, reply, patterns);
  if (value === null) {
    return null;
  }
  const known = { ...draft.known, [draft.asking]: value };
  if (field.type === "enum" && `${draft.asking}_words` in fieldsOf(slots)) {
    known[`${draft.asking}_words`] = reply;
  }
  return known;
}

export function slotValue(field: Field, reply: string, patterns: DraftPatterns): unknown {
  if (field.type === "number") {
    const amount = reply.match(patterns.amount);
    if (!amount || amount[1] === undefined) {
      return null;
    }
    return Number(amount[1]);
  }
  if (field.type === "enum") {
    const lower = reply.toLowerCase();
    const choice = field.values.find((value) => lower === value);
    if (choice === undefined) {
      return null;
    }
    return choice;
  }
  return null;
}

export function askedField(slots: Slots, fields: Record<string, unknown>): string {
  const names = Object.keys(fieldsOf(slots));
  const missing = names.find((name) => fields[name] === null || fields[name] === undefined);
  if (!missing) {
    return "";
  }
  const base = missing.replace(/_words$/, "");
  if (base !== missing && names.includes(base)) {
    return base;
  }
  return missing;
}

export function stillNeeded(slots: Slots, draft: Draft, texts: DraftTexts): string {
  const field = fieldsOf(slots)[draft.asking];
  const summary = summaryText(slots, draft.known);
  const ask = `${draft.question}${hintFor(field, draft.question, texts)}`;
  if (!summary) {
    return ask;
  }
  return texts.stillNeeded(summary, ask);
}

function summaryText(slots: Slots, known: Record<string, unknown>): string | null {
  if (!slots.summary) {
    return null;
  }
  return slots.summary(known);
}

export function hintFor(field: Field | undefined, question: string, texts: DraftTexts): string {
  if (question.includes(texts.exampleMarker)) {
    return "";
  }
  if (field?.type === "number") {
    return texts.numberHint;
  }
  return "";
}

export function summaryOf(draft: Draft): DraftSummary {
  return { command: draft.command, known: draft.known, asking: draft.asking };
}

export function fieldsOf(slots: Slots): Record<string, Field> {
  if (!slots.fields) {
    return {};
  }
  return slots.fields;
}

export function groundedIn(
  slots: Slots,
  known: Record<string, unknown>,
  fields: Record<string, unknown>,
  said: string,
  patterns: DraftPatterns,
): Record<string, unknown> {
  const out = { ...known };
  for (const [name, value] of Object.entries(fields)) {
    const changed = JSON.stringify(value) !== JSON.stringify(known[name]);
    const given = value !== null && value !== undefined;
    const field = fieldsOf(slots)[name];
    if (given && changed && says(field, value, fields[`${name}_words`], said, patterns)) {
      out[name] = value;
    }
  }
  return out;
}

export function says(
  field: Field | undefined,
  value: unknown,
  words: unknown,
  said: string,
  patterns: DraftPatterns,
): boolean {
  const reply = said.toLowerCase();
  if (!field) {
    return false;
  }
  if (field.type === "number") {
    return numbersIn(reply).includes(Number(value)) || patterns.numberWord.test(reply);
  }
  if (field.type === "enum") {
    const quoted = typeof words === "string" && sharesAWord(words, reply);
    return new RegExp(`\\b${String(value)}\\b`).test(reply) || quoted;
  }
  if (field.type === "string") {
    return sharesAWord(String(value), reply);
  }
  return true;
}

function numbersIn(reply: string): number[] {
  return [...reply.matchAll(/\d+(?:\.\d+)?/g)].map((match) => Number(match[0]));
}

export function sharesAWord(value: string, reply: string): boolean {
  const words = value.toLowerCase().split(/[^\p{L}\p{N}]+/u);
  const said = numbersIn(reply);
  const longWords = words.filter((word) => word.length > 2);
  const numbers = words.filter((word) => NUMBER.test(word)).map(Number);
  if (numbers.some((number) => said.includes(number))) {
    return true;
  }
  return longWords.some((word) => reply.includes(word));
}

export function recent(turns: Turn[], maxTurns: number): Turn[] {
  return turns.slice(-maxTurns);
}

export function latestFromThem(turns: Turn[]): string | undefined {
  const theirs = turns.filter((turn) => turn.from === "them");
  const latest = theirs.at(-1);
  if (!latest) {
    return undefined;
  }
  return latest.text;
}
