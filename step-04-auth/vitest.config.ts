import { defineConfig } from "vitest/config";
import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";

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
            // Test-only values, so the tests don't depend on a local .dev.vars.
            BETTER_AUTH_URL: "http://localhost:8787",
            BETTER_AUTH_SECRET: "test-only-secret-that-is-long-enough-1234567890",
            TEST_MIGRATIONS: migrations,
          },
        },
      }),
    ],
    test: {
      setupFiles: ["./test/apply-migrations.ts"],
      // The first calls load the SDK from disk, which is slow on a Windows drive
      // seen from WSL (/mnt/e), so allow more than Vitest's 5-second default.
      testTimeout: 60_000,
    },
  };
});
