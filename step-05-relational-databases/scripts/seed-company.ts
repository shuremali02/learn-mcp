// npm run neon:seed -- <companyId> [--replace]
//
// Copies the demo company's sample sales into YOUR company, so the tools have
// data to answer from when you sign in. Get your companyId from the who_am_i
// tool in Claude or ChatGPT. It refuses to overwrite a company that already
// has sales unless you add --replace.
import pg from "pg";

const [orgId, flag] = process.argv.slice(2);
const url = process.env.DATABASE_URL;
if (!url || !url.startsWith("postgres")) {
  console.error("DATABASE_URL is not set. Put your Neon connection string in .dev.vars (see .dev.vars.example).");
  process.exit(1);
}
if (!orgId || orgId.startsWith("-")) {
  console.error("Usage: npm run neon:seed -- <companyId> [--replace]   (companyId comes from the who_am_i tool)");
  process.exit(1);
}

const client = new pg.Client({ connectionString: url });
client.on("error", (error) => console.error("Postgres connection error:", error.message));
await client.connect();
try {
  // The company ID is a parameter, never pasted into the SQL text.
  const { rows } = await client.query<{ copied: number }>("SELECT copy_demo_data($1, $2) AS copied", [orgId, flag === "--replace"]);
  console.log(`Copied ${rows[0].copied} demo orders into company ${orgId} on ${new URL(url).host}.`);
} catch (error) {
  console.error((error as Error).message);
  process.exitCode = 1;
} finally {
  await client.end();
}
