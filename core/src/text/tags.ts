const TAG_OPEN = "";
const TAG_SPLIT = "";
const TAG_CLOSE = "";
const TAG = /([^]+)([^]*)/g;
const MARKS = /[-]/g;

export type TaggedText = {
  text: string;
  mentions: { address: string; start: number; length: number }[];
};

export function displayName(handle: string, names: Record<string, string> = {}) {
  if (names[handle]) {
    return names[handle];
  }
  const us = handle.match(/^\+1(\d{3})(\d{3})(\d{4})$/);
  if (us) {
    return `(${us[1]}) ${us[2]}-${us[3]}`;
  }
  if (handle.includes("@")) {
    return handle.slice(0, handle.indexOf("@"));
  }
  return handle;
}

export function tag(handle: string, names: Record<string, string> = {}) {
  const chosen = names[handle];
  const name = chosen === undefined || chosen === null ? "" : chosen.replace(MARKS, "");
  return `${TAG_OPEN}${handle}${TAG_SPLIT}${name}${TAG_CLOSE}`;
}

export function untag(text: string, names: Record<string, string> = {}): TaggedText {
  const mentions: TaggedText["mentions"] = [];
  let out = "";
  let last = 0;
  for (const match of text.matchAll(TAG)) {
    const { handle, name } = tagParts(match);
    const shown = name || displayName(handle, names);
    out += text.slice(last, match.index) + shown;
    mentions.push({ address: handle, start: out.length - shown.length, length: shown.length });
    last = match.index + match[0].length;
  }
  return { text: out + text.slice(last), mentions };
}

export function nameTags(text: string, names: Record<string, string>) {
  return text.replace(TAG, (whole, handle: string, name: string) =>
    nameTag(whole, handle, name, names),
  );
}

export function unnamedTags(text: string) {
  const handles = new Set<string>();
  for (const match of text.matchAll(TAG)) {
    const { handle, name } = tagParts(match);
    if (!name) {
      handles.add(handle);
    }
  }
  return [...handles];
}

function tagParts(match: RegExpMatchArray) {
  const handle = match[1];
  const name = match[2];
  if (handle === undefined || name === undefined) {
    throw new Error("a tag match is missing its handle or name");
  }
  return { handle, name };
}

function nameTag(whole: string, handle: string, name: string, names: Record<string, string>) {
  if (name) {
    return whole;
  }
  return tag(handle, names);
}
