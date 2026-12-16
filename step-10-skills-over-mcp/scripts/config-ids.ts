// Reads and writes the IDs of this step's Cloudflare resources in
// cloudflare.config.ts, the one place they are kept, so no script holds a
// second copy. Each binding is on one line there: NAME: bindings.x({ ... id: "..." }).
import { readFileSync, writeFileSync } from "node:fs";

const CONFIG = "cloudflare.config.ts";
const idOf = (binding: string) => new RegExp(`(\\b${binding}: bindings\\.\\w+\\(\\{[^\\n]*\\bid: ")([^"]*)"`);

// The all-zero ID is the placeholder for a resource that doesn't exist yet.
export function findId(binding: string): string | null {
  const id = readFileSync(CONFIG, "utf8").match(idOf(binding))?.[2];
  if (id === undefined) throw new Error(`${CONFIG} has no binding called ${binding}.`);
  return /^[0-]*$/.test(id) ? null : id;
}

export function resourceId(binding: string): string {
  const id = findId(binding);
  if (!id) throw new Error(`${binding} has no ID in ${CONFIG} yet. Create the resource first.`);
  return id;
}

export function saveId(binding: string, id: string): void {
  writeFileSync(CONFIG, readFileSync(CONFIG, "utf8").replace(idOf(binding), `$1${id}"`));
}
