// npm run neon:seed -- <companyId> [--replace] [prod]
//
// Copies the demo company's sample sales into YOUR company, so the tools have
// data to answer from when you sign in. Get your companyId from the who_am_i
// tool in Claude or ChatGPT. It refuses to overwrite a company that already
// has sales unless you add --replace. Add `prod` for the deployed Worker's
// branch (step-06); without it, the dev branch.
//
// It runs as the owner, which on Neon has BYPASSRLS, so it can read the demo
// company's rows and write yours in one go (see NOTES.md). The Worker can't:
// its connector role only ever sees one company.
import pg from "pg";
import { ownerUrl } from "./target.ts";

const { target, url, rest } = ownerUrl(process.argv.slice(2));
const [orgId, flag] = rest;
if (!orgId || orgId.startsWith("-")) {
  console.error("Usage: npm run neon:seed -- <companyId> [--replace] [prod]   (companyId comes from the who_am_i tool)");
  process.exit(1);
}

const client = new pg.Client({ connectionString: url });
client.on("error", (error) => console.error("Postgres connection error:", error.message));
await client.connect();
try {
  // The company ID is a parameter, never pasted into the SQL text.
  const { rows } = await client.query<{ copied: number }>("SELECT copy_demo_data($1, $2) AS copied", [orgId, flag === "--replace"]);
  console.log(`Copied ${rows[0].copied} demo orders into company ${orgId} on ${target} (${new URL(url).host}).`);
} catch (error) {
  console.error((error as Error).message);
  process.exitCode = 1;
} finally {
  await client.end();
}
