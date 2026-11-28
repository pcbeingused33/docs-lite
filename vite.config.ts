import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// The React client lives in client/ and is built to dist/, which the Express
// server serves in production. In dev, Vite proxies /api to the API server.
export default defineConfig({
  root: "client",
  plugins: [react()],
  build: { outDir: "../dist", emptyOutDir: true },
  server: { port: 5173, proxy: { "/api": "http://localhost:3000" } },
  // Generous timeouts: the embedded Postgres takes a few seconds to boot on a busy machine.
  test: { root: ".", include: ["tests/**/*.test.ts"], environment: "node", hookTimeout: 60_000, testTimeout: 30_000 },
} as never);
