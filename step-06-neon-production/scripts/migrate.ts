// npm run neon:migrate [-- prod]
//
// Applies the numbered SQL files in db/migrations/ to a Neon branch, as the
// owner role: the step-06-dev branch by default, or the step-06 branch with
// `-- prod` (see target.ts).
import pg from "pg";
import { applyMigrations, readMigrations } from "./migrations.ts";
import { ownerUrl } from "./target.ts";

const { target, url } = ownerUrl(process.argv.slice(2));

const client = new pg.Client({ connectionString: url });
// Log a dropped connection instead of crashing with an unhandled error.
client.on("error", (error) => console.error("Postgres connection error:", error.message));
await client.connect();
try {
  // Show which host we are about to change, never the password.
  console.log(`Migrating ${target}: ${new URL(url).host}`);
  const applied = await applyMigrations(client, await readMigrations(), console.log);
  console.log(applied.length ? `Done: applied ${applied.length} migration(s).` : "Nothing to do: every migration has already run.");
} catch (error) {
  console.error((error as Error).message);
  process.exitCode = 1;
} finally {
  await client.end();
}
