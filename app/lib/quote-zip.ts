// Server-only: "Download all" links for quote-form uploads. A link names one
// submission's folder in R2 (quotes/<date>/<id>/) and is signed so nobody can
// guess one, and it expires like the single-file links (7 days).
//
// The zip is written uncompressed ("stored"): the uploads are photos, PDFs and
// ZIPs that don't shrink, and it keeps the Worker's CPU time low. Files stream
// from R2 straight into the response, so nothing is held in memory.
import { getObject, type R2Object } from "./r2";

const LINK_DAYS = 7;

async function hmac(message: string): Promise<string> {
  const secret = process.env.R2_SECRET_ACCESS_KEY;
  if (!secret) throw new Error("R2 isn't configured.");
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(`quote-zip:${secret}`),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(message));
  return Array.from(new Uint8Array(sig), (b) => b.toString(16).padStart(2, "0")).join("");
}

/** "3-photo.jpg" → "03-photo.jpg", so files sort in upload order. */
export function paddedName(name: string): string {
  return name.replace(/^(\d+)-/, (_, n: string) => `${n.padStart(2, "0")}-`);
}

/** The submission folder shared by every key, or null if they differ. */
export function submissionFolder(keys: string[]): string | null {
  const folders = new Set(keys.map((k) => k.match(/^quotes\/(\d{4}-\d{2}-\d{2}\/[\w-]+)\//)?.[1] ?? ""));
  const [folder] = folders;
  return folders.size === 1 && folder ? folder : null;
}

export async function zipLink(origin: string, folder: string): Promise<string> {
  const expires = Math.floor(Date.now() / 1000) + LINK_DAYS * 24 * 60 * 60;
  const url = new URL("/api/quote/files", origin);
  url.searchParams.set("f", folder);
  url.searchParams.set("e", String(expires));
  url.searchParams.set("s", await hmac(`${folder}|${expires}`));
  return url.toString();
}

export async function linkValid(folder: string, expires: string, sig: string): Promise<boolean> {
  if (!/^\d{4}-\d{2}-\d{2}\/[\w-]+$/.test(folder) || !/^\d+$/.test(expires)) return false;
  if (Number(expires) < Date.now() / 1000) return false;
  const expected = await hmac(`${folder}|${expires}`);
  // Constant-time compare.
  if (expected.length !== sig.length) return false;
  let diff = 0;
  for (let i = 0; i < expected.length; i++) diff |= expected.charCodeAt(i) ^ sig.charCodeAt(i);
  return diff === 0;
}

// ---- zip writing (store method, data descriptors, no ZIP64: quotes cap at 500 MB) ----

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crcUpdate(crc: number, bytes: Uint8Array): number {
  let c = crc ^ 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function dosDateTime(iso: string): { time: number; date: number } {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime()) || d.getUTCFullYear() < 1980) return { time: 0, date: (1 << 5) | 1 };
  return {
    time: (d.getUTCHours() << 11) | (d.getUTCMinutes() << 5) | (d.getUTCSeconds() >> 1),
    date: ((d.getUTCFullYear() - 1980) << 9) | ((d.getUTCMonth() + 1) << 5) | d.getUTCDate(),
  };
}

type Entry = { file: R2Object; name: Uint8Array; time: number; date: number; offset: number; crc: number };

const FLAGS = 0x0808; // bit 3: sizes/CRC follow the data; bit 11: UTF-8 names

/** Total bytes of the zip, known up front because nothing is compressed. */
export function zipSize(files: { name: string; size: number }[]): number {
  return (
    files.reduce((n, f) => {
      const nameLen = new TextEncoder().encode(f.name).length;
      return n + 30 + nameLen + f.size + 16 + 46 + nameLen;
    }, 0) + 22
  );
}

/** Streams a zip of `files`, each stored under `names[i]`. */
export function zipStream(r2: Parameters<typeof getObject>[0], files: R2Object[], names: string[]): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();

  async function* chunks(): AsyncGenerator<Uint8Array> {
    const entries: Entry[] = [];
    let offset = 0;

    for (let i = 0; i < files.length; i++) {
      const file = files[i];
      const entry: Entry = { file, name: encoder.encode(names[i]), ...dosDateTime(file.lastModified), offset, crc: 0 };

      const header = new DataView(new ArrayBuffer(30));
      header.setUint32(0, 0x04034b50, true);
      header.setUint16(4, 20, true);
      header.setUint16(6, FLAGS, true);
      header.setUint16(8, 0, true); // stored
      header.setUint16(10, entry.time, true);
      header.setUint16(12, entry.date, true);
      header.setUint16(26, entry.name.length, true);
      yield new Uint8Array(header.buffer);
      yield entry.name;
      offset += 30 + entry.name.length;

      const body = (await getObject(r2, file.key)).body;
      let written = 0;
      if (body) {
        const reader = body.getReader();
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          entry.crc = crcUpdate(entry.crc, value);
          written += value.length;
          yield value;
        }
      }
      if (written !== file.size) throw new Error(`Size changed for ${file.key}`);
      offset += written;

      const descriptor = new DataView(new ArrayBuffer(16));
      descriptor.setUint32(0, 0x08074b50, true);
      descriptor.setUint32(4, entry.crc, true);
      descriptor.setUint32(8, written, true);
      descriptor.setUint32(12, written, true);
      yield new Uint8Array(descriptor.buffer);
      offset += 16;
      entries.push(entry);
    }

    const centralStart = offset;
    for (const e of entries) {
      const h = new DataView(new ArrayBuffer(46));
      h.setUint32(0, 0x02014b50, true);
      h.setUint16(4, 20, true);
      h.setUint16(6, 20, true);
      h.setUint16(8, FLAGS, true);
      h.setUint16(10, 0, true);
      h.setUint16(12, e.time, true);
      h.setUint16(14, e.date, true);
      h.setUint32(16, e.crc, true);
      h.setUint32(20, e.file.size, true);
      h.setUint32(24, e.file.size, true);
      h.setUint16(28, e.name.length, true);
      h.setUint32(42, e.offset, true);
      yield new Uint8Array(h.buffer);
      yield e.name;
      offset += 46 + e.name.length;
    }

    const end = new DataView(new ArrayBuffer(22));
    end.setUint32(0, 0x06054b50, true);
    end.setUint16(8, entries.length, true);
    end.setUint16(10, entries.length, true);
    end.setUint32(12, offset - centralStart, true);
    end.setUint32(16, centralStart, true);
    yield new Uint8Array(end.buffer);
  }

  const it = chunks();
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const { done, value } = await it.next();
        if (done) controller.close();
        else controller.enqueue(value);
      } catch (err) {
        controller.error(err);
      }
    },
    async cancel() {
      await it.return(undefined);
    },
  });
}
