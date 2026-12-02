import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { SingleFlight, type SentLog, type SentRecord } from "@parley/core";

export class FileSentLog implements SentLog {
  private latest: SentRecord[] = [];

  private readonly writeLatest = async () => {
    const snapshot = JSON.stringify(this.latest);
    await mkdir(dirname(this.path), { recursive: true });
    const temporary = `${this.path}.tmp`;
    await writeFile(temporary, snapshot);
    await rename(temporary, this.path);
  };

  private readonly writes = new SingleFlight(this.writeLatest);

  constructor(private readonly path: string) {}

  async load(): Promise<SentRecord[]> {
    try {
      return JSON.parse(await readFile(this.path, "utf8")) as SentRecord[];
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") {
        return [];
      }
      throw error;
    }
  }

  async save(records: SentRecord[]): Promise<void> {
    this.latest = records;
    await this.writes.run();
  }
}
