// npm run neon:migrate
//
// Applies the numbered SQL files in db/migrations/ to the database in
// DATABASE_URL (read from .dev.vars, or from the environment, which wins).
// To migrate a different branch, such as a fresh one before you deploy:
//   DATABASE_URL='postgresql://...' npm run neon:migrate
import pg from "pg";
import { applyMigrations, readMigrations } from "./migrations.ts";

const url = process.env.DATABASE_URL;
if (!url || !url.startsWith("postgres")) {
  console.error("DATABASE_URL is not set. Put your Neon connection string in .dev.vars (see .dev.vars.example).");
  process.exit(1);
}

const client = new pg.Client({ connectionString: url });
// Log a dropped connection instead of crashing with an unhandled error.
client.on("error", (error) => console.error("Postgres connection error:", error.message));
await client.connect();
try {
  // Show which host we are about to change, never the password.
  console.log(`Migrating ${new URL(url).host}`);
  const applied = await applyMigrations(client, await readMigrations(), console.log);
  console.log(applied.length ? `Done: applied ${applied.length} migration(s).` : "Nothing to do: every migration has already run.");
} catch (error) {
  console.error((error as Error).message);
  process.exitCode = 1;
} finally {
  await client.end();
}
