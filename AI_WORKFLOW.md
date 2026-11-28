# AI workflow note

## Tools

- **Claude Code** (Anthropic's CLI agent, model Claude Fable 5.2), running in my
  terminal. It wrote the code, ran the commands and drove the browser checks.
  I set the task, made the go/no-go calls and own the result.

No other AI tool was used. No AI feature is part of the product.

## Where it materially sped things up

- **Whole-slice scaffolding.** Server, client, schema and the first 12 API tests
  were written in one pass, in under an hour of wall-clock time. That is what made
  it possible to spend the remaining time on edge cases instead of plumbing.
- **Verification work I would normally skip under a deadline.** The agent wrote and
  ran a scripted two-user browser session (two isolated browser contexts, Alice and
  Bob) against the production build, and ran the API against a real Postgres 16
  container to check the deployment driver, not only the embedded one.
- **Documentation drafts** of the README and architecture note, written from the
  code that actually exists.

## What was changed or rejected

These are the points where the first output was wrong or where the obvious
suggestion was not taken.

1. **A bug the unit tests did not catch.** In the first version, simply opening a
   document sent a save. Cause: the code toggled the editor between editable and
   read-only with a Tiptap call that emits an "update" event by default, and the
   editor's trailing-node extension also modified documents on load. For a
   view-only user that save was refused, which put their tab into an error state
   and stopped it from refreshing. For an editor it silently bumped the version
   and changed "last edited by" to whoever opened the document. All 12 API tests
   were green. The scripted browser run exposed it because Bob's tab never
   received his upgraded permission. Fix: no update event on editability changes,
   trailing node disabled, saves skipped when the content equals the saved copy,
   and no saves at all from a read-only editor.
2. **SQLite rejected.** It is the default suggestion for a project this size, but
   free hosts wipe local disk on restart, so reviewers' documents would vanish.
   Chosen instead: Postgres in production, embedded Postgres (PGlite) locally.
3. **Real-time co-editing rejected.** A CRDT stack (Yjs + websockets) is the
   "impressive" answer and does not fit the timebox with tests. Chosen instead:
   version checks that refuse a stale save, plus a 5-second refresh for idle tabs.
4. **403 changed to 404** for documents the user has no access to, so document
   ids cannot be probed.
5. **Stale library knowledge.** The first session code used an API from an older
   major version of the `cookie` package. The type checker caught it; the dependency was pinned to the
   version the code was written for rather than rewriting around the new one.
6. **A corrupted install.** An interrupted `npm install` left a truncated native
   binary and the test runner crashed with a bus error. Resolved with a clean
   reinstall from the lockfile rather than by swapping tools.

## How correctness, UX and reliability were verified

- `npm test`: 12 API tests on an in-memory database. They assert the access
  matrix (owner, editor, viewer, no access, revoked), the stale-save conflict,
  validation errors, HTML sanitising, and import of `.txt`, `.md` and `.docx`
  including rejected and oversized files.
- `npm run typecheck`: strict TypeScript over server, client and tests.
- Scripted browser session against the production build: create, format, rename,
  reload, share as viewer, upgrade to editor, edit as the second user, provoke and
  resolve a conflict, revoke access, import a file, reject a PDF. The screenshots
  in `docs/screenshots/` come from that run.
- The same API calls against Postgres 16 in a container.
- A manual pass through the deployed app while recording the walkthrough video.

What was not verified: behaviour under real concurrent load, browsers other than
Chromium, and screen-reader use beyond labelled controls.
