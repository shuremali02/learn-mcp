import { randomBytes } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { defineConfig } from "vitest/config";
import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";

// A value from the environment, or else from .env (which is git-ignored).
function envVar(name: string): string | undefined {
  if (process.env[name]) return process.env[name];
  if (!existsSync(".env")) return undefined;
  const line = readFileSync(".env", "utf8")
    .split(/\r?\n/)
    .find((l) => l.startsWith(`${name}=`));
  return line?.slice(name.length + 1).trim().replace(/^["']|["']$/g, "");
}

// The tests run against a REAL Postgres, never a mock, because a mock can't
// catch a wrong SQL statement or a missing policy. The database belongs to
// the test run: the global setup wipes it and applies every migration from
// scratch, so it must be a Neon branch made only for tests (step-06-test),
// never your dev or production branch.
const testDatabaseUrl = envVar("TEST_DATABASE_URL");
if (!testDatabaseUrl?.startsWith("postgres") || testDatabaseUrl.includes("@HOST/")) {
  throw new Error("Set TEST_DATABASE_URL in .env to the owner's connection string of your step-06-test Neon branch (see .env.example).");
}
for (const other of ["DATABASE_URL", "PROD_DATABASE_URL"]) {
  if (testDatabaseUrl === envVar(other)) {
    throw new Error(`TEST_DATABASE_URL is the same as ${other}. The tests wipe their database, so give them their own branch.`);
  }
}

// The Worker under test connects the way the deployed one does: through the
// HYPERDRIVE binding, as the connector role, never as the owner. Each run
// gives the connector a new random password on the test branch (the global
// setup sets it), so no password is stored anywhere.
const connectorPassword = randomBytes(32).toString("base64url");
const connector = new URL(testDatabaseUrl);
connector.username = "stockroom_app";
connector.password = connectorPassword;
const testConnectorUrl = connector.href;
process.env.TEST_DATABASE_URL = testDatabaseUrl;
process.env.TEST_CONNECTOR_PASSWORD = connectorPassword;
// Wrangler insists on a local database for a Hyperdrive binding; this one.
process.env.CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE = testConnectorUrl;

// Runs the tests inside the Workers runtime, using this step's wrangler config,
// with a fresh local D1 database that gets Better Auth's tables before the tests.
export default defineConfig(async () => {
  const migrations = await readD1Migrations("./migrations");
  return {
    plugins: [
      cloudflareTest({
        wrangler: { configPath: "./wrangler.jsonc" },
        miniflare: {
          hyperdrives: { HYPERDRIVE: testConnectorUrl },
          bindings: {
            // Test-only values, so the tests don't depend on .dev.vars.
            BETTER_AUTH_URL: "http://localhost:8787",
            BETTER_AUTH_SECRET: "test-only-secret-that-is-long-enough-1234567890",
            // Only the tests get these: the owner (to set up data and to run
            // the query check, which needs a role that bypasses row-level
            // security) and the connector (for the data matrix).
            TEST_DATABASE_URL: testDatabaseUrl,
            TEST_CONNECTOR_URL: testConnectorUrl,
            TEST_MIGRATIONS: migrations,
          },
        },
      }),
    ],
    test: {
      // Runs once, in Node, before any test: rebuilds the Neon test branch.
      globalSetup: ["./test/global-setup.ts"],
      setupFiles: ["./test/apply-migrations.ts"],
      // The data matrix plants a bug in a policy for a moment, so the test
      // files run one after another, never at the same time.
      fileParallelism: false,
      // The first calls load the SDK from disk, which is slow on a Windows drive
      // seen from WSL (/mnt/e), and every Neon call crosses the internet, so
      // allow more than Vitest's 5-second default.
      testTimeout: 60_000,
      hookTimeout: 120_000,
    },
  };
});
