// Server-only: the onboarding pages' database (Cloudflare D1, binding ONBOARDING_DB
// in wrangler.jsonc; tables in migrations/). On Cloudflare the binding comes from
// the Worker; under `next dev`, getCloudflareContext({ async: true }) starts a local
// D1 through wrangler (stored in .wrangler/state).
import { getCloudflareContext } from "@opennextjs/cloudflare";
import { hasAnswer } from "./progress";
import type {
  ActivityEvent,
  AdminPortalState,
  AnswerValue,
  ClientSummary,
  FieldType,
  Item,
  ItemKind,
  Message,
  Feedback,
  Note,
  PlanItem,
  PlanStage,
  PortalFile,
  Review,
  ReviewStatus,
  PortalState,
  Section,
  TaskState,
  Viewer,
} from "./types";
import { cleanLink, embedUrl, isLinkType, plainLinks } from "./links";
import { FIELD_TYPES, ITEM_KINDS, PLAN_STAGES, UPLOAD_CATEGORIES, isUploadCategory } from "./types";

// The parts of the D1 API used here (avoids depending on @cloudflare/workers-types).
type D1Statement = {
  bind(...values: unknown[]): D1Statement;
  all<T = Record<string, unknown>>(): Promise<{ results: T[] }>;
  first<T = Record<string, unknown>>(): Promise<T | null>;
  run(): Promise<{ meta: { last_row_id: number; changes: number } }>;
};
export type D1 = { prepare(sql: string): D1Statement; batch(statements: D1Statement[]): Promise<unknown[]> };

export async function getDb(): Promise<D1 | null> {
  try {
    const { env } = await getCloudflareContext({ async: true });
    return (env as unknown as { ONBOARDING_DB?: D1 }).ONBOARDING_DB ?? null;
  } catch (err) {
    console.error("Onboarding database unavailable", err);
    return null;
  }
}

export type ClientRow = {
  id: number;
  slug: string;
  name: string;
  email: string;
  intro: string;
  test_url: string;
  live_url: string;
  /** JSON: when the client last opened each view of their page ("*": first visit). */
  views_seen: string;
  created_at: number;
  invited_at: number | null;
  last_seen_at: number | null;
  client_read_at: number | null;
  admin_read_at: number | null;
  plan_seen_at: number | null;
  changed_at: number;
  archived: number;
};

type ItemRow = {
  id: number;
  section_id: number;
  kind: string;
  title: string;
  help: string;
  field_type: string;
  options_json: string;
  sort: number;
  created_at: number;
};

type FileRow = {
  id: number;
  item_id: number | null;
  category: string | null;
  uploaded_by: string;
  r2_key: string;
  name: string;
  size: number;
  type: string;
  created_at: number;
  review_id: number | null;
  note: string;
};

const now = () => Date.now();

function parseJson<T>(text: string, fallback: T): T {
  try {
    return JSON.parse(text) as T;
  } catch {
    return fallback;
  }
}

/** Lowercase name plus a random suffix: "Chris Melby" → "chrismelby-7x42k". */
export function makeSlug(name: string): string {
  const base =
    name
      .normalize("NFKD")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "")
      .slice(0, 24) || "client";
  const alphabet = "abcdefghijkmnpqrstuvwxyz23456789"; // no look-alikes (l, 1, o, 0)
  const bytes = crypto.getRandomValues(new Uint8Array(5));
  const suffix = Array.from(bytes, (b) => alphabet[b % alphabet.length]).join("");
  return `${base}-${suffix}`;
}

export const fileUrl = (slug: string, fileId: number) => `/api/start/${slug}/files/${fileId}`;

// ── Reading ────────────────────────────────────────────────────────────────

export async function getClientBySlug(db: D1, slug: string): Promise<ClientRow | null> {
  if (!/^[a-z0-9-]{3,64}$/.test(slug)) return null;
  return db.prepare("SELECT * FROM clients WHERE slug = ?").bind(slug).first<ClientRow>();
}

function toItem(row: ItemRow): Item {
  return {
    id: row.id,
    sectionId: row.section_id,
    kind: row.kind as ItemKind,
    title: row.title,
    help: row.help,
    fieldType: row.field_type as FieldType,
    options: parseJson<string[]>(row.options_json, []),
    sort: row.sort,
    createdAt: row.created_at,
  };
}

function toFile(slug: string, row: FileRow): PortalFile {
  return {
    id: row.id,
    itemId: row.item_id,
    category: isUploadCategory(row.category) ? row.category : null,
    name: row.name,
    size: row.size,
    type: row.type,
    uploadedBy: row.uploaded_by as Viewer,
    createdAt: row.created_at,
    url: fileUrl(slug, row.id),
  };
}

