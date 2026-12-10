// The one place the Worker opens a Postgres connection to Neon.
//
// pg (node-postgres) is the driver Neon recommends with Hyperdrive, which
// step 6 adds; it runs on Workers through Node.js compatibility, and we use
// the same driver in the migration scripts. For now every call opens its own
// connection and closes it when done: nothing is kept between requests, and
// a Worker may not reuse a connection across requests anyway. Hyperdrive will
// make these connections fast by pooling them on Cloudflare's side.
import pg from "pg";

export type Db = pg.Client;

export async function withDb<T>(connectionString: string, work: (db: Db) => Promise<T>): Promise<T> {
  const client = new pg.Client({ connectionString });
  // Without a listener, a dropped connection is an unhandled 'error' event,
  // which crashes the whole request. With one, it is logged, and the query
  // that was waiting fails with a normal error the tool can report.
  let closing = false;
  client.on("error", (error) => {
    // On Workers the socket reports "closed" after we end it ourselves; that
    // one is expected, so only log errors that happen while we are working.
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
