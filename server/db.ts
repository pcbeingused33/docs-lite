import { randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { mkdirSync } from "node:fs";

/**
 * One SQL dialect (Postgres), two drivers:
 *  - DATABASE_URL set  -> real Postgres via `pg` (used by the deployment)
 *  - otherwise         -> PGlite, Postgres compiled to WASM, stored in ./data
 *    (zero-setup local dev) or in memory (tests).
 * Everything above this file only sees `Db.query`.
 */
export interface Db {
  query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T[]>;
  close(): Promise<void>;
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id            SERIAL PRIMARY KEY,
  email         TEXT NOT NULL UNIQUE,
  name          TEXT NOT NULL,
  password_hash TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS documents (
  id          TEXT PRIMARY KEY,
  owner_id    INTEGER NOT NULL REFERENCES users(id),
  title       TEXT NOT NULL,
  content     TEXT NOT NULL DEFAULT '',
  version     INTEGER NOT NULL DEFAULT 1,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_by  INTEGER REFERENCES users(id)
);
CREATE INDEX IF NOT EXISTS documents_owner_idx ON documents(owner_id);
CREATE TABLE IF NOT EXISTS shares (
  document_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  user_id     INTEGER NOT NULL REFERENCES users(id),
  role        TEXT NOT NULL CHECK (role IN ('viewer', 'editor')),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (document_id, user_id)
);
CREATE INDEX IF NOT EXISTS shares_user_idx ON shares(user_id);
`;

/** Demo accounts. Shown on the login screen; there is no sign-up (see ARCHITECTURE.md). */
export const DEMO_PASSWORD = "demo1234";
export const DEMO_USERS = [
  { email: "alice@demo.test", name: "Alice Rivera" },
  { email: "bob@demo.test", name: "Bob Chen" },
  { email: "carol@demo.test", name: "Carol Okafor" },
];

export function hashPassword(password: string): string {
  const salt = randomBytes(16);
  return `${salt.toString("hex")}:${scryptSync(password, salt, 32).toString("hex")}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const [saltHex, hashHex] = stored.split(":");
  if (!saltHex || !hashHex) return false;
  const expected = Buffer.from(hashHex, "hex");
  const actual = scryptSync(password, Buffer.from(saltHex, "hex"), expected.length);
  return timingSafeEqual(actual, expected);
}

async function connect(opts: { memory?: boolean }): Promise<Db> {
  const url = opts.memory ? undefined : process.env.DATABASE_URL;
  if (url) {
    const { default: pg } = await import("pg");
    const local = /localhost|127\.0\.0\.1/.test(url);
    let pool = new pg.Pool({ connectionString: url, ssl: local ? undefined : { rejectUnauthorized: false }, max: 5 });
    try {
      await pool.query("SELECT 1");
    } catch (err) {
      // Some private-network Postgres endpoints do not speak TLS; retry in plain text.
      if (!/does not support SSL/i.test(String(err))) throw err;
      await pool.end();
      pool = new pg.Pool({ connectionString: url, max: 5 });
    }
    return {
      query: async (sql, params) => (await pool.query(sql, params as unknown[])).rows,
      close: () => pool.end(),
    };
  }
  const { PGlite } = await import("@electric-sql/pglite");
  let dir: string | undefined;
  if (!opts.memory) {
    dir = process.env.DATA_DIR ?? "./data/pglite";
    mkdirSync(dir, { recursive: true });
  }
  const lite = new PGlite(dir);
  return {
    query: async (sql, params) => (await lite.query(sql, params as unknown[])).rows as never,
    close: () => lite.close(),
  };
}

export async function openDb(opts: { memory?: boolean } = {}): Promise<Db> {
  const db = await connect(opts);
  // Statement-by-statement so the same schema string works on both drivers.
  for (const stmt of SCHEMA.split(";").map((s) => s.trim()).filter(Boolean)) {
    await db.query(stmt);
  }
  for (const u of DEMO_USERS) {
    await db.query(
      "INSERT INTO users (email, name, password_hash) VALUES ($1, $2, $3) ON CONFLICT (email) DO NOTHING",
      [u.email, u.name, hashPassword(DEMO_PASSWORD)],
    );
  }
  await seedWelcomeDocument(db);
  return db;
}

/** First boot only: give reviewers something to open, already shared, before they create anything. */
async function seedWelcomeDocument(db: Db) {
  const [{ n }] = await db.query<{ n: number }>("SELECT count(*)::int AS n FROM documents");
  if (n > 0) return;
  const id = (email: string) => db.query<{ id: number }>("SELECT id FROM users WHERE email = $1", [email]).then((r) => r[0].id);
  const [alice, bob, carol] = await Promise.all(DEMO_USERS.map((u) => id(u.email)));
  await db.query("INSERT INTO documents (id, owner_id, title, content, updated_by) VALUES ('welcome', $1, $2, $3, $1)", [
    alice,
    "Welcome to Docs Lite",
    "<h1>Welcome to Docs Lite</h1><p>This document is owned by <strong>Alice</strong>. Bob can <em>edit</em> it and Carol can only <u>view</u> it.</p>" +
      "<h2>Things to try</h2><ul><li><p>Format text with the toolbar or Ctrl+B / Ctrl+I / Ctrl+U</p></li>" +
      "<li><p>Import a .txt, .md or .docx file from the documents page</p></li>" +
      "<li><p>Open Share and change who has access</p></li></ul>",
  ]);
  await db.query("INSERT INTO shares (document_id, user_id, role) VALUES ('welcome', $1, 'editor'), ('welcome', $2, 'viewer')", [bob, carol]);
}