export async function loadState(db: D1, client: ClientRow, viewer: Viewer): Promise<PortalState> {
  const id = client.id;
  const [sections, items, responses, tasks, files, messages, plan, notes, reviews, reviewFiles, comments, decisions] = await Promise.all([
    db.prepare("SELECT id, title, sort FROM sections WHERE client_id = ? AND archived = 0 ORDER BY sort, id").bind(id).all<Section>(),
    db
      .prepare(
        `SELECT i.id, i.section_id, i.kind, i.title, i.help, i.field_type, i.options_json, i.sort, i.created_at
         FROM items i JOIN sections s ON s.id = i.section_id
         WHERE i.client_id = ? AND i.archived = 0 AND s.archived = 0 ORDER BY i.sort, i.id`
      )
      .bind(id)
      .all<ItemRow>(),
    db.prepare("SELECT item_id, value_json, updated_at FROM responses WHERE client_id = ?").bind(id).all<{ item_id: number; value_json: string; updated_at: number }>(),
    db.prepare("SELECT item_id, done, done_by, updated_at FROM task_status WHERE client_id = ?").bind(id).all<{ item_id: number; done: number; done_by: string; updated_at: number }>(),
    // Shared-for-review files are loaded separately (reviewFiles below).
    db.prepare("SELECT * FROM files WHERE client_id = ? AND deleted = 0 AND review_id IS NULL ORDER BY created_at").bind(id).all<FileRow>(),
    db.prepare("SELECT id, sender, body, created_at FROM messages WHERE client_id = ? ORDER BY created_at, id").bind(id).all<{ id: number; sender: string; body: string; created_at: number }>(),
    db
      .prepare("SELECT id, stage, title, detail, sort, created_at, updated_at, removed_at FROM plan_items WHERE client_id = ? ORDER BY sort, id")
      .bind(id)
      .all<{ id: number; stage: string; title: string; detail: string; sort: number; created_at: number; updated_at: number; removed_at: number | null }>(),
    db
      .prepare(
        "SELECT id, title, body, note_date, created_at, updated_at, acknowledged_at FROM notes WHERE client_id = ? AND archived = 0 ORDER BY note_date DESC, id DESC"
      )
      .bind(id)
      .all<{ id: number; title: string; body: string; note_date: string; created_at: number; updated_at: number; acknowledged_at: number | null }>(),
    db
      .prepare("SELECT id, title, note, needs_approval, created_at FROM reviews WHERE client_id = ? AND archived = 0 ORDER BY created_at DESC, id DESC")
      .bind(id)
      .all<{ id: number; title: string; note: string; needs_approval: number; created_at: number }>(),
    db.prepare("SELECT * FROM files WHERE client_id = ? AND deleted = 0 AND review_id IS NOT NULL ORDER BY created_at, id").bind(id).all<FileRow>(),
    db
      .prepare("SELECT id, review_id, version_id, author, body, pin_x, pin_y, resolved, created_at FROM review_comments WHERE client_id = ? ORDER BY created_at, id")
      .bind(id)
      .all<{ id: number; review_id: number; version_id: number; author: string; body: string; pin_x: number | null; pin_y: number | null; resolved: number; created_at: number }>(),
    db
      .prepare("SELECT id, review_id, version_id, decision, name, note, created_at FROM review_decisions WHERE client_id = ? ORDER BY created_at, id")
      .bind(id)
      .all<{ id: number; review_id: number; version_id: number; decision: string; name: string; note: string; created_at: number }>(),
  ]);

  const feedbackCount =
    (await db.prepare("SELECT COUNT(*) AS n FROM feedback WHERE client_id = ?").bind(id).first<{ n: number }>())?.n ?? 0;
  const readAt = (viewer === "client" ? client.client_read_at : client.admin_read_at) ?? 0;
  const msgs: Message[] = messages.results.map((m) => ({ id: m.id, sender: m.sender as Viewer, body: m.body, createdAt: m.created_at }));

  return {
    version: client.changed_at,
    client: { slug: client.slug, name: client.name, intro: client.intro, email: client.email, testUrl: client.test_url ?? "", liveUrl: client.live_url ?? "" },
    sections: sections.results,
    items: items.results.map(toItem),
    responses: Object.fromEntries(
      responses.results.map((r) => [r.item_id, { value: parseJson<AnswerValue>(r.value_json, ""), updatedAt: r.updated_at }])
    ),
    tasks: Object.fromEntries(
      tasks.results.map((t): [number, TaskState] => [t.item_id, { done: t.done === 1, doneBy: t.done_by as Viewer, updatedAt: t.updated_at }])
    ),
    files: files.results.map((f) => toFile(client.slug, f)),
    messages: msgs,
    unread: msgs.filter((m) => m.sender !== viewer && m.createdAt > readAt).length,
    plan: plan.results.map(
      (p): PlanItem => ({
        id: p.id,
        stage: p.stage as PlanStage,
        title: p.title,
        detail: p.detail,
        sort: p.sort,
        createdAt: p.created_at,
        updatedAt: p.updated_at,
        removedAt: p.removed_at,
      })
    ),
    planSeenAt: client.plan_seen_at,
    viewsSeen: parseJson<Record<string, number>>(client.views_seen ?? "{}", {}),
    feedbackCount,
    notes: notes.results.map(
      (n): Note => ({
        id: n.id,
        title: n.title,
        body: n.body,
        date: n.note_date,
        createdAt: n.created_at,
        updatedAt: n.updated_at,
        acknowledgedAt: n.acknowledged_at,
      })
    ),
    reviews: reviews.results
      .map((r): Review => {
        const versions = reviewFiles.results
          .filter((f) => f.review_id === r.id)
          .map((f, i) => {
            const link = isLinkType(f.type) ? f.r2_key : null;
            return {
              id: f.id,
              number: i + 1,
              name: f.name,
              size: f.size,
              type: f.type,
              note: f.note,
              createdAt: f.created_at,
              url: fileUrl(client.slug, f.id),
              link,
              embed: link ? embedUrl(link, f.type) : null,
            };
          });
        const reviewDecisions = decisions.results
          .filter((d) => d.review_id === r.id)
          .map((d) => ({ id: d.id, versionId: d.version_id, decision: d.decision as "approved" | "changes", name: d.name, note: d.note, createdAt: d.created_at }));
        const latest = versions[versions.length - 1];
        const lastDecision = latest ? [...reviewDecisions].reverse().find((d) => d.versionId === latest.id) : undefined;
        const status: ReviewStatus = !r.needs_approval ? "shared" : lastDecision?.decision === "approved" ? "approved" : lastDecision ? "changes" : "waiting";
        return {
          id: r.id,
          title: r.title,
          note: r.note,
          needsApproval: r.needs_approval === 1,
          createdAt: r.created_at,
          versions,
          comments: comments.results
            .filter((c) => c.review_id === r.id)
            .map((c) => ({
              id: c.id,
              versionId: c.version_id,
              author: c.author as Viewer,
              body: c.body,
              pinX: c.pin_x,
              pinY: c.pin_y,
              resolved: c.resolved === 1,
              createdAt: c.created_at,
            })),
          decisions: reviewDecisions,
          status,
        };
      })
      .filter((r) => r.versions.length > 0),
  };
}

export async function loadAdminState(db: D1, client: ClientRow): Promise<AdminPortalState> {
  const [state, events, unshared, feedback] = await Promise.all([
    loadState(db, client, "admin"),
    db
      .prepare("SELECT id, actor, type, summary, created_at FROM events WHERE client_id = ? ORDER BY created_at DESC, id DESC LIMIT 60")
      .bind(client.id)
      .all<{ id: number; actor: string; type: string; summary: string; created_at: number }>(),
    pendingEvents(db, client.id, "admin", SHARE_TYPES),
    db
      .prepare("SELECT id, rating, body, created_at FROM feedback WHERE client_id = ? ORDER BY created_at DESC, id DESC")
      .bind(client.id)
      .all<{ id: number; rating: number | null; body: string; created_at: number }>(),
  ]);
  return {
    ...state,
    admin: {
      email: client.email,
      archived: client.archived === 1,
      createdAt: client.created_at,
      invitedAt: client.invited_at,
      unshared: latestPerItem(sinceLastVisit(unshared.results, client)).map((e) => e.summary),
      lastSeenAt: client.last_seen_at,
      feedback: feedback.results.map((f): Feedback => ({ id: f.id, rating: f.rating, body: f.body, createdAt: f.created_at })),
      events: events.results.map(
        (e): ActivityEvent => ({ id: e.id, actor: e.actor as Viewer, type: e.type, summary: e.summary, createdAt: e.created_at })
      ),
    },
  };
}

/** Every client with progress and unread counts. A fixed seven queries however
 *  many clients there are (the free plan allows 50 per request). */
