import { defineConfig } from "vitest/config";
import { cloudflareTest } from "@cloudflare/vitest-plugin";

// Runs the tests inside the Workers runtime, using this step's wrangler config.
export default defineConfig({
  plugins: [cloudflareTest({ wrangler: { configPath: "./wrangler.jsonc" } })],
  // The first calls load the SDK from disk, which is slow on a Windows drive
  // seen from WSL (/mnt/e), so allow more than Vitest's 5-second default.
  test: { testTimeout: 30_000 },
});
