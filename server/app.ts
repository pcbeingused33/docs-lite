import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import path from "node:path";
import express, { type NextFunction, type Request, type Response } from "express";
import helmet from "helmet";
import multer from "multer";
import { z } from "zod";
import { type AuthedRequest, clearSession, readSession, requireAuth, setSession } from "./auth.ts";
import { cleanHtml, importFile, ImportError, MAX_UPLOAD_BYTES } from "./content.ts";
import { type Db, verifyPassword } from "./db.ts";

type Role = "owner" | "editor" | "viewer";

interface DocRow {
  id: string;
  owner_id: number;
  title: string;
  content: string;
  version: number;
  updated_at: Date;
  owner_name: string;
  owner_email: string;
  updated_by_name: string | null;
  share_role: "editor" | "viewer" | null;
}

const MAX_CONTENT_CHARS = 1_000_000;
const titleSchema = z.string().trim().min(1, "Title cannot be empty.").max(200, "Title is too long (200 max).");
const loginSchema = z.object({ email: z.string().trim().toLowerCase().email(), password: z.string().min(1) });
const createSchema = z.object({ title: titleSchema.optional() });
const patchSchema = z
  .object({
    title: titleSchema.optional(),
    content: z.string().max(MAX_CONTENT_CHARS, "Document is too large.").optional(),
    baseVersion: z.number().int().positive().optional(),
  })
  .refine((b) => b.title !== undefined || b.content !== undefined, "Nothing to update.")
  .refine((b) => b.content === undefined || b.baseVersion !== undefined, "baseVersion is required to save content.");
const shareSchema = z.object({
  email: z.string().trim().toLowerCase().email("Enter a valid email address."),
  role: z.enum(["viewer", "editor"]),
});

class HttpError extends Error {
  constructor(public status: number, message: string, public extra: object = {}) {
    super(message);
  }
}

function parse<T>(schema: z.ZodType<T>, body: unknown): T {
  const result = schema.safeParse(body ?? {});
  if (!result.success) throw new HttpError(400, result.error.issues[0]?.message ?? "Invalid request.");
  return result.data;
}

