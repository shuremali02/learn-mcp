// Runs fixed SQL on the sign-in database (D1) through the Cloudflare CLI: the
// local one for dev, the deployed one for prod. Callers put values straight
// into the SQL, so they must check each with safeId or safeEmail first.
import { spawnSync } from "node:child_process";
import { resourceId } from "./config-ids.ts";
import type { Target } from "./databases.ts";

export function safeId(id: string | undefined, usage: string): string {
  if (!id || !/^[A-Za-z0-9_-]+$/.test(id)) throw new Error(usage);
  return id;
}

// Stricter than real email rules, on purpose: no quotes, spaces or semicolons.
export function safeEmail(email: string | undefined, usage: string): string {
  if (!email || !/^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/.test(email)) throw new Error(usage);
  return email.toLowerCase();
}

// cf d1 and cf kv act on the DEPLOYED resources unless told --local, the
// opposite of Wrangler, so every caller has to say which it means.
export function cf(args: string[], target: Target): string {
  const run = spawnSync("npx", ["cf", ...args, ...(target === "prod" ? [] : ["--local"])], { encoding: "utf8" });
  if (run.status !== 0) throw new Error(`cf failed:\n${run.stdout ?? ""}${run.stderr ?? ""}`);
  return run.stdout;
}

export function authSql<T>(sql: string, target: Target): T[] {
  const out = cf(["d1", "raw", resourceId("AUTH_DB"), "--sql", sql], target);
  // One result per statement; return the last one's rows. cf gives the column
  // names once and each row as a list, so put them back together.
  const results = JSON.parse(out.slice(out.indexOf("["))) as { results: { columns: string[]; rows: unknown[][] } }[];
  const last = results.at(-1)?.results;
  return (last?.rows ?? []).map((row) => Object.fromEntries(last!.columns.map((column, i) => [column, row[i]])) as T);
}
