export type CoreTexts = {
  notUnderstood: string[];
  groupOnly: string;
  startInGroup: string;
};

export const DEFAULT_TEXTS: CoreTexts = {
  notUnderstood: ["sorry, i didn't get that"],
  groupOnly: "that only works in a group chat",
  startInGroup: "start that in the group chat",
};
