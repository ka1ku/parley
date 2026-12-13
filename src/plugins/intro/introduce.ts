import type { Introduced, Part } from "../../core/index.js";

export type Introduction =
  | { kind: "card"; dmLine: string; dmNameLine: string }
  | { kind: "line"; text: string };

type CardIntroduction = Extract<Introduction, { kind: "card" }>;

const CONTACT: Part = { type: "contact" };

export function introduce(parts: Part[], introduction: Introduction, isGroup: boolean): Introduced {
  const introduced = introducedParts(parts, introduction, isGroup);
  return { parts: introduced, introduced: introduced !== parts || parts.some(isContact) };
}

function introducedParts(parts: Part[], introduction: Introduction, isGroup: boolean): Part[] {
  if (parts.some(isContact)) {
    return parts;
  }
  if (introduction.kind === "card") {
    return withCard(parts, introduction, isGroup);
  }
  if (parts.some(mustStandAlone)) {
    return parts;
  }
  return [...parts, { type: "text", value: introduction.text }];
}

function withCard(parts: Part[], introduction: CardIntroduction, isGroup: boolean): Part[] {
  if (isGroup) {
    return groupWithCard(parts);
  }
  const opening = dmOpening(parts, introduction);
  if (parts.some(isReactable)) {
    return [...opening.body, CONTACT, ...opening.line];
  }
  return [CONTACT, ...opening.line, ...opening.body];
}

function groupWithCard(parts: Part[]): Part[] {
  if (parts.some(isReactable)) {
    return [...parts, CONTACT];
  }
  return [CONTACT, ...parts];
}

function dmOpening(parts: Part[], introduction: CardIntroduction) {
  if (!parts.some(asksName)) {
    return { line: [textPart(introduction.dmLine)], body: parts };
  }
  if (!parts.some(isLink)) {
    return { line: [], body: parts };
  }
  const body = parts.filter((part) => !asksName(part));
  return { line: [textPart(introduction.dmNameLine)], body };
}

function textPart(value: string): Part {
  return { type: "text", value };
}

function asksName(part: Part): boolean {
  return part.type === "text" && Boolean(part.asksName);
}

function isLink(part: Part): boolean {
  return part.type === "link";
}

function isContact(part: Part): boolean {
  return part.type === "contact";
}

function isReactable(part: Part): boolean {
  return part.type === "text" && Boolean(part.react);
}

function mustStandAlone(part: Part): boolean {
  return isLink(part) || isReactable(part);
}
