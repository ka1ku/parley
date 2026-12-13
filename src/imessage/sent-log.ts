import { chmod, mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { SingleFlight, type SentLog, type SentRecord } from "../core/index.js";

const PRIVATE_FOLDER = 0o700;
const PRIVATE_FILE = 0o600;

export class FileSentLog implements SentLog {
  private latest: SentRecord[] = [];

  private readonly writeLatest = async () => {
    const snapshot = JSON.stringify(this.latest);
    const folder = dirname(this.path);
    await mkdir(folder, { recursive: true, mode: PRIVATE_FOLDER });
    await chmod(folder, PRIVATE_FOLDER);
    const temporary = `${this.path}.tmp`;
    await writeFile(temporary, snapshot, { mode: PRIVATE_FILE });
    await chmod(temporary, PRIVATE_FILE);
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
