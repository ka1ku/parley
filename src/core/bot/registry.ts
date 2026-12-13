import type { ActionHandler, Context, Middleware } from "../chat/context.js";
import type { Command } from "../commands/command.js";

export type RegistryTexts = { groupOnly: string; startInGroup: string };

export class Registry<X extends object = object> {
  readonly actions = new Map<string, ActionHandler>();
  readonly middleware: Middleware[] = [];
  private readonly appCommands: Command<unknown, X>[] = [];
  private readonly pluginCommands: Command<unknown, X>[] = [];
  private readonly notes: string[] = [];

  constructor(private readonly texts: RegistryTexts) {}

  addCommand(cmd: Command<unknown, X>) {
    this.appCommands.push(cmd);
  }

  addPluginCommand(cmd: Command<unknown, X>) {
    this.pluginCommands.push(cmd);
  }

  addNote(line: string) {
    this.notes.push(line);
  }

  allNotes(): readonly string[] {
    return this.notes;
  }

  all(): Command<unknown, X>[] {
    return [...this.appCommands, ...this.pluginCommands];
  }

  named(name: string): Command<unknown, X> | undefined {
    return this.all().find((candidate) => candidate.name === name);
  }

  run = async (
    group: Context,
    here: Context,
    cmd: Command<unknown, X>,
    args: unknown,
  ): Promise<unknown> => {
    const instead = await this.insteadOf(group, cmd, args);
    if (instead) {
      return this.run(group, here, instead, {});
    }
    const refusal = this.wrongPlace(here, cmd);
    if (refusal) {
      return here.reply(refusal);
    }
    if (!cmd.groupOnly) {
      return cmd.run(here, args);
    }
    if (!group.isGroup) {
      return group.reply(this.texts.groupOnly);
    }
    return cmd.run(group, args);
  };

  wrongPlace = (here: Context, cmd: Command<unknown, X>): string | null => {
    if (cmd.saidInGroup && !here.isGroup) {
      return this.texts.startInGroup;
    }
    return null;
  };

  private async insteadOf(
    group: Context,
    cmd: Command<unknown, X>,
    args: unknown,
  ): Promise<Command<unknown, X> | null> {
    if (!cmd.insteadWhen) {
      return null;
    }
    const name = await cmd.insteadWhen(group, args);
    if (name === null) {
      return null;
    }
    const other = this.named(name);
    if (!other) {
      return null;
    }
    return other;
  }
}
