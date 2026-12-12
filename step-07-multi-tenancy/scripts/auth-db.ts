// Runs fixed SQL on the sign-in database (D1) through Wrangler: the local one
// for dev, the deployed one for prod. D1's command line takes no parameters,
// so callers must check every value with safeId or safeEmail first.
import { spawnSync } from "node:child_process";
import type { Target } from "./databases.ts";

const AUTH_DB = "learn-mcp-step-07-auth";

export function safeId(id: string | undefined, usage: string): string {
  if (!id || !/^[A-Za-z0-9_-]+$/.test(id)) throw new Error(usage);
  return id;
}

// Stricter than real email rules, on purpose: no quotes, spaces or semicolons.
export function safeEmail(email: string | undefined, usage: string): string {
  if (!email || !/^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/.test(email)) throw new Error(usage);
  return email.toLowerCase();
}

export function wrangler(args: string[]): string {
  const run = spawnSync("npx", ["wrangler", ...args], { encoding: "utf8" });
  if (run.status !== 0) throw new Error(`Wrangler failed:\n${run.stdout ?? ""}${run.stderr ?? ""}`);
  return run.stdout;
}

export function authSql<T>(sql: string, target: Target): T[] {
  const out = wrangler(["d1", "execute", AUTH_DB, target === "prod" ? "--remote" : "--local", "--json", "--command", sql]);
  // One result per statement; return the last one's rows.
  const results = JSON.parse(out.slice(out.indexOf("["))) as { results: T[] }[];
  return results.at(-1)?.results ?? [];
}
