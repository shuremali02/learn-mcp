// The one place the Worker talks to Postgres.
//
// Since step 6 the Worker reaches Neon only through Hyperdrive (the HYPERDRIVE
// binding) and holds no connection string of its own. Hyperdrive keeps a pool
// of warm connections to Neon close to the database, so opening a pg client
// per request is fast and Neon never runs out of connections. Hyperdrive logs
// in as the connector role (stockroom_app): it can read and write business
// rows but can't change the schema, TRUNCATE, or skip row-level security.
//
// Every tool goes through forTenant: one transaction, with the company set
// for that transaction only. Nothing else in src/ opens a connection.
import { env } from "cloudflare:workers";
import pg from "pg";

export type Db = pg.Client;

// Opens a client, runs the work and always closes it. Exported for the tests,
// which also connect as the owner; tools must use forTenant instead.
export async function withClient<T>(connectionString: string, work: (db: Db) => Promise<T>): Promise<T> {
  const client = new pg.Client({ connectionString });
  // Without a listener, a dropped connection is an unhandled 'error' event,
  // which crashes the whole request. With one, the query that was waiting
  // fails with a normal error the tool can report.
  let closing = false;
  client.on("error", (error) => {
    // The socket reports "closed" after we end it ourselves; that one is
    // expected, so only log errors that happen while we are working.
    if (!closing) console.error("Postgres connection error:", error.message);
  });
  await client.connect();
  try {
    return await work(client);
  } finally {
    closing = true;
    await client.end().catch(() => {});
  }
}

// Runs `work` as ONE company, inside one transaction (book lesson 19.9):
//   BEGIN
//   set_config('app.tenant_id', <company>, true)   -- true: this transaction only
//   ... the tool's queries ...
//   COMMIT (or ROLLBACK if anything failed, so a write never half-succeeds)
//
// The company is a parameter ($1), never pasted into the SQL, and it comes
// only from the verified token (tenant.ts), never from a tool argument.
// Because the setting is local to the transaction, a pooled connection that
// serves another company next carries nothing over.
export async function forTenant<T>(
  tenant: { orgId: string },
  work: (db: Db) => Promise<T>,
  connectionString: string = env.HYPERDRIVE.connectionString,
): Promise<T> {
  if (!tenant.orgId) throw new Error("forTenant needs a company");
  return withClient(connectionString, async (db) => {
    await db.query("BEGIN");
    try {
      await db.query("SELECT set_config('app.tenant_id', $1, true)", [tenant.orgId]);
      const result = await work(db);
      await db.query("COMMIT");
      return result;
    } catch (error) {
      await db.query("ROLLBACK").catch(() => {});
      throw error;
    }
  });
}
