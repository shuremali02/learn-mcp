// npm run db:migrate:local   or   npm run db:migrate:remote
//
// Applies the SQL files in migrations/ to the sign-in database (D1). cf needs
// the database's ID, which config-ids.ts reads from cloudflare.config.ts.
import { cf } from "./auth-db.ts";
import { resourceId } from "./config-ids.ts";
import { main, parseArgs } from "./databases.ts";

await main(async () => {
  const { target } = parseArgs(process.argv.slice(2));
  console.log(cf(["d1", "migrations", "apply", resourceId("AUTH_DB"), "--dir", "migrations"], target));
});
