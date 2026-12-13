export type Mention = { address: string; text: string };

export class MentionUtils {
  static withoutMentions(rest: string, mentions: Mention[]) {
    let out = rest;
    for (const mention of mentions) {
      if (!mention.text) {
        continue;
      }
      const at = out.indexOf(mention.text);
      if (at < 0) {
        continue;
      }
      const start = at > 0 && out[at - 1] === "@" ? at - 1 : at;
      out = out.slice(0, start) + out.slice(at + mention.text.length);
    }
    return out.replace(/\s+/g, " ").trim();
  }
}
