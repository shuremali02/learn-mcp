// npm run auth:verify-email -- <email> [prod]
//
// Marks one person's email address as verified, so they can accept an
// invitation. This server sends no email, so nobody can verify an address by
// themselves. Only run this once you KNOW the person owns the address (for
// example, they are you): it is what stops someone who signed up with another
// person's address from taking that person's invitation. See TENANCY.md.
import { authSql, safeEmail } from "./auth-db.ts";
import { main, parseArgs } from "./databases.ts";

await main(async () => {
  const { target, rest } = parseArgs(process.argv.slice(2));
  const email = safeEmail(rest[0], "Usage: npm run auth:verify-email -- <email> [prod]");
  const rows = authSql<{ email: string }>(`UPDATE "user" SET "emailVerified" = 1 WHERE "email" = '${email}' RETURNING "email"`, target);
  if (!rows.length) throw new Error(`Nobody has signed up with ${email} on ${target}.`);
  console.log(`${email} is verified on ${target}.`);
});
