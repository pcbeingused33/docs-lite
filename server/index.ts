import { createApp } from "./app.ts";
import { openDb } from "./db.ts";

const db = await openDb();
const port = Number(process.env.PORT) || 3000;
const server = createApp(db).listen(port, () => {
  console.log(`Docs Lite listening on :${port} (${process.env.DATABASE_URL ? "Postgres" : `PGlite ${process.env.DATA_DIR ?? "./data/pglite"}`})`);
});

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => server.close(() => db.close().finally(() => process.exit(0))));
}
