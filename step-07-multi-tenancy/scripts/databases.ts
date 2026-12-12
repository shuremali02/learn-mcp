// Which Neon databases a script works on, as the OWNER role.
//
// There is one entry per tenant database: the shared one, and one for each
// enterprise company. Add a line here when an enterprise company gets its own
// database, and every script covers it from then on.
//
//   (nothing) or dev   the step-07-dev branches
//   prod               the step-07 branches the deployed Worker uses
//
// The strings come from .env (git-ignored), read by `node --env-file-if-exists=.env`,
// so you never paste a password into a command. Only these scripts use the
// owner's strings; the Worker connects through Hyperdrive as the connector role.
import { setDefaultAutoSelectFamilyAttemptTimeout } from "node:net";
import pg from "pg";

// Node gives each of a host's addresses only a quarter of a second to answer,
// which a slow home connection can miss (ETIMEDOUT). Allow five.
setDefaultAutoSelectFamilyAttemptTimeout(5_000);

export type Target = "dev" | "prod";
export type TenantDatabase = { name: string; binding: string; hyperdrive: string; devVar: string; prodVar: string };

export const SHARED: TenantDatabase = {
  name: "shared",
  binding: "HYPERDRIVE",
  hyperdrive: "learn-mcp-step-07",
  devVar: "DATABASE_URL",
  prodVar: "PROD_DATABASE_URL",
};
export const ENTERPRISE: TenantDatabase = {
  name: "enterprise",
  binding: "HYPERDRIVE_ENTERPRISE",
  hyperdrive: "learn-mcp-step-07-enterprise",
  devVar: "ENTERPRISE_DATABASE_URL",
  prodVar: "ENTERPRISE_PROD_DATABASE_URL",
};
export const TENANT_DATABASES = [SHARED, ENTERPRISE];

export function parseArgs(args: string[]): { target: Target; rest: string[] } {
  return { target: args.includes("prod") ? "prod" : "dev", rest: args.filter((a) => a !== "prod" && a !== "dev") };
}

export function ownerUrl(database: TenantDatabase, target: Target): string {
  const name = target === "prod" ? database.prodVar : database.devVar;
  const url = process.env[name];
  if (!url || !url.startsWith("postgres") || url.includes("@HOST/")) {
    throw new Error(`${name} is not set. Put the owner's connection string in .env (see .env.example).`);
  }
  return url;
}

// All of them, or an error before anything is touched. Two names for the same
// database would mean the "dedicated" company isn't separate at all.
export function ownerUrls(target: Target): { database: TenantDatabase; url: string }[] {
  const all = TENANT_DATABASES.map((database) => ({ database, url: ownerUrl(database, target) }));
  const places = new Set(all.map(({ url }) => new URL(url).host + new URL(url).pathname));
  if (places.size !== all.length) throw new Error("Two tenant databases in .env point at the same place. Each needs its own.");
  return all;
}

export async function withOwner<T>(url: string, work: (client: pg.Client) => Promise<T>): Promise<T> {
  const client = new pg.Client({ connectionString: url });
  // Log a dropped connection instead of crashing with an unhandled error.
  client.on("error", (error) => console.error("Postgres connection error:", error.message));
  await client.connect();
  try {
    return await work(client);
  } finally {
    await client.end();
  }
}

// Which database holds this company's rows, from the shared tenants table.
export async function databaseOf(orgId: string, target: Target): Promise<{ database: TenantDatabase; url: string }> {
  const binding = await withOwner(ownerUrl(SHARED, target), async (client) => {
    const { rows } = await client.query<{ database: string }>("SELECT database FROM tenants WHERE org_id = $1", [orgId]);
    return rows[0]?.database ?? SHARED.binding;
  });
  const database = TENANT_DATABASES.find((d) => d.binding === binding);
  if (!database) throw new Error(`Company ${orgId} uses ${binding}, which scripts/databases.ts doesn't list.`);
  return { database, url: ownerUrl(database, target) };
}

// Every table that holds companies' rows, asked from the database's own
// catalog, so a table added by a later migration is never forgotten.
export async function tablesWithRows(client: pg.Client, orgId: string): Promise<{ table: string; rows: number }[]> {
  const tables = await client.query<{ t: string }>(
    `SELECT format('%I.%I', n.nspname, c.relname) AS t
     FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE c.relkind = 'r' AND n.nspname IN ('public', 'staging')
       AND EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid = c.oid AND a.attname = 'org_id' AND NOT a.attisdropped)
     ORDER BY 1`,
  );
  const found: { table: string; rows: number }[] = [];
  for (const { t } of tables.rows) {
    const { rows } = await client.query<{ n: number }>(`SELECT count(*)::int AS n FROM ${t} WHERE org_id = $1`, [orgId]);
    if (rows[0].n) found.push({ table: t, rows: rows[0].n });
  }
  return found;
}

// Prints an error's message, never a stack that could show a connection string.
export async function main(work: () => Promise<void>): Promise<void> {
  try {
    await work();
  } catch (error) {
    console.error((error as Error).message);
    process.exitCode = 1;
  }
}