export async function listClients(db: D1): Promise<ClientSummary[]> {
  const [clients, items, responses, tasks, files, unread, last] = await Promise.all([
    db.prepare("SELECT * FROM clients ORDER BY archived, created_at DESC").all<ClientRow>(),
    db
      .prepare(
        `SELECT i.id, i.client_id, i.kind FROM items i JOIN sections s ON s.id = i.section_id
         WHERE i.archived = 0 AND s.archived = 0 AND i.kind != 'note'`
      )
      .all<{ id: number; client_id: number; kind: string }>(),
    db.prepare("SELECT item_id, value_json FROM responses").all<{ item_id: number; value_json: string }>(),
    db.prepare("SELECT item_id FROM task_status WHERE done = 1").all<{ item_id: number }>(),
    db.prepare("SELECT DISTINCT item_id FROM files WHERE deleted = 0 AND item_id IS NOT NULL").all<{ item_id: number }>(),
    db
      .prepare(
        `SELECT m.client_id, COUNT(*) AS n FROM messages m JOIN clients c ON c.id = m.client_id
         WHERE m.sender = 'client' AND m.created_at > COALESCE(c.admin_read_at, 0) GROUP BY m.client_id`
      )
      .all<{ client_id: number; n: number }>(),
    db.prepare("SELECT client_id, MAX(created_at) AS t FROM events WHERE actor = 'client' GROUP BY client_id").all<{ client_id: number; t: number }>(),
  ]);

  const answered = new Set(responses.results.filter((r) => hasAnswer(parseJson<AnswerValue>(r.value_json, ""))).map((r) => r.item_id));
  const ticked = new Set(tasks.results.map((t) => t.item_id));
  const uploaded = new Set(files.results.map((f) => f.item_id));
  const unreadBy = new Map(unread.results.map((u) => [u.client_id, u.n]));
  const lastBy = new Map(last.results.map((l) => [l.client_id, l.t]));

  return clients.results.map((c) => {
    const mine = items.results.filter((i) => i.client_id === c.id);
    const done = mine.filter((i) =>
      i.kind === "question" ? answered.has(i.id) : i.kind === "task" ? ticked.has(i.id) : i.kind === "upload" ? uploaded.has(i.id) : false
    ).length;
    return {
      slug: c.slug,
      name: c.name,
      email: c.email,
      archived: c.archived === 1,
      createdAt: c.created_at,
      lastSeenAt: c.last_seen_at,
      done,
      total: mine.length,
      unread: unreadBy.get(c.id) ?? 0,
      lastActivity: lastBy.get(c.id) ?? null,
    };
  });
}

/** Marks the client's page as changed so open pages reload it on their next poll. */
export async function bumpChanged(db: D1, clientId: number) {
  await db.prepare("UPDATE clients SET changed_at = ? WHERE id = ?").bind(now(), clientId).run();
}

// ── Events ─────────────────────────────────────────────────────────────────

/** Records activity for the notification emails. Repeated autosaves of the same
 *  answer refresh one pending event instead of adding one per keystroke. */
