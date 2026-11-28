# Submission

Candidate: Alex Castillo González
Assignment: AI-Native Full Stack Developer (collaborative document editor)

## Links

- Live product: https://docs-lite-mc84.onrender.com
- Source repository: https://github.com/pcbeingused333/docs-lite
- Walkthrough video: see `VIDEO_URL.txt`

## Test accounts

Password for all three: `demo1234`

- `alice@demo.test` (owns the seeded "Welcome to Docs Lite" document)
- `bob@demo.test` (can edit the welcome document)
- `carol@demo.test` (can only view the welcome document)

To review sharing, sign in as two of them in two browser profiles or a normal
and a private window.

## What is in this folder

| Item | What it is |
| --- | --- |
| `README.md` | Features, demo accounts, local setup, tests, deploy |
| `ARCHITECTURE.md` | What was prioritised, decisions, deliberate cuts |
| `AI_WORKFLOW.md` | AI tools used, what was changed or rejected, verification |
| `SUBMISSION.md` | This file |
| `VIDEO_URL.txt` | Link to the walkthrough video |
| `server/`, `client/`, `tests/` | Source code and automated tests |
| `samples/` | A `.txt`, `.md` and `.docx` file to try the import with |
| `docs/screenshots/` | Screenshots of the main screens |
| `render.yaml` | Deployment blueprint (web service + Postgres) |
| `package.json`, `package-lock.json`, config files | Build and dependency setup |

## Status

Working end to end:

- Create, rename, edit, autosave, reopen and delete documents
- Bold, italic, underline, strikethrough, headings, bulleted and numbered lists, quotes, undo/redo
- Import `.txt`, `.md`, `.docx` (max 2 MB) as a new document
- Share by email as "Can edit" or "View only", change role, remove access
- Owned and shared documents listed separately, with role labels
- Persistence in Postgres; formatting survives reload
- Refused stale saves with a choice of which version to keep
- Export to Markdown
- 12 automated API tests

Stretch items included: role-based sharing (view / edit) and Markdown export.

Not built (deliberate, see `ARCHITECTURE.md`): real-time co-editing, sign-up,
version history, comments, images and tables in the editor.

Partial: two people can work in the same document, but changes arrive on the
other side after a save and a refresh of up to 5 seconds, not keystroke by keystroke.

With another 2-4 hours: version history with restore, the browser test packaged
into CI, and sharing by link.
