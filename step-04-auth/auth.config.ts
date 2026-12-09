// Only for Better Auth's CLI, never deployed: `npx auth generate` loads this
// file to learn which plugins we use and writes the matching SQL for D1.
// It points the same config at an empty in-memory SQLite database (D1 is
// SQLite), so the generated SQL creates every table from scratch.
import { DatabaseSync } from "node:sqlite";
import { buildAuth } from "./src/auth";

export const auth = buildAuth({
  database: new DatabaseSync(":memory:"),
  baseURL: "http://localhost:8787",
  secret: "only-used-to-generate-the-schema-not-a-real-secret",
});