export function createApp(db: Db) {
  const app = express();
  app.set("trust proxy", 1);
  app.use(helmet());
  app.use(express.json({ limit: "2mb" }));

  const uid = (req: Request) => (req as AuthedRequest).userId;

  /**
   * The single place access is decided. A document the user cannot see is
   * reported as 404, not 403, so ids of other people's documents cannot be probed.
   */
  async function loadDoc(id: string, userId: number, need: Role = "viewer") {
    const [row] = await db.query<DocRow>(
      `SELECT d.id, d.owner_id, d.title, d.content, d.version, d.updated_at,
              o.name AS owner_name, o.email AS owner_email, ub.name AS updated_by_name, s.role AS share_role
         FROM documents d
         JOIN users o ON o.id = d.owner_id
         LEFT JOIN users ub ON ub.id = d.updated_by
         LEFT JOIN shares s ON s.document_id = d.id AND s.user_id = $2
        WHERE d.id = $1`,
      [id, userId],
    );
    const role: Role | null = !row ? null : row.owner_id === userId ? "owner" : row.share_role;
    if (!row || !role) throw new HttpError(404, "Document not found.");
    const rank = { viewer: 0, editor: 1, owner: 2 };
    if (rank[role] < rank[need]) {
      throw new HttpError(403, need === "owner" ? "Only the owner can do that." : "You have view-only access to this document.");
    }
    return {
      id: row.id,
      title: row.title,
      content: row.content,
      version: row.version,
      updatedAt: row.updated_at,
      updatedBy: row.updated_by_name,
      owner: { id: row.owner_id, name: row.owner_name, email: row.owner_email },
      role,
    };
  }

  const listShares = (docId: string) =>
    db.query(
      `SELECT u.id AS "userId", u.name, u.email, s.role
         FROM shares s JOIN users u ON u.id = s.user_id
        WHERE s.document_id = $1 ORDER BY u.name`,
      [docId],
    );

  async function insertDoc(ownerId: number, title: string, content: string) {
    const id = randomUUID();
    await db.query("INSERT INTO documents (id, owner_id, title, content, updated_by) VALUES ($1, $2, $3, $4, $2)", [
      id, ownerId, title, content,
    ]);
    return loadDoc(id, ownerId);
  }

  // ---------- auth ----------
  app.get("/api/health", async (_req, res) => {
    await db.query("SELECT 1");
    res.json({ ok: true });
  });

  app.post("/api/auth/login", async (req, res) => {
    const { email, password } = parse(loginSchema, req.body);
    const [user] = await db.query<{ id: number; name: string; email: string; password_hash: string }>(
      "SELECT id, name, email, password_hash FROM users WHERE email = $1",
      [email],
    );
    if (!user || !verifyPassword(password, user.password_hash)) throw new HttpError(401, "Wrong email or password.");
    setSession(res, user.id);
    res.json({ user: { id: user.id, name: user.name, email: user.email } });
  });

  app.post("/api/auth/logout", (_req, res) => {
    clearSession(res);
    res.json({ ok: true });
  });

  app.get("/api/auth/me", async (req, res) => {
    const id = readSession(req);
    const [user] = id ? await db.query("SELECT id, name, email FROM users WHERE id = $1", [id]) : [];
    res.json({ user: user ?? null });
  });

  app.use("/api", requireAuth);

  // Colleague directory for the share dialog. Acceptable for an internal tool.
  app.get("/api/users", async (req, res) => {
    res.json({ users: await db.query("SELECT id, name, email FROM users WHERE id <> $1 ORDER BY name", [uid(req)]) });
  });

  // ---------- documents ----------
  app.get("/api/documents", async (req, res) => {
    const owned = await db.query(
      `SELECT d.id, d.title, d.updated_at AS "updatedAt",
              (SELECT count(*)::int FROM shares s WHERE s.document_id = d.id) AS "sharedWith"
         FROM documents d WHERE d.owner_id = $1 ORDER BY d.updated_at DESC`,
      [uid(req)],
    );
    const shared = await db.query(
      `SELECT d.id, d.title, d.updated_at AS "updatedAt", s.role, o.name AS "ownerName"
         FROM shares s
         JOIN documents d ON d.id = s.document_id
         JOIN users o ON o.id = d.owner_id
        WHERE s.user_id = $1 ORDER BY d.updated_at DESC`,
      [uid(req)],
    );
    res.json({ owned, shared });
  });

  app.post("/api/documents", async (req, res) => {
    const { title } = parse(createSchema, req.body);
    res.status(201).json({ document: await insertDoc(uid(req), title ?? "Untitled document", "") });
  });

  const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_UPLOAD_BYTES, files: 1 } });
  app.post("/api/documents/import", upload.single("file"), async (req, res) => {
    if (!req.file) throw new HttpError(400, "Choose a file to import.");
    // Browsers send the filename as latin1 bytes; recover UTF-8 names.
    const name = Buffer.from(req.file.originalname, "latin1").toString("utf8");
    const { title, html } = await importFile(name, req.file.buffer);
    if (html.length > MAX_CONTENT_CHARS) throw new HttpError(413, "The imported document is too large.");
    res.status(201).json({ document: await insertDoc(uid(req), title, html) });
  });

  app.get("/api/documents/:id", async (req, res) => {
    const document = await loadDoc(req.params.id, uid(req));
    // Only the owner sees who else has access.
    const shares = document.role === "owner" ? await listShares(document.id) : undefined;
    res.json({ document, shares });
  });

  app.patch("/api/documents/:id", async (req, res) => {
    const body = parse(patchSchema, req.body);
    const id = req.params.id;
    await loadDoc(id, uid(req), "editor");
    if (body.content !== undefined) {
      // Optimistic concurrency: the write only lands if nobody saved since the
      // version this client loaded. Otherwise the client decides what to do.
      const updated = await db.query(
        `UPDATE documents
            SET content = $1, title = COALESCE($2, title), version = version + 1, updated_at = now(), updated_by = $3
          WHERE id = $4 AND version = $5 RETURNING id`,
        [cleanHtml(body.content), body.title ?? null, uid(req), id, body.baseVersion],
      );
      if (updated.length === 0) {
        throw new HttpError(409, "This document was changed by someone else since you opened it.", {
          current: await loadDoc(id, uid(req)),
        });
      }
    } else {
      // Renames are last-write-wins and do not bump the content version.
      await db.query("UPDATE documents SET title = $1, updated_at = now(), updated_by = $2 WHERE id = $3", [
        body.title, uid(req), id,
      ]);
    }
    res.json({ document: await loadDoc(id, uid(req)) });
  });

  app.delete("/api/documents/:id", async (req, res) => {
    await loadDoc(req.params.id, uid(req), "owner");
    await db.query("DELETE FROM documents WHERE id = $1", [req.params.id]);
    res.json({ ok: true });
  });

  // ---------- sharing (owner only) ----------
  app.put("/api/documents/:id/shares", async (req, res) => {
    const { email, role } = parse(shareSchema, req.body);
    const doc = await loadDoc(req.params.id, uid(req), "owner");
    const [target] = await db.query<{ id: number }>("SELECT id FROM users WHERE email = $1", [email]);
    if (!target) throw new HttpError(404, `No user with the email ${email}.`);
    if (target.id === uid(req)) throw new HttpError(400, "You already own this document.");
    await db.query(
      `INSERT INTO shares (document_id, user_id, role) VALUES ($1, $2, $3)
       ON CONFLICT (document_id, user_id) DO UPDATE SET role = EXCLUDED.role`,
      [doc.id, target.id, role],
    );
    res.json({ shares: await listShares(doc.id) });
  });

  app.delete("/api/documents/:id/shares/:userId", async (req, res) => {
    const doc = await loadDoc(req.params.id, uid(req), "owner");
    await db.query("DELETE FROM shares WHERE document_id = $1 AND user_id = $2", [doc.id, Number(req.params.userId) || 0]);
    res.json({ shares: await listShares(doc.id) });
  });

  app.use("/api", (_req, res) => {
    res.status(404).json({ error: "Not found." });
  });

  // ---------- built client (production) ----------
  const dist = path.resolve("dist");
  if (existsSync(dist)) {
    app.use(express.static(dist));
    app.use((req, res, next) => (req.method === "GET" ? res.sendFile(path.join(dist, "index.html")) : next()));
  }

  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof HttpError) return void res.status(err.status).json({ error: err.message, ...err.extra });
    if (err instanceof ImportError) return void res.status(400).json({ error: err.message });
    if (err instanceof multer.MulterError) {
      const tooBig = err.code === "LIMIT_FILE_SIZE";
      return void res.status(tooBig ? 413 : 400).json({ error: tooBig ? "File is too large (2 MB max)." : "Upload failed." });
    }
    if ((err as { type?: string }).type === "entity.too.large") return void res.status(413).json({ error: "Document is too large." });
    if ((err as { type?: string }).type === "entity.parse.failed") return void res.status(400).json({ error: "Invalid JSON." });
    console.error(err);
    res.status(500).json({ error: "Something went wrong on our side. Please try again." });
  });

  return app;
}
