import assert from "node:assert/strict";
import { chmod, mkdir, mkdtemp, readFile, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import type { SentRecord } from "@parley/core";
import { FileSentLog } from "../src/index";

const KAI = "+15550001111";

const OLD_SENT_LOG = `[{
  "attempt": {
    "row": {
      "id": "out-1",
      "conversation_id": "dm:${KAI}",
      "direction": "out",
      "parts": [{ "type": "text", "value": "pay $10.61 to lock in yes" }],
      "status": "sending",
      "idempotency_key": "game:g1:charge:0",
      "attempts": 1,
      "not_before": "2026-11-30T10:02:00+00:00",
      "provider_message_id": null,
      "last_error": null,
      "sender_handle": null,
      "sent_at": null,
      "created_at": "2026-11-30T10:00:00+00:00"
    },
    "conversation": {
      "is_group": false,
      "card_sent": false,
      "participants": [{ "handle": "${KAI}" }],
      "provider_chats": null
    },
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

test("the file sent log loads a file written before Parley as it was", async () => {
  const path = await logPath();
  await new FileSentLog(path).save([]);
  await writeFile(path, OLD_SENT_LOG);
  const loaded = await new FileSentLog(path).load();
  assert.deepEqual(loaded, JSON.parse(OLD_SENT_LOG));
  assert.equal(loaded[0].attempt.row.conversation_id, `dm:${KAI}`);
  assert.equal(loaded[0].sent.messageId, "guid-old");
  assert.equal(await readFile(path, "utf8"), OLD_SENT_LOG);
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
