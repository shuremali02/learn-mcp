// npm run neon:migrate [-- prod]
//
// Applies the numbered SQL files in db/migrations/ to EVERY tenant database,
// as the owner role: the dev branches by default, or the deployed ones with
// `-- prod` (see databases.ts). If one database fails, the others still run,
// and the script ends with an error that names the one left behind.
import { main, ownerUrls, parseArgs, withOwner } from "./databases.ts";
import { applyMigrations, readMigrations } from "./migrations.ts";

await main(async () => {
  const { target } = parseArgs(process.argv.slice(2));
  const migrations = await readMigrations();
  const behind: string[] = [];
  for (const { database, url } of ownerUrls(target)) {
    // Show which host we are about to change, never the password.
    console.log(`\n${database.name} (${target}): ${new URL(url).host}`);
    try {
      const applied = await withOwner(url, (client) => applyMigrations(client, migrations, console.log));
      console.log(applied.length ? `Applied ${applied.length} migration(s).` : "Nothing to do: every migration has already run.");
    } catch (error) {
      console.error((error as Error).message);
      behind.push(database.name);
    }
  }
  if (behind.length) throw new Error(`\nNOT up to date: ${behind.join(", ")}. Fix the error above and run this again.`);
  console.log(`\nEvery tenant database is at ${migrations.at(-1)?.name}.`);
});
