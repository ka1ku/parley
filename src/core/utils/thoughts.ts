import type { Trigger } from "./trigger.js";

const SENTENCE_BREAK = /(?<=[\p{L}\p{N})'"][.?!]+)\s+/u;
const ABBREVIATION = /\b(?:vs|st|mr|mrs|ms|dr|jr|sr|etc|e\.g|i\.e)\.$/i;
const FINAL_PERIOD = /(?<!\.)\.$/;

export class ThoughtUtils {
  static thoughtsOf(text: string, trigger: Trigger): string[] {
    const thoughts: string[] = [];
    for (const sentence of text.trim().split(SENTENCE_BREAK)) {
      const last = thoughts.at(-1);
      if (last !== undefined && ThoughtUtils.continues(last, sentence, trigger)) {
        thoughts[thoughts.length - 1] = `${last} ${sentence}`;
        continue;
      }
      thoughts.push(sentence);
    }
    return thoughts.filter(Boolean).map(ThoughtUtils.withoutFinalPeriod);
  }

  private static continues(last: string, sentence: string, trigger: Trigger): boolean {
    return ABBREVIATION.test(last) || trigger.startsWith(sentence);
  }

  private static withoutFinalPeriod(thought: string): string {
    return thought.replace(FINAL_PERIOD, "");
  }
}