async function recordEvent(
  db: D1,
  clientId: number,
  e: { actor: Viewer; type: string; refId?: number | null; summary: string; notified?: boolean }
) {
  const t = now();
  if (e.type === "answer" || e.type === "task") {
    const res = await db
      .prepare(
        "UPDATE events SET created_at = ?, summary = ? WHERE client_id = ? AND actor = ? AND type = ? AND ref_id = ? AND notified_at IS NULL"
      )
      .bind(t, e.summary, clientId, e.actor, e.type, e.refId ?? null)
      .run();
    if (res.meta.changes > 0) return;
  }
  await db
    .prepare("INSERT INTO events (client_id, actor, type, ref_id, summary, created_at, notified_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
    .bind(clientId, e.actor, e.type, e.refId ?? null, e.summary, t, e.notified ? t : null)
    .run();
}

// ── Client actions ─────────────────────────────────────────────────────────

async function getItem(db: D1, clientId: number, itemId: number) {
  return db
    .prepare("SELECT id, section_id, kind, title, help, field_type, options_json, sort, created_at FROM items WHERE id = ? AND client_id = ? AND archived = 0")
    .bind(itemId, clientId)
    .first<ItemRow>();
}

/** At most one write a minute, though the page polls every 10 seconds. */
export async function touchSeen(db: D1, client: ClientRow) {
  const t = now();
  if (client.last_seen_at && t - client.last_seen_at < 60_000) return;
  // The first visit is the baseline for "new" in views the client hasn't opened yet.
  await db
    .prepare(
      `UPDATE clients SET last_seen_at = ?1,
         views_seen = CASE WHEN json_extract(views_seen, '$."*"') IS NULL THEN json_set(views_seen, '$."*"', ?1) ELSE views_seen END
       WHERE id = ?2`
    )
    .bind(t, client.id)
    .run();
}

/** Onboarding feedback from the client. Ryan gets it in his next digest email. */
export async function addFeedback(db: D1, client: ClientRow, input: { rating?: unknown; body?: unknown }) {
  const r = Number(input.rating);
  const rating = Number.isInteger(r) && r >= 1 && r <= 5 ? r : null;
  const body = str(input.body, 5000);
  if (rating === null && !body) return { error: "Pick a star rating or write a few words first." };
  const res = await db
    .prepare("INSERT INTO feedback (client_id, rating, body, created_at) VALUES (?, ?, ?, ?)")
    .bind(client.id, rating, body, now())
    .run();
  const stars = rating ? `${"★".repeat(rating)}${"☆".repeat(5 - rating)} ` : "";
  const quote = body ? `“${body.length > 300 ? `${body.slice(0, 300)}…` : body}”` : "";
  await recordEvent(db, client.id, { actor: "client", type: "feedback", refId: res.meta.last_row_id, summary: `Onboarding feedback: ${stars}${quote}`.trim() });
  return { ok: true };
}

/** The client opened a view of their page (the menu's green counts start over). */
export async function markViewSeen(db: D1, client: ClientRow, view: unknown) {
  const key = String(view ?? "");
  if (!/^(files|uploads|feedback|section-\d{1,9})$/.test(key)) return { error: "Unknown view." };
  const row = await db
    .prepare(`UPDATE clients SET views_seen = json_set(views_seen, '$."${key}"', ?) WHERE id = ? RETURNING views_seen`)
    .bind(now(), client.id)
    .first<{ views_seen: string }>();
  return { ok: true, viewsSeen: parseJson<Record<string, number>>(row?.views_seen ?? "{}", {}) };
}

export async function markRead(db: D1, client: ClientRow, viewer: Viewer) {
  const column = viewer === "client" ? "client_read_at" : "admin_read_at";
  await db.prepare(`UPDATE clients SET ${column} = ? WHERE id = ?`).bind(now(), client.id).run();
}

/** Keeps an answer to the shape its field expects, and a sensible size. */
function cleanAnswer(item: ItemRow, value: unknown): AnswerValue | null {
  if (item.field_type === "checkboxes") {
    if (!Array.isArray(value)) return null;
    const options = parseJson<string[]>(item.options_json, []);
    return value.map(String).filter((v) => options.includes(v));
  }
  if (typeof value !== "string") return null;
  return value.slice(0, 20000);
}

export async function saveAnswer(db: D1, client: ClientRow, itemId: number, value: unknown, by: Viewer = "client") {
  const item = await getItem(db, client.id, itemId);
  if (!item || item.kind !== "question") return { error: "That question no longer exists." };
  const clean = cleanAnswer(item, value);
  if (clean === null) return { error: "Invalid answer." };
  await db
    .prepare(
      `INSERT INTO responses (item_id, client_id, value_json, updated_at) VALUES (?, ?, ?, ?)
       ON CONFLICT(item_id) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at`
    )
    .bind(item.id, client.id, JSON.stringify(clean), now())
    .run();
  await recordEvent(db, client.id, { actor: by, type: "answer", refId: item.id, summary: `Answered “${plainLinks(item.title)}”` });
  return { ok: true };
}

export async function setTask(db: D1, client: ClientRow, itemId: number, done: boolean, by: Viewer) {
  const item = await getItem(db, client.id, itemId);
  if (!item || item.kind !== "task") return { error: "That task no longer exists." };
  await db
    .prepare(
      `INSERT INTO task_status (item_id, client_id, done, done_by, updated_at) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(item_id) DO UPDATE SET done = excluded.done, done_by = excluded.done_by, updated_at = excluded.updated_at`
    )
    .bind(item.id, client.id, done ? 1 : 0, by, now())
    .run();
  await recordEvent(db, client.id, {
    actor: by,
    type: "task",
    refId: item.id,
    summary: `${done ? "Checked off" : "Unchecked"} “${plainLinks(item.title)}”`,
    // Ryan ticking his own checklist isn't news to the client.
    notified: by === "admin",
  });
  return { ok: true };
}

export async function addFile(
  db: D1,
  client: ClientRow,
  f: { itemId: number | null; category?: unknown; key: string; name: string; size: number; type: string },
  by: Viewer = "client"
) {
  if (!f.key.startsWith(`clients/${client.slug}/`) || f.key.includes("..")) return { error: "Invalid file." };
  const category = f.itemId === null && isUploadCategory(f.category) ? f.category : null;
  let title: string = UPLOAD_CATEGORIES.find((c) => c.key === (category ?? "misc"))!.title;
  if (f.itemId !== null) {
    const item = await getItem(db, client.id, f.itemId);
    if (!item || item.kind !== "upload") return { error: "That request no longer exists." };
    title = plainLinks(item.title);
  }
  const res = await db
    .prepare("INSERT INTO files (client_id, item_id, category, uploaded_by, r2_key, name, size, type, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)")
    .bind(client.id, f.itemId, category, by, f.key, f.name.slice(0, 200), Math.max(0, Math.round(f.size)), f.type.slice(0, 100), now())
    .run();
  const id = res.meta.last_row_id;
  await recordEvent(db, client.id, { actor: by, type: "file", refId: id, summary: `Uploaded ${f.name} (${title})` });
  return { ok: true, id };
}

export async function deleteFile(db: D1, client: ClientRow, fileId: number, by: Viewer = "client") {
  const file = await db.prepare("SELECT name FROM files WHERE id = ? AND client_id = ? AND deleted = 0").bind(fileId, client.id).first<{ name: string }>();
  if (!file) return { error: "That file was already removed." };
  await db.prepare("UPDATE files SET deleted = 1 WHERE id = ?").bind(fileId).run();
  // Not emailed: removing a file is housekeeping.
  await recordEvent(db, client.id, { actor: by, type: "file_removed", refId: fileId, summary: `Removed ${file.name}`, notified: true });
  return { ok: true };
}

export async function getFile(db: D1, client: ClientRow, fileId: number) {
  return db.prepare("SELECT * FROM files WHERE id = ? AND client_id = ? AND deleted = 0").bind(fileId, client.id).first<FileRow>();
}

export async function addMessage(db: D1, client: ClientRow, sender: Viewer, body: string) {
  const text = body.trim().slice(0, 5000);
  if (!text) return { error: "Message is empty." };
  const t = now();
  const res = await db.prepare("INSERT INTO messages (client_id, sender, body, created_at) VALUES (?, ?, ?, ?)").bind(client.id, sender, text, t).run();
  // The sender has obviously read the thread up to here.
  await markRead(db, client, sender);
  await recordEvent(db, client.id, {
    actor: sender,
    type: "message",
    refId: res.meta.last_row_id,
    summary: text.length > 140 ? `${text.slice(0, 140)}…` : text,
    // Client messages are emailed to Ryan right away by the route, not the digest.
    notified: sender === "client",
  });
  return { ok: true, id: res.meta.last_row_id, text };
}

export const validEmail = (email: string) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email);

/** The client adds (or changes) the address their notifications go to, for
 *  clients Ryan started without one. */
export async function setClientEmail(db: D1, client: ClientRow, email: unknown) {
  const clean = typeof email === "string" ? email.trim().slice(0, 200) : "";
  if (!validEmail(clean)) return { error: "That doesn't look like an email address." };
  if (clean.toLowerCase() === client.email.toLowerCase()) return { ok: true };
  await db.prepare("UPDATE clients SET email = ? WHERE id = ?").bind(clean, client.id).run();
  await recordEvent(db, client.id, {
    actor: "client",
    type: "contact",
    summary: client.email ? `Changed their email to ${clean}` : `Added their email: ${clean}`,
  });
  return { ok: true };
}

// ── Admin actions ──────────────────────────────────────────────────────────

const str = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");

export async function createClient(db: D1, name: string, email: string) {
  const cleanName = str(name, 120);
  if (!cleanName) return { error: "Add a name." };
  for (let attempt = 0; attempt < 5; attempt++) {
    const slug = makeSlug(cleanName);
    const exists = await db.prepare("SELECT 1 FROM clients WHERE slug = ?").bind(slug).first();
    if (exists) continue;
    await db
      .prepare("INSERT INTO clients (slug, name, email, intro, created_at) VALUES (?, ?, ?, '', ?)")
      .bind(slug, cleanName, str(email, 200), now())
      .run();
    return { ok: true, slug };
  }
  return { error: "Couldn't make a unique link. Try again." };
}

