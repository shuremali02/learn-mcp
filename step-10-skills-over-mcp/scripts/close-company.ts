// npm run tenant:close -- <companyId> [prod] [--yes]
//
// Closes a company for good: stops its access, then deletes its data in every
// store it used. Without --yes it only shows what would be deleted.
//
// The order matters. Access goes first (D1), so nothing writes new rows while
// the old ones are being deleted. At the end it counts again and fails if any
// row is left. People keep their accounts and their other companies.
import { authSql, cf, safeId } from "./auth-db.ts";
import { resourceId } from "./config-ids.ts";
import { SHARED, databaseOf, main, ownerUrl, parseArgs, tablesWithRows, withOwner } from "./databases.ts";

// Children before parents, so no foreign key is ever left dangling.
const DELETE_ORDER = [
  "public.policy_passages",
  "public.policy_documents",
  "public.order_items", "public.orders", "public.products", "public.categories", "public.customers",
  "staging.order_lines_2nf", "staging.orders_2nf", "staging.products_2nf", "staging.sales_1nf", "staging.flat_sales",
  "public.company_settings", "public.company_playbooks",
];

await main(async () => {
  const { target, rest } = parseArgs(process.argv.slice(2));
  const usage = "Usage: npm run tenant:close -- <companyId> [prod] [--yes]";
  const orgId = safeId(rest.find((a) => !a.startsWith("-")), usage);
  if (orgId === "demo") throw new Error("demo is the sample company that neon:seed copies from. Don't close it.");
  const { database, url } = await databaseOf(orgId, target);

  const [company] = authSql<{ name: string; members: number }>(
    `SELECT "name" AS name, (SELECT count(*) FROM "member" WHERE "organizationId" = '${orgId}') AS members FROM "organization" WHERE "id" = '${orgId}'`,
    target,
  );
  const before = await withOwner(url, (client) => tablesWithRows(client, orgId));
  console.log(`Company: ${company ? `${company.name}, ${company.members} member(s)` : "(no longer in the sign-in database)"}`);
  console.log(`Rows in the ${database.name} database (${target}):`);
  for (const t of before) console.log(`  ${t.table}: ${t.rows}`);
  const unknown = before.filter((t) => t.table !== "public.tenants" && !DELETE_ORDER.includes(t.table));
  if (unknown.length) throw new Error(`Add these tables to DELETE_ORDER first: ${unknown.map((t) => t.table).join(", ")}`);
  if (!rest.includes("--yes")) {
    console.log("\nNothing was deleted. This can't be undone: add --yes to close the company.");
    return;
  }

  // 1. Access: tokens and consents for this company, then the company itself
  //    (its members and invitations go with it).
  for (const table of ["oauthAccessToken", "oauthRefreshToken", "oauthConsent"]) {
    authSql(`DELETE FROM "${table}" WHERE "referenceId" = '${orgId}'`, target);
  }
  for (const table of ["invitation", "member"]) authSql(`DELETE FROM "${table}" WHERE "organizationId" = '${orgId}'`, target);
  authSql(`DELETE FROM "organization" WHERE "id" = '${orgId}'`, target);

  // 2. Its business data, all or nothing, then the counts again.
  const left = await withOwner(url, async (client) => {
    await client.query("BEGIN");
    for (const t of DELETE_ORDER) await client.query(`DELETE FROM ${t} WHERE org_id = $1`, [orgId]);
    await client.query("COMMIT");
    return (await tablesWithRows(client, orgId)).filter((t) => t.table !== "public.tenants");
  });
  if (left.length) throw new Error(`Rows are still there: ${left.map((t) => `${t.table} (${t.rows})`).join(", ")}`);

  // 3. The cached settings, and last the routing row: until everything else is
  //    gone, a second run must still find the right database.
  // cf puts the key in a URL, so its colons must be encoded.
  cf(["kv", "keys", "delete", encodeURIComponent(`org:${orgId}:settings`), "--namespace-id", resourceId("CONFIG")], target);
  await withOwner(ownerUrl(SHARED, target), (client) => client.query("DELETE FROM tenants WHERE org_id = $1", [orgId]));
  console.log(`\nClosed. No row of company ${orgId} is left in the ${database.name} database.`);
  if (database !== SHARED) console.log("Its dedicated Neon project, with its backups, is yours to delete in the Neon console.");
});
