// The tenant router: the ONE place that turns a company into a database.
//
//   shared tier      -> HYPERDRIVE, the shared database, with many companies
//                       kept apart by row-level security
//   enterprise tier  -> that company's own Hyperdrive binding and database
//
// Both run the same migrations and both go through forTenant, so row-level
// security guards the dedicated database as well. Tools call withTenantDb and
// never learn which one they reached.
import { env } from "cloudflare:workers";
import { forTenant, type Db } from "./db";

export type Tier = "shared" | "enterprise";
export type Placement = { tier: Tier; database: string };

// The dedicated databases this Worker is bound to. A new enterprise company
// needs a Hyperdrive binding in cloudflare.config.ts and a line here.
const DEDICATED: Record<string, () => Hyperdrive> = {
  HYPERDRIVE_ENTERPRISE: () => env.HYPERDRIVE_ENTERPRISE,
};

export const PLACEMENT_SQL = "SELECT tier, database FROM tenants WHERE org_id = $1";

// Read from the shared database on every request, never cached: a stale answer
// would send a company's rows to the wrong database.
// No row means the shared tier (see migration 0008).
export async function lookUpPlacement(orgId: string): Promise<Placement> {
  const row = await forTenant(
    { orgId },
    async (db) => (await db.query<Placement>(PLACEMENT_SQL, [orgId])).rows[0],
    env.HYPERDRIVE.connectionString,
  );
  return row ? { tier: row.tier, database: row.database } : { tier: "shared", database: "HYPERDRIVE" };
}

// Fails closed: an enterprise company whose binding is missing gets an error,
// never the shared database.
export function connectionStringFor(placement: Placement): string {
  if (placement.tier === "shared" && placement.database === "HYPERDRIVE") return env.HYPERDRIVE.connectionString;
  const dedicated = placement.tier === "enterprise" && Object.hasOwn(DEDICATED, placement.database) ? DEDICATED[placement.database]() : undefined;
  if (!dedicated) throw new Error(`No database is bound for tier ${placement.tier} (${placement.database})`);
  return dedicated.connectionString;
}

// Runs a tool's queries as the caller's company, in the caller's database.
export async function withTenantDb<T>(tenant: Placement & { orgId: string; requestId: string }, work: (db: Db) => Promise<T>): Promise<T> {
  const connectionString = connectionStringFor(tenant);
  // Lets the Worker's logs show which database a company's call reached.
  console.log(JSON.stringify({ event: "tenant_db", tenant: `org:${tenant.orgId}`, requestId: tenant.requestId, database: tenant.database }));
  return forTenant(tenant, work, connectionString);
}