export async function updateClient(
  db: D1,
  client: ClientRow,
  patch: { name?: unknown; email?: unknown; intro?: unknown; testUrl?: unknown; liveUrl?: unknown; archived?: unknown }
) {
  await db
    .prepare("UPDATE clients SET name = ?, email = ?, intro = ?, test_url = ?, live_url = ?, archived = ? WHERE id = ?")
    .bind(
      patch.name !== undefined ? str(patch.name, 120) || client.name : client.name,
      patch.email !== undefined ? str(patch.email, 200) : client.email,
      patch.intro !== undefined ? str(patch.intro, 5000) : client.intro,
      patch.testUrl !== undefined ? str(patch.testUrl, 500) : client.test_url,
      patch.liveUrl !== undefined ? str(patch.liveUrl, 500) : client.live_url,
      patch.archived !== undefined ? (patch.archived ? 1 : 0) : client.archived,
      client.id
    )
    .run();
  return { ok: true };
}

export async function markInvited(db: D1, client: ClientRow) {
  await db.prepare("UPDATE clients SET invited_at = ? WHERE id = ?").bind(now(), client.id).run();
}

async function nextSort(db: D1, table: "sections" | "items", column: string, id: number) {
  const row = await db.prepare(`SELECT COALESCE(MAX(sort), 0) + 10 AS s FROM ${table} WHERE ${column} = ?`).bind(id).first<{ s: number }>();
  return row?.s ?? 10;
}

export async function addSection(db: D1, client: ClientRow, title: unknown) {
  const t = str(title, 120);
  if (!t) return { error: "Add a section title." };
  const res = await db
    .prepare("INSERT INTO sections (client_id, title, sort) VALUES (?, ?, ?)")
    .bind(client.id, t, await nextSort(db, "sections", "client_id", client.id))
    .run();
  return { ok: true, id: res.meta.last_row_id };
}

export async function updateSection(db: D1, client: ClientRow, id: number, patch: { title?: unknown; archived?: unknown }) {
  if (patch.title !== undefined) {
    const t = str(patch.title, 120);
    if (!t) return { error: "Add a section title." };
    await db.prepare("UPDATE sections SET title = ? WHERE id = ? AND client_id = ?").bind(t, id, client.id).run();
  }
  if (patch.archived) await db.prepare("UPDATE sections SET archived = 1 WHERE id = ? AND client_id = ?").bind(id, client.id).run();
  return { ok: true };
}

/** Swaps a section or item with its neighbour (dir -1 = up, 1 = down). */
export async function move(db: D1, client: ClientRow, table: "sections" | "items", id: number, dir: number) {
  const scope = table === "items" ? "section_id" : "client_id";
  const row = await db.prepare(`SELECT id, sort, ${scope} AS scope FROM ${table} WHERE id = ? AND client_id = ?`).bind(id, client.id).first<{ id: number; sort: number; scope: number }>();
  if (!row) return { error: "Not found." };
  const siblings = await db
    .prepare(`SELECT id, sort FROM ${table} WHERE ${scope} = ? AND client_id = ? AND archived = 0 ORDER BY sort, id`)
    .bind(row.scope, client.id)
    .all<{ id: number; sort: number }>();
  const list = siblings.results;
  const i = list.findIndex((s) => s.id === id);
  const j = i + (dir < 0 ? -1 : 1);
  if (i < 0 || j < 0 || j >= list.length) return { ok: true };
  [list[i], list[j]] = [list[j], list[i]];
  await db.batch(list.map((s, k) => db.prepare(`UPDATE ${table} SET sort = ? WHERE id = ?`).bind((k + 1) * 10, s.id)));
  return { ok: true };
}

type ItemInput = { sectionId?: unknown; kind?: unknown; title?: unknown; help?: unknown; fieldType?: unknown; options?: unknown };

function cleanItem(input: ItemInput) {
  const kind = (ITEM_KINDS as readonly string[]).includes(String(input.kind)) ? (String(input.kind) as ItemKind) : "question";
  const fieldType = (FIELD_TYPES as readonly string[]).includes(String(input.fieldType)) ? (String(input.fieldType) as FieldType) : "text";
  const options = Array.isArray(input.options)
    ? [...new Set(input.options.map((o) => str(o, 200)).filter(Boolean))].slice(0, 50)
    : [];
  return { kind, title: str(input.title, 300), help: str(input.help, 2000), fieldType, options };
}

export async function addItem(db: D1, client: ClientRow, input: ItemInput) {
  const sectionId = Number(input.sectionId);
  const section = await db.prepare("SELECT id FROM sections WHERE id = ? AND client_id = ? AND archived = 0").bind(sectionId, client.id).first();
  if (!section) return { error: "Pick a section." };
  const item = cleanItem(input);
  if (!item.title && !(item.kind === "note" && item.help)) return { error: "Add a title." };
  const res = await db
    .prepare(
      "INSERT INTO items (client_id, section_id, kind, title, help, field_type, options_json, sort, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)"
    )
    .bind(client.id, sectionId, item.kind, item.title, item.help, item.fieldType, JSON.stringify(item.options), await nextSort(db, "items", "section_id", sectionId), now())
    .run();
  if (item.kind !== "note") {
    const label = item.kind === "upload" ? "File request" : item.kind === "task" ? "New task" : "New question";
    await recordEvent(db, client.id, { actor: "admin", type: "request", refId: res.meta.last_row_id, summary: `${label}: ${plainLinks(item.title)}` });
  }
  return { ok: true, id: res.meta.last_row_id };
}

export async function updateItem(db: D1, client: ClientRow, id: number, input: ItemInput & { archived?: unknown }) {
  const existing = await getItem(db, client.id, id);
  if (!existing) return { error: "Not found." };
  if (input.archived) {
    await db.prepare("UPDATE items SET archived = 1 WHERE id = ?").bind(id).run();
    await dropUnshared(db, client.id, ["request"], id);
    return { ok: true };
  }
  const item = cleanItem({ kind: existing.kind, fieldType: existing.field_type, ...input });
  if (!item.title && !(item.kind === "note" && item.help)) return { error: "Add a title." };
  let sectionId = existing.section_id;
  if (input.sectionId !== undefined && Number(input.sectionId) !== sectionId) {
    const section = await db.prepare("SELECT id FROM sections WHERE id = ? AND client_id = ? AND archived = 0").bind(Number(input.sectionId), client.id).first();
    if (section) sectionId = Number(input.sectionId);
  }
  await db
    .prepare("UPDATE items SET section_id = ?, kind = ?, title = ?, help = ?, field_type = ?, options_json = ? WHERE id = ?")
    .bind(sectionId, item.kind, item.title, item.help, item.fieldType, JSON.stringify(item.options), id)
    .run();
  return { ok: true };
}

/** Adds sections and items in one go (the starter template). Creating them
 *  doesn't count as "new requests": the invite email introduces the page. */
