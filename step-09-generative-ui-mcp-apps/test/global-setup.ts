// Runs once in Node before the tests: gives the test run two clean databases,
// the shared one and the enterprise company's own.
//
// On each it drops everything and applies every migration from 0001, so each
// run also proves that the same migrations work on both. Then it lets the
// connector role log in with this run's random password (made in
// vitest.config.ts), so the Worker under test connects as it would in
// production. vitest.config.ts has already refused to run if a test database
// is missing or is the same as another branch's.
import { withOwner } from "../scripts/databases.ts";
import { applyMigrations, readMigrations } from "../scripts/migrations.ts";

export default async function setup(): Promise<void> {
  const migrations = await readMigrations();
  for (const name of ["TEST_DATABASE_URL", "ENTERPRISE_TEST_DATABASE_URL"]) {
    await withOwner(process.env[name]!, async (client) => {
      await client.query("DROP SCHEMA IF EXISTS staging CASCADE; DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;");
      await applyMigrations(client, migrations);
      const password = process.env.TEST_CONNECTOR_PASSWORD!;
      await client.query(`ALTER ROLE stockroom_app LOGIN PASSWORD ${client.escapeLiteral(password)}`);
    });
  }
}
