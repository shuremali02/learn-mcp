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

// The tests run against REAL Postgres databases, never a mock, because a mock
// can't catch a wrong SQL statement or a missing policy. There are two, as in
// production: the shared database and the enterprise company's own. Both
// belong to the test run: the global setup wipes them and applies every
// migration from scratch, so each must be a Neon branch made only for tests
// (step-09-test), never a dev or production branch.
const NOT_FOR_TESTS = ["DATABASE_URL", "PROD_DATABASE_URL", "ENTERPRISE_DATABASE_URL", "ENTERPRISE_PROD_DATABASE_URL"];
const place = (url: string) => new URL(url).host.replace("-pooler", "") + new URL(url).pathname;

function testDatabase(name: string): string {
  const url = envVar(name);
  if (!url?.startsWith("postgres") || url.includes("@HOST/")) {
    throw new Error(`Set ${name} in .env to the owner's connection string of its step-09-test Neon branch (see .env.example).`);
  }
  for (const other of NOT_FOR_TESTS) {
    const otherUrl = envVar(other);
    if (otherUrl?.startsWith("postgres") && place(otherUrl) === place(url)) {
      throw new Error(`${name} is the same database as ${other}. The tests wipe their databases, so give them their own branch.`);
    }
  }
  return url;
}
const sharedUrl = testDatabase("TEST_DATABASE_URL");
const enterpriseUrl = testDatabase("ENTERPRISE_TEST_DATABASE_URL");
if (place(sharedUrl) === place(enterpriseUrl)) {
  throw new Error("TEST_DATABASE_URL and ENTERPRISE_TEST_DATABASE_URL are the same database. The dedicated company needs its own.");
}

// The Worker under test connects the way the deployed one does: through its
// Hyperdrive bindings, as the connector role, never as the owner. Each run
// gives the connector a new random password on the test branches (the global
// setup sets it), so no password is stored anywhere.
const connectorPassword = randomBytes(32).toString("base64url");
function asConnector(ownerUrl: string): string {
  const url = new URL(ownerUrl);
  url.username = "stockroom_app";
  url.password = connectorPassword;
  return url.href;
}
process.env.TEST_DATABASE_URL = sharedUrl;
process.env.ENTERPRISE_TEST_DATABASE_URL = enterpriseUrl;
process.env.TEST_CONNECTOR_PASSWORD = connectorPassword;
// Each Hyperdrive binding needs a local database; these.
process.env.CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE = asConnector(sharedUrl);
process.env.CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE_ENTERPRISE = asConnector(enterpriseUrl);

// Runs the tests inside the Workers runtime, using this step's cloudflare.config.ts,
// with a fresh local D1 database that gets Better Auth's tables before the tests.
export default defineConfig(async () => {
  const migrations = await readD1Migrations("./migrations");
  return {
    // The same alias as vite.config.ts, which explains why.
    resolve: { alias: { "zod/v4": "zod" } },
    plugins: [
      cloudflareTest({
        config: true,
        // The AI binding only exists on Cloudflare. Off, so the tests need no
        // network to Cloudflare and no login; they use the test embedder.
        remoteBindings: false,
        miniflare: {
          hyperdrives: { HYPERDRIVE: asConnector(sharedUrl), HYPERDRIVE_ENTERPRISE: asConnector(enterpriseUrl) },
          bindings: {
            // Test-only values, so the tests don't depend on .dev.vars.
            BETTER_AUTH_URL: "http://localhost:8787",
            BETTER_AUTH_SECRET: "test-only-secret-that-is-long-enough-1234567890",
            EMBEDDER: "test",
            // Only the tests get these: the owner (to set up data and to run
            // the query check, which needs a role that bypasses row-level
            // security) and the connector (for the data matrix).
            TEST_DATABASE_URL: sharedUrl,
            TEST_CONNECTOR_URL: asConnector(sharedUrl),
            ENTERPRISE_TEST_DATABASE_URL: enterpriseUrl,
            ENTERPRISE_TEST_CONNECTOR_URL: asConnector(enterpriseUrl),
            TEST_MIGRATIONS: migrations,
          },
        },
      }),
    ],
    test: {
      // Runs once, in Node, before any test: rebuilds both Neon test branches.
      globalSetup: ["./test/global-setup.ts"],
      setupFiles: ["./test/apply-migrations.ts"],
      // The data matrix plants a bug in a policy for a moment, so the test
      // files run one after another, never at the same time.
      fileParallelism: false,
      // The first calls load the SDK from disk, which is slow on a Windows drive
      // seen from WSL (/mnt/e), and every Neon call crosses the internet, so
      // allow more than Vitest's 5-second default.
      testTimeout: 180_000,
      hookTimeout: 300_000,
    },
  };
});
