import { existsSync, readFileSync } from "node:fs";
import { defineConfig } from "vitest/config";
import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";

// A value from the environment, or else from .dev.vars (which is git-ignored).
function devVar(name: string): string | undefined {
  if (process.env[name]) return process.env[name];
  if (!existsSync(".dev.vars")) return undefined;
  const line = readFileSync(".dev.vars", "utf8")
    .split(/\r?\n/)
    .find((l) => l.startsWith(`${name}=`));
  return line?.slice(name.length + 1).trim().replace(/^["']|["']$/g, "");
}

// The tests run against a REAL Postgres, never a mock, because a mock can't
// catch a wrong SQL statement. The database belongs to the test run: the
// global setup wipes it and applies every migration from scratch, so it must
// be a Neon branch made only for tests (step-05-test), never your dev branch.
const testDatabaseUrl = devVar("TEST_DATABASE_URL");
if (!testDatabaseUrl?.startsWith("postgres")) {
  throw new Error("Set TEST_DATABASE_URL in .dev.vars to the connection string of your step-05-test Neon branch (see .dev.vars.example).");
}
if (testDatabaseUrl === devVar("DATABASE_URL")) {
  throw new Error("TEST_DATABASE_URL is the same as DATABASE_URL. The tests wipe their database, so give them their own branch.");
}
process.env.TEST_DATABASE_URL = testDatabaseUrl;

// Runs the tests inside the Workers runtime, using this step's wrangler config,
// with a fresh local D1 database that gets Better Auth's tables before the tests.
export default defineConfig(async () => {
  const migrations = await readD1Migrations("./migrations");
  return {
    plugins: [
      cloudflareTest({
        wrangler: { configPath: "./wrangler.jsonc" },
        miniflare: {
          bindings: {
            // Test-only values, so the tests don't depend on the rest of .dev.vars.
            BETTER_AUTH_URL: "http://localhost:8787",
            BETTER_AUTH_SECRET: "test-only-secret-that-is-long-enough-1234567890",
            DATABASE_URL: testDatabaseUrl,
            TEST_MIGRATIONS: migrations,
          },
        },
      }),
    ],
    test: {
      // Runs once, in Node, before any test: rebuilds the Neon test branch.
      globalSetup: ["./test/global-setup.ts"],
      setupFiles: ["./test/apply-migrations.ts"],
      // The first calls load the SDK from disk, which is slow on a Windows drive
      // seen from WSL (/mnt/e), and every Neon call crosses the internet, so
      // allow more than Vitest's 5-second default.
      testTimeout: 60_000,
      hookTimeout: 120_000,
    },
  };
});
