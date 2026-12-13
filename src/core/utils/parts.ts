import { TagUtils } from "./tags.js";

export type TextEffect = "confetti" | "fireworks" | "balloons";

export type TextPart = {
  type: "text";
  value: string;
  react?: true;
  effect?: TextEffect;
  asksName?: true;
  repliesToPrevious?: true;
};

export type Part =
  | TextPart
  | { type: "link"; value: string }
  | { type: "contact" }
  | { type: "pause"; ms: number };

type StoredPart = { type?: unknown; value?: unknown; emoji?: unknown };

export class PartUtils {
  static pause(ms: number): Part {
    return { type: "pause", ms };
  }

  static withLink(text: string, link: string): Part[] {
    return [
      { type: "text", value: text },
      { type: "link", value: link },
    ];
  }

  static textParts(values: string[]): Part[] {
    return values.map(PartUtils.toTextPart);
  }

  static partsText(parts: unknown, names: Record<string, string> = {}): string {
    if (!Array.isArray(parts)) {
      return "";
    }
    return parts
      .map((part: StoredPart) => PartUtils.partText(part, names))
      .filter(Boolean)
      .join(" ");
  }

  private static toTextPart(value: string): Part {
    return { type: "text", value };
  }

  private static partText(part: StoredPart, names: Record<string, string>): string {
    if ((part.type === "text" || part.type === "link") && typeof part.value === "string") {
      return TagUtils.untag(part.value, names).text;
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
}
