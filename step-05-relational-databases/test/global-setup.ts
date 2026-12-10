// Runs once in Node before the tests: gives the test run a clean database.
//
// It drops everything in the test branch and applies every migration from
// 0001, so each run also proves the migrations work on a fresh database.
// vitest.config.ts has already refused to run if TEST_DATABASE_URL is missing
// or is the same as your dev branch.
import pg from "pg";
import { applyMigrations, readMigrations } from "../scripts/migrations.ts";

export default async function setup(): Promise<void> {
  const client = new pg.Client({ connectionString: process.env.TEST_DATABASE_URL });
  client.on("error", (error) => console.error("Postgres connection error:", error.message));
  await client.connect();
  try {
    await client.query("DROP SCHEMA IF EXISTS staging CASCADE; DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;");
    await applyMigrations(client, await readMigrations());
  } finally {
    await client.end();
  }
}
