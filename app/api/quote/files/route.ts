import { linkValid, paddedName, zipSize, zipStream } from "../../../lib/quote-zip";
import { getR2, listObjects } from "../../../lib/r2";

// "Download all" from the quote email: streams one submission's uploads as a zip.
// The link is signed and expires after 7 days (see app/lib/quote-zip.ts).
export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const folder = params.get("f") ?? "";
  if (!(await linkValid(folder, params.get("e") ?? "", params.get("s") ?? ""))) {
    return new Response("This download link is invalid or has expired.", { status: 403 });
  }

  const r2 = getR2();
  if (!r2) return new Response("File storage isn't set up.", { status: 503 });

  const prefix = `quotes/${folder}/`;
  // Keys look like quotes/<date>/<id>/<n>-<name>: keep the upload order.
  const files = (await listObjects(r2, prefix)).sort(
    (a, b) => parseInt(a.key.slice(prefix.length), 10) - parseInt(b.key.slice(prefix.length), 10)
  );
  if (!files.length) return new Response("These files are no longer available.", { status: 404 });

  const names = files.map((f) => paddedName(f.key.slice(prefix.length)));
  const [date, id] = folder.split("/");
  const zipName = `quote-${date}-${id.slice(0, 8)}.zip`;

  return new Response(zipStream(r2, files, names), {
    headers: {
      "content-type": "application/zip",
      "content-length": String(zipSize(files.map((f, i) => ({ name: names[i], size: f.size })))),
      "content-disposition": `attachment; filename="${zipName}"`,
      "cache-control": "private, no-store",
    },
  });
}