export async function addTemplate(
  db: D1,
  client: ClientRow,
  template: { title: string; items: (ItemInput & { title: string })[] }[]
) {
  let sort = await nextSort(db, "sections", "client_id", client.id);
  for (const section of template) {
    const res = await db.prepare("INSERT INTO sections (client_id, title, sort) VALUES (?, ?, ?)").bind(client.id, section.title, sort).run();
    sort += 10;
    const sectionId = res.meta.last_row_id;
    await db.batch(
      section.items.map((raw, k) => {
        const item = cleanItem(raw);
        return db
          .prepare(
            "INSERT INTO items (client_id, section_id, kind, title, help, field_type, options_json, sort, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)"
          )
          .bind(client.id, sectionId, item.kind, item.title, item.help, item.fieldType, JSON.stringify(item.options), (k + 1) * 10, now());
      })
    );
  }
  return { ok: true };
}

// ── Project plan ───────────────────────────────────────────────────────────

/** The client opened the plan: later changes get New / Updated / Removed labels. */
export async function markPlanSeen(db: D1, client: ClientRow) {
  await db.prepare("UPDATE clients SET plan_seen_at = ? WHERE id = ?").bind(now(), client.id).run();
}

const cleanStage = (v: unknown): PlanStage => ((PLAN_STAGES as readonly string[]).includes(String(v)) ? (String(v) as PlanStage) : "next");

async function nextPlanSort(db: D1, clientId: number, stage: PlanStage) {
  const row = await db
    .prepare("SELECT COALESCE(MAX(sort), 0) + 10 AS s FROM plan_items WHERE client_id = ? AND stage = ?")
    .bind(clientId, stage)
    .first<{ s: number }>();
  return row?.s ?? 10;
}

