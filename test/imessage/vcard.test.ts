import assert from "node:assert/strict";
import { mkdtemp, readFile, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { test } from "node:test";
import { VCardUtils } from "../../src/imessage/index.js";

const CARD = { name: "Parley Bot", phone: "+15550009999", email: null };
const PHOTO_BYTES = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);
const BIG_PHOTO_SIZE = 20_000;

const EXPECTED_VCARD = [
  "BEGIN:VCARD",
  "VERSION:3.0",
  "PRODID:-//Apple Inc.//iPhone OS 26.3.1//EN",
  "N:;Mushy;;;",
  "FN:Mushy",
  "EMAIL;type=INTERNET;type=pref:bot@example.com",
  "TEL;type=CELL;type=VOICE;type=pref:+19415550000",
  "END:VCARD",
  "",
].join("\r\n");

async function photoFile(bytes = PHOTO_BYTES): Promise<string> {
  const folder = await mkdtemp(join(tmpdir(), "parley-photo-"));
  const photo = join(folder, "photo.jpg");
  await writeFile(photo, bytes);
  return photo;
}

function bigPhoto(): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(BIG_PHOTO_SIZE);
  for (let index = 0; index < bytes.length; index++) {
    bytes[index] = (index * 31) % 256;
  }
  bytes.set(PHOTO_BYTES.slice(0, 4));
  return bytes;
}

function isFoldedLine(line: string, index: number, all: string[]) {
  return line.length === 75 || index === all.length - 1;
}

async function writtenCard() {
  const photo = await photoFile(bigPhoto());
  const path = await VCardUtils.writeContactCard(CARD, { photo, dir: dirname(photo) });
  return readFile(path, "utf8");
}

test("a vcard embeds the photo bytes it is given as base64", () => {
  const text = VCardUtils.vcard(CARD, PHOTO_BYTES);
  assert.match(text, /\r\nPHOTO;ENCODING=b;TYPE=JPEG:\/9j\/4AECAw==\r\nEND:VCARD\r\n$/);
});

test("writeContactCard writes the card with the given photo into the given folder", async () => {
  const photo = await photoFile();
  const dir = join(dirname(photo), "cards");
  const path = await VCardUtils.writeContactCard(CARD, { photo, dir });
  assert.equal(path, join(dir, "Parley Bot.vcf"));
  assert.equal(await readFile(path, "utf8"), VCardUtils.vcard(CARD, PHOTO_BYTES));
});

test("writeContactCard names a card without a usable name contact.vcf", async () => {
  const photo = await photoFile();
  const unnamed = { ...CARD, name: "🍄" };
  const path = await VCardUtils.writeContactCard(unnamed, { photo, dir: dirname(photo) });
  assert.equal(basename(path), "contact.vcf");
});

test("the card carries Mushy's name, number and email", () => {
  const text = VCardUtils.vcard({ name: "Mushy", phone: "+19415550000", email: "bot@example.com" });
  assert.equal(text, EXPECTED_VCARD);
});

test("the written card embeds the photo, folded like an iPhone export", async () => {
  const text = await writtenCard();

  assert.match(text, /\r\nPHOTO;ENCODING=b;TYPE=JPEG:\/9j\//);
  assert.ok(text.length < 50_000, `card is ${text.length} bytes`);
  const lines = text.split("\r\n");
  assert.ok(lines.every((line) => line.length <= 75));
  assert.ok(lines.filter((line) => line.startsWith(" ")).every(isFoldedLine));
  assert.ok(!text.includes("EMAIL"));
});

test("the written card is readable only by its owner", async () => {
  const photo = await photoFile();
  const dir = join(dirname(photo), "private");
  const path = await VCardUtils.writeContactCard(CARD, { photo, dir });
  assert.equal((await stat(path)).mode & 0o777, 0o600);
  assert.equal((await stat(dirname(path))).mode & 0o777, 0o700);
});
