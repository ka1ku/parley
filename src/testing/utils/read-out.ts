import { TagUtils, type Part, type SendInput } from "../../core/index.js";

export class ReadOutUtils {
  static readOut(input: SendInput): string {
    return ReadOutUtils.readParts(input.parts);
  }

  static readParts(parts: Part[]): string {
    return parts.filter(ReadOutUtils.isSeen).map(ReadOutUtils.partText).join(" | ");
  }

  private static isSeen(part: Part): boolean {
    return part.type !== "pause";
  }

  private static partText(part: Part): string {
    if ("value" in part) {
      return TagUtils.untag(part.value).text;
    }
    return `[${part.type}]`;
  }
}
