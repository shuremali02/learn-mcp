// npm run neon:seed -- <companyId> [--replace] [prod]
//
// Copies the demo company's sample sales into YOUR company, in whichever
// database that company uses. Get your companyId from the who_am_i tool. It
// refuses to overwrite a company that already has sales unless you add
// --replace. Add `prod` for the deployed Worker's branches.
//
// It runs as the owner, which on Neon has BYPASSRLS, so it can read the demo
// company's rows and write yours in one go. The Worker can't: its connector
// role only ever sees one company.
import { databaseOf, main, parseArgs, withOwner } from "./databases.ts";

await main(async () => {
  const { target, rest } = parseArgs(process.argv.slice(2));
  const orgId = rest.find((a) => !a.startsWith("-"));
  if (!orgId) throw new Error("Usage: npm run neon:seed -- <companyId> [--replace] [prod]   (companyId comes from the who_am_i tool)");
  const { database, url } = await databaseOf(orgId, target);
  const copied = await withOwner(url, async (client) => {
    // The company ID is a parameter, never pasted into the SQL text.
    const { rows } = await client.query<{ copied: number }>("SELECT copy_demo_data($1, $2) AS copied", [orgId, rest.includes("--replace")]);
    return rows[0].copied;
  });
  console.log(`Copied ${copied} demo orders into company ${orgId}, in the ${database.name} database (${target}).`);
});
