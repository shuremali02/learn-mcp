// What this Worker is called and what it can reach. `cf dev`, `cf deploy`, the
// types and the tests all read this file.
import { bindings, defineConfig } from "cf/config";
import * as entrypoint from "./src/index.ts" with { type: "cf-worker" };

export default defineConfig(({ mode }) => ({
  worker: {
    name: "learn-mcp-step-10",
    // Today's date in UTC when the step was created. No compatibility flag:
    // Node.js compatibility is on by default from 2026-08-04, and the pg
    // driver relies on it.
    compatibilityDate: "2026-12-16",
    entrypoint,
    observability: { enabled: true },
    // Keep each binding on ONE line: scripts/config-ids.ts reads the IDs here.
    // An ID of zeros means the resource doesn't exist yet.
    env: {
      // Not secret: the public address Better Auth puts in its metadata and
      // tokens. Chosen here because a text value beats .dev.vars. `cf dev` runs
      // in development mode; builds and deploys don't.
      BETTER_AUTH_URL: bindings.text(mode === "development" ? "http://localhost:8787" : "https://learn-mcp-step-10.shurem.workers.dev"),
      // Its value is never here: .dev.vars locally, a Worker secret when deployed.
      BETTER_AUTH_SECRET: bindings.secret(),
      // Better Auth's database: users, sessions, OAuth clients, tokens,
      // companies and members. Auth data only; business data lives in Neon.
      // Its migrations are in migrations/ (npm run db:migrate:local or :remote).
      AUTH_DB: bindings.d1({ name: "learn-mcp-step-10-auth", id: "00000000-0000-0000-0000-000000000000" }),
      // Company settings, cached under org:<companyId>:settings (tenant.ts
      // builds the key). Neon holds the real values; this is only a copy.
      CONFIG: bindings.kv({ id: "00000000000000000000000000000000" }),
      // Neon, through Hyperdrive: one pool of connections per tenant database,
      // each logged in as the connector role (stockroom_app). The Worker holds
      // no connection string. `npm run neon:connector -- prod` creates both.
      //   HYPERDRIVE             the shared database: every shared-tier company
      //   HYPERDRIVE_ENTERPRISE  one enterprise company's own database
      // Only the tenant router (router.ts) chooses between them.
      // Query caching is OFF on both: the cache keys on the query text, not on
      // the company set in the transaction, so it could hand one company
      // another company's rows (book lesson 19.9).
      // Locally each connects straight to a dev or test branch, from
      // CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_<binding> in .env.
      HYPERDRIVE: bindings.hyperdrive({ id: "00000000000000000000000000000000" }),
      HYPERDRIVE_ENTERPRISE: bindings.hyperdrive({ id: "00000000000000000000000000000000" }),
      // Workers AI, for embeddings (embeddings.ts). It has no local version:
      // `npm run dev` calls the real one and uses the free daily allowance.
      // The tests use the test embedder instead.
      AI: bindings.ai({}),
    },
  },
}));