export async function addPlanItem(db: D1, client: ClientRow, input: { stage?: unknown; title?: unknown; detail?: unknown }) {
  const title = str(input.title, 200);
  if (!title) return { error: "Add a title." };
  const stage = cleanStage(input.stage);
  const t = now();
  const res = await db
    .prepare("INSERT INTO plan_items (client_id, stage, title, detail, sort, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
    .bind(client.id, stage, title, str(input.detail, 2000), await nextPlanSort(db, client.id, stage), t, t)
    .run();
  await recordEvent(db, client.id, { actor: "admin", type: "plan", refId: res.meta.last_row_id, summary: `Added to the plan: ${title}` });
  return { ok: true, id: res.meta.last_row_id };
}

const STAGE_CHANGE: Record<PlanStage, string> = {
  now: "Now working on",
  next: "Moved to up next",
  feature: "Now a planned feature",
  done: "Finished",
};

export async function updatePlanItem(
  db: D1,
  client: ClientRow,
  id: number,
  input: { stage?: unknown; title?: unknown; detail?: unknown; removed?: unknown }
) {
  const row = await db
    .prepare("SELECT stage, title, detail, removed_at FROM plan_items WHERE id = ? AND client_id = ?")
    .bind(id, client.id)
    .first<{ stage: string; title: string; detail: string; removed_at: number | null }>();
  if (!row) return { error: "Not found." };
  const t = now();

  if (input.removed !== undefined) {
    const removed = Boolean(input.removed);
    if (removed === (row.removed_at !== null)) return { ok: true };
    await db.prepare("UPDATE plan_items SET removed_at = ?, updated_at = ? WHERE id = ?").bind(removed ? t : null, t, id).run();
    await recordEvent(db, client.id, {
      actor: "admin",
      type: "plan",
      refId: id,
      summary: removed ? `Removed from the plan: ${row.title}` : `Back on the plan: ${row.title}`,
    });
    return { ok: true };
  }

  const title = input.title !== undefined ? str(input.title, 200) : row.title;
  if (!title) return { error: "Add a title." };
  const detail = input.detail !== undefined ? str(input.detail, 2000) : row.detail;
  const stage = input.stage !== undefined ? cleanStage(input.stage) : (row.stage as PlanStage);
  if (title === row.title && detail === row.detail && stage === row.stage) return { ok: true };

  const sort = stage !== row.stage ? await nextPlanSort(db, client.id, stage) : null;
  await db
    .prepare("UPDATE plan_items SET stage = ?, title = ?, detail = ?, sort = COALESCE(?, sort), updated_at = ? WHERE id = ?")
    .bind(stage, title, detail, sort, t, id)
    .run();
  if (stage !== row.stage) {
    await recordEvent(db, client.id, { actor: "admin", type: "plan", refId: id, summary: `${STAGE_CHANGE[stage]}: ${title}` });
  } else {
    // Wording tweaks get an "Updated" label on the page but aren't worth an email.
    await recordEvent(db, client.id, { actor: "admin", type: "plan_edit", refId: id, summary: `Updated on the plan: ${title}`, notified: true });
  }
  return { ok: true };
}

export async function movePlanItem(db: D1, client: ClientRow, id: number, dir: number) {
  const row = await db.prepare("SELECT stage FROM plan_items WHERE id = ? AND client_id = ?").bind(id, client.id).first<{ stage: string }>();
  if (!row) return { error: "Not found." };
  const list = (
    await db
      .prepare("SELECT id FROM plan_items WHERE client_id = ? AND stage = ? AND removed_at IS NULL ORDER BY sort, id")
      .bind(client.id, row.stage)
      .all<{ id: number }>()
  ).results;
  const i = list.findIndex((p) => p.id === id);
  const j = i + (dir < 0 ? -1 : 1);
  if (i < 0 || j < 0 || j >= list.length) return { ok: true };
  [list[i], list[j]] = [list[j], list[i]];
  await db.batch(list.map((p, k) => db.prepare("UPDATE plan_items SET sort = ? WHERE id = ?").bind((k + 1) * 10, p.id)));
  return { ok: true };
}

// ── Notes ──────────────────────────────────────────────────────────────────

const cleanDate = (v: unknown) => {
  const s = typeof v === "string" ? v.trim() : "";
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : new Date().toISOString().slice(0, 10);
};

export async function addNote(db: D1, client: ClientRow, input: { title?: unknown; body?: unknown; date?: unknown }) {
  const title = str(input.title, 200);
  const body = str(input.body, 50000);
  if (!title) return { error: "Add a title." };
  if (!body) return { error: "Write the note." };
  const t = now();
  const res = await db
    .prepare("INSERT INTO notes (client_id, title, body, note_date, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)")
    .bind(client.id, title, body, cleanDate(input.date), t, t)
    .run();
  await recordEvent(db, client.id, { actor: "admin", type: "note", refId: res.meta.last_row_id, summary: `New note: ${title}` });
  return { ok: true, id: res.meta.last_row_id };
}

export async function updateNote(
  db: D1,
  client: ClientRow,
  id: number,
  input: { title?: unknown; body?: unknown; date?: unknown; archived?: unknown }
) {
  const row = await db
    .prepare("SELECT title, body, note_date, acknowledged_at FROM notes WHERE id = ? AND client_id = ? AND archived = 0")
    .bind(id, client.id)
    .first<{ title: string; body: string; note_date: string; acknowledged_at: number | null }>();
  if (!row) return { error: "Not found." };
  if (input.archived) {
    await db.prepare("UPDATE notes SET archived = 1 WHERE id = ?").bind(id).run();
    await dropUnshared(db, client.id, ["note"], id);
    return { ok: true };
  }
  const title = input.title !== undefined ? str(input.title, 200) : row.title;
  const body = input.body !== undefined ? str(input.body, 50000) : row.body;
  if (!title || !body) return { error: "A note needs a title and some text." };
  const date = input.date !== undefined ? cleanDate(input.date) : row.note_date;
  const changed = title !== row.title || body !== row.body;
  // Only a change to the words asks the client to read it again (the date alone doesn't).
  await db
    .prepare("UPDATE notes SET title = ?, body = ?, note_date = ?, updated_at = CASE WHEN ? THEN ? ELSE updated_at END WHERE id = ?")
    .bind(title, body, date, changed ? 1 : 0, now(), id)
    .run();
  if (changed) {
    await recordEvent(db, client.id, {
      actor: "admin",
      type: "note",
      refId: id,
      // Unread so far: it's still the same "new note" to them.
      summary: row.acknowledged_at ? `Updated note: ${title}` : `New note: ${title}`,
    });
  }
  return { ok: true };
}

export async function acknowledgeNote(db: D1, client: ClientRow, id: number) {
  const row = await db.prepare("SELECT title FROM notes WHERE id = ? AND client_id = ? AND archived = 0").bind(id, client.id).first<{ title: string }>();
  if (!row) return { error: "That note was removed." };
  await db.prepare("UPDATE notes SET acknowledged_at = ? WHERE id = ?").bind(now(), id).run();
  await recordEvent(db, client.id, { actor: "client", type: "note_ack", refId: id, summary: `Read the note “${row.title}”` });
  return { ok: true };
}

/** Something Ryan deleted before sharing it: drop it from the "Share updates" list. */
async function dropUnshared(db: D1, clientId: number, types: string[], refId: number) {
  await db
    .prepare(
      `UPDATE events SET notified_at = ? WHERE client_id = ? AND actor = 'admin' AND ref_id = ? AND notified_at IS NULL AND type IN (${types.map(() => "?").join(", ")})`
    )
    .bind(now(), clientId, refId, ...types)
    .run();
}

// ── Shared files for review ────────────────────────────────────────────────

type UploadedFile = { key?: unknown; name?: unknown; size?: unknown; type?: unknown };

function cleanUpload(client: ClientRow, f: UploadedFile | undefined) {
  const key = typeof f?.key === "string" ? f.key : "";
  if (!key.startsWith(`clients/${client.slug}/`) || key.includes("..")) return null;
  return {
    key,
    name: str(f?.name, 200) || "file",
    size: Math.max(0, Math.round(Number(f?.size) || 0)),
    type: str(f?.type, 100),
  };
}

async function getReview(db: D1, client: ClientRow, id: number) {
  return db
    .prepare("SELECT id, title, needs_approval FROM reviews WHERE id = ? AND client_id = ? AND archived = 0")
    .bind(id, client.id)
    .first<{ id: number; title: string; needs_approval: number }>();
}

/** A version of a shared file must belong to it (and to this client). */
async function getVersion(db: D1, client: ClientRow, reviewId: number, versionId: number) {
  return db
    .prepare("SELECT id FROM files WHERE id = ? AND review_id = ? AND client_id = ? AND deleted = 0")
    .bind(versionId, reviewId, client.id)
    .first<{ id: number }>();
}

type CleanFile = { key: string; name: string; size: number; type: string };

/** The new version: an uploaded file, or a pasted link / embed code. */
function versionFrom(client: ClientRow, input: { file?: UploadedFile; link?: unknown }): CleanFile | { error: string } {
  if (typeof input.link === "string" && input.link.trim()) {
    const link = cleanLink(input.link);
    return "error" in link ? link : { key: link.url, name: link.name, size: 0, type: link.type };
  }
  return cleanUpload(client, input.file) ?? { error: "Upload a file or paste a link first." };
}

async function insertVersion(db: D1, client: ClientRow, reviewId: number, file: CleanFile, note: string) {
  const res = await db
    .prepare("INSERT INTO files (client_id, item_id, uploaded_by, r2_key, name, size, type, created_at, review_id, note) VALUES (?, NULL, 'admin', ?, ?, ?, ?, ?, ?, ?)")
    .bind(client.id, file.key, file.name, file.size, file.type, now(), reviewId, note)
    .run();
  return res.meta.last_row_id;
}

export async function addReview(
  db: D1,
  client: ClientRow,
  input: { title?: unknown; note?: unknown; needsApproval?: unknown; file?: UploadedFile; link?: unknown }
) {
  const title = str(input.title, 200);
  if (!title) return { error: "Add a title." };
  const file = versionFrom(client, input);
  if ("error" in file) return file;
  const needsApproval = Boolean(input.needsApproval);
  const res = await db
    .prepare("INSERT INTO reviews (client_id, title, note, needs_approval, created_at) VALUES (?, ?, ?, ?, ?)")
    .bind(client.id, title, str(input.note, 5000), needsApproval ? 1 : 0, now())
    .run();
  const reviewId = res.meta.last_row_id;
  await insertVersion(db, client, reviewId, file, "");
  await recordEvent(db, client.id, {
    actor: "admin",
    type: "review",
    refId: reviewId,
    summary: needsApproval ? `For your approval: ${title}` : `New file: ${title}`,
  });
  return { ok: true, id: reviewId };
}

export async function addReviewVersion(db: D1, client: ClientRow, input: { id?: unknown; note?: unknown; file?: UploadedFile; link?: unknown }) {
  const review = await getReview(db, client, Number(input.id));
  if (!review) return { error: "That file was removed." };
  const file = versionFrom(client, input);
  if ("error" in file) return file;
  await insertVersion(db, client, review.id, file, str(input.note, 2000));
  const count = await db.prepare("SELECT COUNT(*) AS n FROM files WHERE review_id = ? AND deleted = 0").bind(review.id).first<{ n: number }>();
  await recordEvent(db, client.id, {
    actor: "admin",
    type: "review",
    refId: review.id,
    summary: `New version (v${count?.n ?? 2}): ${review.title}${review.needs_approval ? ", ready for your approval" : ""}`,
  });
  return { ok: true };
}

export async function updateReview(
  db: D1,
  client: ClientRow,
  id: number,
  input: { title?: unknown; note?: unknown; needsApproval?: unknown; archived?: unknown }
) {
  const review = await getReview(db, client, id);
  if (!review) return { error: "Not found." };
  if (input.archived) {
    await db.prepare("UPDATE reviews SET archived = 1 WHERE id = ?").bind(id).run();
    await dropUnshared(db, client.id, ["review", "review_reply"], id);
    return { ok: true };
  }
  const row = await db.prepare("SELECT title, note, needs_approval FROM reviews WHERE id = ?").bind(id).first<{ title: string; note: string; needs_approval: number }>();
  const title = input.title !== undefined ? str(input.title, 200) : row!.title;
  if (!title) return { error: "Add a title." };
  await db
    .prepare("UPDATE reviews SET title = ?, note = ?, needs_approval = ? WHERE id = ?")
    .bind(
      title,
      input.note !== undefined ? str(input.note, 5000) : row!.note,
      input.needsApproval !== undefined ? (input.needsApproval ? 1 : 0) : row!.needs_approval,
      id
    )
    .run();
  return { ok: true };
}

export async function addReviewComment(
  db: D1,
  client: ClientRow,
  by: Viewer,
  input: { reviewId?: unknown; versionId?: unknown; body?: unknown; pinX?: unknown; pinY?: unknown }
) {
  const review = await getReview(db, client, Number(input.reviewId));
  if (!review) return { error: "That file was removed." };
  const version = await getVersion(db, client, review.id, Number(input.versionId));
  if (!version) return { error: "That version was removed." };
  const body = str(input.body, 5000);
  if (!body) return { error: "Write a comment." };
  const pin = (v: unknown) => {
    const n = Number(v);
    return v === null || v === undefined || v === "" || !Number.isFinite(n) ? null : Math.min(1, Math.max(0, n));
  };
  const pinX = pin(input.pinX);
  const pinY = pinX === null ? null : pin(input.pinY);
  const res = await db
    .prepare("INSERT INTO review_comments (review_id, version_id, client_id, author, body, pin_x, pin_y, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
    .bind(review.id, version.id, client.id, by, body, pinX, pinX === null ? null : pinY, now())
    .run();
  const short = body.length > 120 ? `${body.slice(0, 120)}…` : body;
  await recordEvent(db, client.id, {
    actor: by,
    type: by === "client" ? "review_comment" : "review_reply",
    refId: review.id,
    summary: `${by === "client" ? "Commented on" : "Replied on"} “${review.title}”: ${short}`,
    // A client's comment is emailed to Ryan right away (by the route).
    notified: by === "client",
  });
  return { ok: true, id: res.meta.last_row_id, title: review.title, body };
}

export async function resolveReviewComment(db: D1, client: ClientRow, id: number, resolved: boolean) {
  await db.prepare("UPDATE review_comments SET resolved = ? WHERE id = ? AND client_id = ?").bind(resolved ? 1 : 0, id, client.id).run();
  return { ok: true };
}

export async function decideReview(
  db: D1,
  client: ClientRow,
  input: { reviewId?: unknown; versionId?: unknown; decision?: unknown; name?: unknown; note?: unknown }
) {
  const review = await getReview(db, client, Number(input.reviewId));
  if (!review) return { error: "That file was removed." };
  if (!review.needs_approval) return { error: "This file doesn't need approval." };
  const latest = await db
    .prepare("SELECT id FROM files WHERE review_id = ? AND deleted = 0 ORDER BY created_at DESC, id DESC LIMIT 1")
    .bind(review.id)
    .first<{ id: number }>();
  if (!latest || latest.id !== Number(input.versionId)) return { error: "There's a newer version. Reload the page to see it." };
  const decision = input.decision === "approved" ? "approved" : input.decision === "changes" ? "changes" : null;
  if (!decision) return { error: "Invalid request." };
  const name = str(input.name, 120);
  const note = str(input.note, 5000);
  if (decision === "approved" && name.length < 2) return { error: "Type your name to approve." };
  if (decision === "changes" && !note) return { error: "Tell me what you'd like changed." };
  await db
    .prepare("INSERT INTO review_decisions (review_id, version_id, client_id, decision, name, note, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
    .bind(review.id, latest.id, client.id, decision, name, note, now())
    .run();
  await recordEvent(db, client.id, {
    actor: "client",
    type: "review_decision",
    refId: review.id,
    summary: decision === "approved" ? `Approved “${review.title}” (signed: ${name})` : `Asked for changes to “${review.title}”`,
    notified: true,
  });
  return { ok: true, decision: decision as "approved" | "changes", name, note, title: review.title };
}

// ── Notification queries (app/lib/onboarding/notify.ts) ────────────────────

export type PendingEvent = { id: number; type: string; ref_id: number | null; summary: string; created_at: number };

/** `types` limits it to those event types (e.g. only chat messages). */
const typeFilter = (types?: string[]) => (types?.length ? ` AND e.type IN (${types.map(() => "?").join(", ")})` : "");

export async function clientsWithPending(db: D1, actor: Viewer, types?: string[]) {
  return db
    .prepare(
      `SELECT c.*, MAX(e.created_at) AS newest FROM clients c JOIN events e ON e.client_id = c.id
       WHERE e.actor = ? AND e.notified_at IS NULL${typeFilter(types)} GROUP BY c.id`
    )
    .bind(actor, ...(types ?? []))
    .all<ClientRow & { newest: number }>();
}

export async function pendingEvents(db: D1, clientId: number, actor: Viewer, types?: string[]) {
  return db
    .prepare(
      `SELECT e.id, e.type, e.ref_id, e.summary, e.created_at FROM events e
       WHERE e.client_id = ? AND e.actor = ? AND e.notified_at IS NULL${typeFilter(types)} ORDER BY e.created_at`
    )
    .bind(clientId, actor, ...(types ?? []))
    .all<PendingEvent>();
}

/** Ryan's changes the client only hears about when he presses "Share updates". */
export const SHARE_TYPES = ["request", "plan", "note", "review", "review_reply"];

/** Only changes made after the client's last visit: anything older they've already seen on their page. */
export function sinceLastVisit<T extends { created_at: number }>(events: T[], client: ClientRow) {
  return client.last_seen_at ? events.filter((e) => e.created_at > client.last_seen_at!) : events;
}

/** One line per item (the latest change), for the Share button and its email. */
export function latestPerItem(events: PendingEvent[]) {
  const byKey = new Map<string, PendingEvent>();
  for (const e of events) byKey.set(`${e.type}:${e.ref_id ?? e.id}`, e);
  return [...byKey.values()];
}

export async function markNotified(db: D1, ids: number[]) {
  if (!ids.length) return;
  const t = now();
  await db.batch(ids.map((id) => db.prepare("UPDATE events SET notified_at = ? WHERE id = ?").bind(t, id)));
}
