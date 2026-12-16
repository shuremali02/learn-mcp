// npm run tenant:enterprise -- <companyId> [prod]
//
// Puts a NEW company on the enterprise tier: from now on its queries go to its
// own database. It moves no rows, so it refuses a company that already has
// some in the shared database. Run it before neon:seed.
import { ENTERPRISE, SHARED, main, ownerUrl, parseArgs, tablesWithRows, withOwner } from "./databases.ts";

await main(async () => {
  const { target, rest } = parseArgs(process.argv.slice(2));
  const [orgId] = rest;
  if (!orgId) throw new Error("Usage: npm run tenant:enterprise -- <companyId> [prod]   (companyId comes from the who_am_i tool)");
  await withOwner(ownerUrl(SHARED, target), async (client) => {
    const existing = (await tablesWithRows(client, orgId)).filter((t) => t.table !== "public.tenants");
    if (existing.length) {
      throw new Error(`Company ${orgId} already has rows in the shared database (${existing.map((t) => t.table).join(", ")}). Use a company with no data, or move its rows first.`);
    }
    // The unique index refuses a second company on the same dedicated database.
    await client.query(
      `INSERT INTO tenants (org_id, tier, database) VALUES ($1, 'enterprise', $2)
       ON CONFLICT (org_id) DO UPDATE SET tier = excluded.tier, database = excluded.database`,
      [orgId, ENTERPRISE.binding],
    );
  });
  console.log(`Company ${orgId} now uses the ${ENTERPRISE.name} database (${target}). To load sample data: npm run neon:seed -- ${orgId}${target === "prod" ? " prod" : ""}`);
});
