// npm run build:widgets
//
// Turns each screen in widgets/ into ONE HTML file with its React code and
// styles inside, in widgets/dist/ (git-ignored). The chat shows a screen in a
// sandbox that blocks outside files, so nothing may be loaded from elsewhere.
// `npm run dev`, `npm test` and `npm run deploy` run this first.
import { statSync } from "node:fs";
import react from "@vitejs/plugin-react";
import { build } from "vite";
import { viteSingleFile } from "vite-plugin-singlefile";

const SCREENS = ["orders-table", "sales-chart", "order-form"];

for (const [i, screen] of SCREENS.entries()) {
  await build({
    configFile: false, // not the Worker's vite.config.ts
    root: "widgets",
    logLevel: "warn",
    plugins: [react(), viteSingleFile()],
    build: {
      outDir: "dist",
      emptyOutDir: i === 0,
      rolldownOptions: { input: `widgets/${screen}.html` },
    },
  });
  console.log(`${screen}.html  ${Math.round(statSync(`widgets/dist/${screen}.html`).size / 1024)} KB`);
}
