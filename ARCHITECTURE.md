# Architecture note

## What I prioritised

The brief asks for a coherent product slice, so I spent the time on the path a
reviewer will actually walk: sign in, write a formatted document, import a file,
share it, and open it as the other person. Each of those works end to end and is
enforced on the server. I preferred finishing those edges (what happens when two
people save at once, when access is revoked while the document is open, when the
upload is the wrong type) over adding more features.

## Shape

One Node process serves both the JSON API and the built React client, so there is
one thing to deploy and no CORS.

- **Client**: React, React Router, Tiptap (ProseMirror) for the editor.
- **Server**: Express 5, Zod for request validation.
- **Storage**: Postgres. Three tables: `users`, `documents`, `shares`.

## Decisions

**Postgres everywhere, embedded locally.** Free hosts wipe the local disk on every
restart, so SQLite on disk would have lost reviewers' documents. The deployment
uses a managed Postgres; local development and tests use PGlite (Postgres compiled
to WebAssembly), so there is nothing to install and only one SQL dialect.
`server/db.ts` hides the two drivers behind a single `query` function. I ran the
same API calls against a real Postgres 16 container to check the second driver.

**Documents are stored as sanitised HTML.** The editor already speaks HTML, the
three import formats convert to it naturally, and it exports cleanly. Every write
goes through an allow-list (`server/content.ts`) limited to what the editor can
produce, so a hand-written API call or a hostile `.docx` cannot store script.
The cost: HTML is a poor base for real-time merging. That is acceptable because
real-time merging is out of scope.

**Access is decided in one function.** `loadDoc` in `server/app.ts` resolves the
caller's role (owner, editor, viewer or none) and every document route goes
through it. A document you cannot see returns 404 rather than 403, so document
ids cannot be probed. Only the owner can share, change roles or delete.

**Concurrent edits: refuse, do not merge.** Each document has a version number. A
save carries the version it was based on, and the update only applies if that is
still current. Otherwise the server answers 409 with the newer copy and the user
picks which one to keep. Tabs with no unsaved work poll every 5 seconds, which
also picks up role changes and revoked access. This gives predictable behaviour
for a team tool at a fraction of the cost of CRDTs, and it never loses work
silently.

**Sessions are a signed cookie.** `userId.expiry` signed with HMAC-SHA256,
HttpOnly, SameSite=Lax. No session table. Passwords are hashed with scrypt even
though the accounts are seeded.

**Import creates a new document.** It is the most useful behaviour of the three
the brief suggests: it brings existing work into the product. Type and size are
checked in the browser for fast feedback and again on the server, which also
checks that a `.docx` is really a zip and that text files are valid UTF-8.

## What I cut on purpose

| Cut | Why | What I would do next |
| --- | --- | --- |
| Real-time co-editing and cursors | The largest item by far; needs CRDTs and websockets | Yjs with Tiptap's collaboration extension |
| Sign-up, password reset | Seeded accounts are enough to show sharing | A real identity provider |
| Version history, comments | Stretch items; chose roles and Markdown export instead | Keep a row per saved version |
| Images and tables in the editor | Each needs storage or UI that does not fit the timebox | Object storage for images |
| Link button in the toolbar | Pasted and imported links work; there is no dialog to add one | Small link popover |
| Login rate limiting | Demo accounts with a public password | Per-IP limiter on `/api/auth/login` |
| Browser test in the repo | I ran a scripted two-user browser pass during development but did not package it | Add it to CI with Playwright |

## Known limits

- Underline has no Markdown equivalent, so the Markdown export writes that text
  without the underline.
- The colleague directory used for suggestions in the share dialog lists every
  user. Fine for an internal tool, wrong for a public one.
- A viewer's open tab reflects a revoked or changed role within 5 seconds, not
  instantly. The server enforces the change immediately.

## With another 2-4 hours

1. Version history with restore (the version counter is already there).
2. Package the browser test and run tests in CI.
3. Share by link with a role, and "request edit access" for viewers.
