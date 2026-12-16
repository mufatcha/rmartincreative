// Lists and downloads the files people sent through the quote form (stored in R2
// under quotes/<date>/<submission>/). Reads the R2 keys from .env.local.
//
//   bun scripts/quote-files.ts                 list recent submissions
//   bun scripts/quote-files.ts <id>            download one (id or its first 8 characters)
//   bun scripts/quote-files.ts latest          download the newest
//
// Files land in Downloads/quote-<date>-<id>/.
import { mkdir, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { paddedName } from "../app/lib/quote-zip";
import { getObject, getR2, listObjects, type R2Object } from "../app/lib/r2";

const r2 = getR2();
if (!r2) {
  console.error("R2 isn't configured: set R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY and R2_BUCKET in .env.local.");
  process.exit(1);
}

type Submission = { date: string; id: string; prefix: string; files: R2Object[]; uploaded: Date };

const all = await listObjects(r2, "quotes/");
const byPrefix = new Map<string, Submission>();
for (const obj of all) {
  const [, date, id] = obj.key.split("/");
  if (!date || !id) continue;
  const prefix = `quotes/${date}/${id}/`;
  const sub = byPrefix.get(prefix) ?? { date, id, prefix, files: [], uploaded: new Date(obj.lastModified) };
  sub.files.push(obj);
  const when = new Date(obj.lastModified);
  if (when < sub.uploaded) sub.uploaded = when;
  byPrefix.set(prefix, sub);
}
const submissions = [...byPrefix.values()].sort((a, b) => b.uploaded.getTime() - a.uploaded.getTime());

const mb = (bytes: number) => `${(bytes / 1024 / 1024).toFixed(1)} MB`;
const arg = process.argv[2];

if (!arg) {
  if (!submissions.length) console.log("No quote uploads found.");
  for (const s of submissions.slice(0, 25)) {
    const total = s.files.reduce((n, f) => n + f.size, 0);
    console.log(`${s.uploaded.toLocaleString()}  ${s.id.slice(0, 8)}  ${s.files.length} file(s), ${mb(total)}`);
  }
  process.exit(0);
}

const sub = arg === "latest" ? submissions[0] : submissions.find((s) => s.id.startsWith(arg));
if (!sub) {
  console.error(`No submission matches "${arg}". Run without arguments to list them.`);
  process.exit(1);
}

const dir = join(homedir(), "Downloads", `quote-${sub.date}-${sub.id.slice(0, 8)}`);
await mkdir(dir, { recursive: true });
for (const file of sub.files) {
  const name = paddedName(file.key.slice(sub.prefix.length));
  const res = await getObject(r2, file.key);
  await writeFile(join(dir, name), Buffer.from(await res.arrayBuffer()));
  console.log(`  ${name} (${mb(file.size)})`);
}
console.log(`Saved ${sub.files.length} file(s) to ${dir}`);
