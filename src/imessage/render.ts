import { type TaggedText, TagUtils } from "../core/index.js";

export type Rendered = { text: string; mentions?: TaggedText["mentions"] };

export type NicknameSource = { nickname(handle: string): Promise<string | null> };

const NICKNAME_MS = 10 * 60_000;

type Nickname = { at: number; value: string | null };

export class Renderer {
  private readonly nicknames = new Map<string, Nickname>();

  constructor(private readonly source: NicknameSource) {}

  async render(part: { value: string }, isGroup: boolean): Promise<Rendered> {
    const handles = TagUtils.unnamedTags(part.value);
    const nicknames = await Promise.all(handles.map(this.nickname));
    const shared: Record<string, string> = {};
    for (const [index, handle] of handles.entries()) {
      const nickname = nicknames[index];
      if (nickname) {
        shared[handle] = nickname;
      }
    }
    const { text, mentions } = TagUtils.untag(part.value, shared);
    if (isGroup && mentions.length) {
      return { text, mentions };
    }
    return { text };
  }

  private nickname = async (handle: string): Promise<string | null> => {
    const cached = this.nicknames.get(handle);
    if (cached && Date.now() - cached.at < NICKNAME_MS) {
      return cached.value;
    }
    const value = await this.lookUpNickname(handle);
    this.nicknames.set(handle, { at: Date.now(), value });
    return value;
  };

  private async lookUpNickname(handle: string): Promise<string | null> {
    try {
      return await this.source.nickname(handle);
    } catch {
      return null;
    }
  }
}
