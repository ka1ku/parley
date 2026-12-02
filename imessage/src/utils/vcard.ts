import { chmod, mkdir, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

export type Card = { name: string; phone: string | null; email: string | null };

export type ContactCardOptions = { photo: string | URL; dir?: string };

const PRODID = "PRODID:-//Apple Inc.//iPhone OS 26.3.1//EN";
const DEFAULT_CARD_FILE_NAME = "contact";
const DEFAULT_CARD_DIR = join(tmpdir(), "parley");
const PRIVATE_FOLDER = 0o700;
const PRIVATE_FILE = 0o600;

export class VCardUtils {
  static vcard(card: Card, photoJpeg?: Uint8Array): string {
    const lines = [
      "BEGIN:VCARD",
      "VERSION:3.0",
      PRODID,
      `N:;${card.name};;;`,
      `FN:${card.name}`,
    ];
    if (card.email) {
      lines.push(`EMAIL;type=INTERNET;type=pref:${card.email}`);
    }
    if (card.phone) {
      lines.push(`TEL;type=CELL;type=VOICE;type=pref:${card.phone}`);
    }
    if (photoJpeg) {
      lines.push(VCardUtils.fold(`PHOTO;ENCODING=b;TYPE=JPEG:${VCardUtils.base64(photoJpeg)}`));
    }
    lines.push("END:VCARD");
    return `${lines.join("\r\n")}\r\n`;
  }

  static async writeContactCard(
    card: Card,
    { photo, dir = DEFAULT_CARD_DIR }: ContactCardOptions,
  ): Promise<string> {
    await mkdir(dir, { recursive: true, mode: PRIVATE_FOLDER });
    const file = join(dir, `${VCardUtils.cardFileName(card.name)}.vcf`);
    const text = VCardUtils.vcard(card, await readFile(photo));
    await writeFile(file, text, { mode: PRIVATE_FILE });
    await chmod(file, PRIVATE_FILE);
    return file;
  }

  private static base64(bytes: Uint8Array): string {
    return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString("base64");
  }

  private static fold(line: string): string {
    const continuations = line.slice(75).match(/.{1,74}/g);
    if (continuations === null) {
      return line.slice(0, 75);
    }
    return [line.slice(0, 75), ...continuations].join("\r\n ");
  }

  private static cardFileName(name: string): string {
    const safe = name.replace(/[^\w -]/g, "");
    if (!safe) {
      return DEFAULT_CARD_FILE_NAME;
    }
    return safe;
  }
}
