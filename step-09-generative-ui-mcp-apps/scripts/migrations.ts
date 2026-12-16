// The migration runner, shared by `npm run neon:migrate` and the tests.
//
// Migrations are the numbered .sql files in db/migrations/ (0001_..., 0002_...).
// Each one runs ONCE, in order, inside a transaction, and is recorded in the
// schema_migrations table with a checksum of its text. So:
//   - running the script again only applies files it has not applied yet;
//   - a file that fails is rolled back completely, and nothing after it runs;
//   - editing a file that already ran is refused: make a new numbered file
//     instead (book lesson 19.6), so every database ends up the same.
//
// It runs in Node (not in the Worker): migrations need the owner's rights to
// create tables, and they run from your machine, not on every request.
import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import type pg from "pg";

export const MIGRATIONS_DIR = join(import.meta.dirname, "../db/migrations");

// Only files named like 0001_some_name.sql count; anything else is ignored.
const MIGRATION_FILE = /^\d{4}_[a-z0-9_]+\.sql$/;

// Any fixed number works; it only has to be the same for every runner, so two
// runs at once wait for each other instead of applying the same file twice.
const LOCK_ID = 5_050_505;

export type Migration = { name: string; sql: string; checksum: string };

export async function readMigrations(dir: string = MIGRATIONS_DIR): Promise<Migration[]> {
  const names = (await readdir(dir)).filter((n) => MIGRATION_FILE.test(n)).sort();
  return Promise.all(
    names.map(async (name) => {
      const sql = await readFile(join(dir, name), "utf8");
      return { name, sql, checksum: createHash("sha256").update(sql).digest("hex") };
    }),
  );
}

// Applies every migration that has not run yet. Returns the names it applied.
export async function applyMigrations(client: pg.Client, migrations: Migration[], log: (line: string) => void = () => {}): Promise<string[]> {
  await client.query(`
    CREATE TABLE IF NOT EXISTS public.schema_migrations (
      name       text        PRIMARY KEY,
      checksum   text        NOT NULL,
      applied_at timestamptz NOT NULL DEFAULT now()
    )`);
  await client.query("SELECT pg_advisory_lock($1)", [LOCK_ID]);
  try {
    const { rows } = await client.query<{ name: string; checksum: string }>("SELECT name, checksum FROM public.schema_migrations");
    const done = new Map(rows.map((r) => [r.name, r.checksum]));
    const applied: string[] = [];
    for (const m of migrations) {
      const previous = done.get(m.name);
      if (previous !== undefined) {
        if (previous !== m.checksum) {
          throw new Error(`${m.name} was changed after it was applied. Never edit a migration that ran: add a new numbered file instead.`);
        }
        continue;
      }
      log(`Applying ${m.name} ...`);
      await client.query("BEGIN");
      try {
        // No parameters, so pg sends the whole file at once and Postgres runs
        // every statement in it, including the function body in 0005.
        await client.query(m.sql);
        await client.query("INSERT INTO public.schema_migrations (name, checksum) VALUES ($1, $2)", [m.name, m.checksum]);
        await client.query("COMMIT");
      } catch (error) {
        await client.query("ROLLBACK");
        throw new Error(`${m.name} failed and was rolled back: ${(error as Error).message}`);
      }
      applied.push(m.name);
    }
    return applied;
  } finally {
    await client.query("SELECT pg_advisory_unlock($1)", [LOCK_ID]);
  }
}
