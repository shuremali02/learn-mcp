// The test host for the screens: npm run preview:widgets, then open the address
// it prints. Only for this computer; none of it is deployed.
import { defineConfig } from "vite";

export default defineConfig({
  server: { port: 5199, strictPort: true, fs: { allow: [".."] } },
});
