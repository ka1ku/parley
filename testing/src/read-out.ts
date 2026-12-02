import { untag, type Part, type SendInput } from "@parley/core";

export function readOut(input: SendInput): string {
  return readParts(input.parts);
}

export function readParts(parts: Part[]): string {
  return parts.filter(isSeen).map(partText).join(" | ");
}

export function firstOf<T>(items: T[], what: string): T {
  const [first] = items;
  if (first === undefined) {
    throw new Error(`no ${what}`);
  }
  return first;
}

function isSeen(part: Part): boolean {
  return part.type !== "pause";
}

function partText(part: Part): string {
  if ("value" in part) {
    return untag(part.value).text;
  }
  return `[${part.type}]`;
}
