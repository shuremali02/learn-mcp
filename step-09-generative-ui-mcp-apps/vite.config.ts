// Builds the Worker with Cloudflare's Vite plugin, which reads cloudflare.config.ts.
// `cf dev` and `cf deploy` use this file.
import { cloudflare } from "@cloudflare/vite-plugin";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [cloudflare()],
  // The address sign-in uses on this computer (BETTER_AUTH_URL in .dev.vars).
  server: { port: 8787, strictPort: true },
  // Better Auth imports "zod/v4" while our code and the MCP SDK import "zod".
  // Bundled separately, the two copies break each other at startup
  // ("ZodLazy is not a constructor"), so make both names one module.
  resolve: { alias: { "zod/v4": "zod" } },
});
