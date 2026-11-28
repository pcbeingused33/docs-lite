# Docs Lite

A lightweight collaborative document editor: rich-text editing, file import, and
sharing with roles. Built as a 4-6 hour take-home; the scope is deliberately small
and the cuts are listed in [ARCHITECTURE.md](ARCHITECTURE.md).

**Live demo:** https://docs-lite-mc84.onrender.com
(free hosting: the first request after idle can take up to a minute to wake the server)

## Demo accounts

There is no sign-up. Three seeded accounts, all with the password `demo1234`:

| Name | Email |
| --- | --- |
| Alice Rivera | `alice@demo.test` |
| Bob Chen | `bob@demo.test` |
| Carol Okafor | `carol@demo.test` |

The login page has one-click buttons for each. To try sharing, sign in as two
users in two browser profiles (or one normal window and one private window).
A seeded document, "Welcome to Docs Lite", is owned by Alice, editable by Bob
and view-only for Carol.

## What works

- **Documents**: create, rename (click the title), edit, autosave, reopen, delete.
- **Rich text**: bold, italic, underline, strikethrough, headings 1-3, bulleted and
  numbered lists, quotes, undo/redo, with the usual keyboard shortcuts.
- **File import**: `.txt`, `.md` and `.docx` files (max 2 MB) become new editable
  documents. Other types are rejected with a message. Images inside `.docx` files
  are dropped. Sample files are in [`samples/`](samples).
- **Sharing**: the owner shares by email as *Can edit* or *View only*, changes the
  role, or removes access. The documents page separates "My documents" from
  "Shared with me" and labels each with the role. Access is enforced on the server.
- **Two people in one document**: an idle tab picks up the other person's saves
  within about 5 seconds. If both edit at once, the second save is refused and that
  person chooses between loading the newer version and overwriting it. Nothing is
  overwritten silently. This is not real-time co-editing (see the architecture note).
- **Export**: download any document as Markdown.

## Run locally

Requires Node.js 20.11 or newer. No database to install: without `DATABASE_URL`
the app uses an embedded Postgres (PGlite) stored in `./data`.

```bash
npm install
npm run build     # builds the React client into dist/
npm start         # http://localhost:3000
```

For development with hot reload (API on :3000, client on http://localhost:5173):

```bash
npm run dev
```

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` | `3000` | HTTP port |
| `DATABASE_URL` | unset | Postgres connection string. Unset = embedded PGlite |
| `DATA_DIR` | `./data/pglite` | Where PGlite stores its files |
| `SESSION_SECRET` | random per start | Signs session cookies. Set it in production |

To reset local data, stop the server and delete `./data`.

## Tests

```bash
npm test          # 12 API tests against an in-memory database
npm run typecheck
```

The tests cover the access rules (owner, editor, viewer, no access, revoked),
save conflicts, input validation, HTML sanitising, and import of each file type
including rejected files.

## Deploy

[`render.yaml`](render.yaml) is a Render Blueprint that creates a free web service
and a free Postgres database and wires them together: Render dashboard, New,
Blueprint, pick the repository, Apply. Render's free Postgres expires 30 days
after it is created.

## Project layout

```
server/   Express API: db.ts (schema, drivers), auth.ts (sessions),
          content.ts (sanitising + file import), app.ts (routes, access rules)
client/   React + Tiptap single-page app
tests/    API tests (Vitest + Supertest)
samples/  Files to try the import with
docs/     Screenshots
```

See also: [ARCHITECTURE.md](ARCHITECTURE.md), [AI_WORKFLOW.md](AI_WORKFLOW.md),
[SUBMISSION.md](SUBMISSION.md).
