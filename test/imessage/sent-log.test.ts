import assert from "node:assert/strict";
import { chmod, mkdir, mkdtemp, readFile, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import type { SentRecord } from "../../src/core/index.js";
import { FileSentLog } from "../../src/imessage/index.js";

const KAI = "+15550001111";

const SAVED_SENT_LOG = `[{
  "attempt": {
    "row": {
      "id": "out-1",
      "conversationId": "dm:${KAI}",
      "parts": [{ "type": "text", "value": "pay $10.61 to lock in yes" }],
      "attempts": 1
    },
    "destination": { "isGroup": false, "introduced": false, "handles": ["${KAI}"] },
    "parts": [{ "type": "contact" }, { "type": "text", "value": "pay $10.61 to lock in yes" }],
    "introduced": true
  },
  "sent": { "chatId": "any;-;${KAI}", "messageId": "guid-old" }
}]`;
async function logPath(): Promise<string> {
  const folder = await mkdtemp(join(tmpdir(), "parley-sent-log-"));
  return join(folder, "nested", "sent-not-recorded.json");
}

test("the file sent log starts empty and keeps what it saved across instances", async () => {
  const path = await logPath();
  const records = [{ sent: { chatId: "c", messageId: "g" } }] as unknown as SentRecord[];
  assert.deepEqual(await new FileSentLog(path).load(), []);
  await new FileSentLog(path).save(records);
  assert.deepEqual(await new FileSentLog(path).load(), records);
});

test("the file sent log loads a saved file as it was", async () => {
  const path = await logPath();
  await new FileSentLog(path).save([]);
  await writeFile(path, SAVED_SENT_LOG);
  const loaded = await new FileSentLog(path).load();
  assert.deepEqual(loaded, JSON.parse(SAVED_SENT_LOG));
  assert.equal(loaded[0].attempt.row.conversationId, `dm:${KAI}`);
  assert.equal(loaded[0].sent.messageId, "guid-old");
  assert.equal(await readFile(path, "utf8"), SAVED_SENT_LOG);
});

async function modeOf(path: string): Promise<number> {
  return (await stat(path)).mode & 0o777;
}

test("the file sent log is readable only by its owner", async () => {
  const path = await logPath();
  await new FileSentLog(path).save([]);
  assert.equal(await modeOf(dirname(path)), 0o700);
  assert.equal(await modeOf(path), 0o600);
});

test("saving tightens a sent log and folder left open by an older version", async () => {
  const path = await logPath();
  await mkdir(dirname(path), { recursive: true, mode: 0o755 });
  await writeFile(path, "[]", { mode: 0o644 });
  await chmod(dirname(path), 0o755);
  await chmod(path, 0o644);
  await new FileSentLog(path).save([]);
  assert.equal(await modeOf(dirname(path)), 0o700);
  assert.equal(await modeOf(path), 0o600);
});
