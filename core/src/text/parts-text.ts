import { untag } from "./tags";

type StoredPart = { type?: unknown; value?: unknown; emoji?: unknown };

export function partsText(parts: unknown, names: Record<string, string> = {}): string {
  if (!Array.isArray(parts)) {
    return "";
  }
  return parts
    .map((part: StoredPart) => partText(part, names))
    .filter(Boolean)
    .join(" ");
}

function partText(part: StoredPart, names: Record<string, string>): string {
  if ((part.type === "text" || part.type === "link") && typeof part.value === "string") {
    return untag(part.value, names).text;
  }
  if (part.type === "contact") {
    return "[contact card]";
  }
  if (part.type === "pause") {
    return "";
  }
  if (part.type === "reaction" && typeof part.emoji === "string") {
    return `[reacted ${part.emoji}]`;
  }
  if (part.type === "reaction-removed" && typeof part.emoji === "string") {
    return `[took back ${part.emoji}]`;
  }
  if (typeof part.type === "string") {
    return `[${part.type}]`;
  }
  return "";
}
