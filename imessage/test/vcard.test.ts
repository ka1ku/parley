import assert from "node:assert/strict";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { test } from "node:test";
import { vcard, writeContactCard } from "../src/index";

const CARD = { name: "Parley Bot", phone: "+15550009999", email: null };
const PHOTO_BYTES = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);

async function photoFile(): Promise<string> {
  const folder = await mkdtemp(join(tmpdir(), "parley-photo-"));
  const photo = join(folder, "photo.jpg");
  await writeFile(photo, PHOTO_BYTES);
  return photo;
}

test("a vcard embeds the photo bytes it is given as base64", () => {
  const text = vcard(CARD, PHOTO_BYTES);
  assert.match(text, /\r\nPHOTO;ENCODING=b;TYPE=JPEG:\/9j\/4AECAw==\r\nEND:VCARD\r\n$/);
});

test("writeContactCard writes the card with the given photo into the given folder", async () => {
  const photo = await photoFile();
  const dir = join(dirname(photo), "cards");
  const path = await writeContactCard(CARD, { photo, dir });
  assert.equal(path, join(dir, "Parley Bot.vcf"));
  assert.equal(await readFile(path, "utf8"), vcard(CARD, PHOTO_BYTES));
});

test("writeContactCard names a card without a usable name contact.vcf", async () => {
  const photo = await photoFile();
  const path = await writeContactCard({ ...CARD, name: "🍄" }, { photo, dir: dirname(photo) });
  assert.equal(basename(path), "contact.vcf");
});
