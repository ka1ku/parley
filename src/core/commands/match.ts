import type { Trigger } from "../utils/trigger.js";
import type { Command, CommandCore, Input } from "./command.js";

export type ExactMatch<X extends object> = { command: Command<unknown, X>; args: unknown };

export function firstMatch<X extends object>(
  commands: Command<unknown, X>[],
  bare: string,
  input: Input,
): ExactMatch<X> | null {
  for (const candidate of commands) {
    const args = candidate.parse(bare, input);
    if (args !== null) {
      return { command: candidate, args };
    }
  }
  return null;
}

export function parsesExactly<X extends object>(
  commands: Command<unknown, X>[],
  bare: string,
  input: Input,
) {
  for (const candidate of commands) {
    const args = candidate.parse(bare, input);
    if (args !== null && args !== "usage") {
      return true;
    }
  }
  return false;
}

export function usageReplyOf(cmd: CommandCore<unknown>, trigger: Trigger) {
  if (cmd.usageReply !== undefined) {
    return cmd.usageReply;
  }
  if (cmd.usage !== undefined) {
    return `try: ${trigger.word} ${cmd.usage}`;
  }
  return `try: ${trigger.word} ${cmd.name}`;
}
