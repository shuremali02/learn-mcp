// npm run neon:connector -- dev | prod
//
// Lets the connector role (stockroom_app, made by migration 0006) log in, with
// a new random password, on one branch. Run it after `npm run neon:migrate`
// on that branch.
//
//   dev   writes the connector's connection string for the step-06-dev branch
//         into .env, as CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE,
//         which `npm run dev` gives to the HYPERDRIVE binding.
//   prod  creates the Hyperdrive config for the step-06 branch (query caching
//         OFF) and writes its id into wrangler.jsonc, or, if it exists
//         already, updates it with the new password. The password goes
//         straight to Wrangler and is never printed.
//
// The password is never written to a committed file or shown on screen.
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import pg from "pg";
import { ownerUrl } from "./target.ts";

const ROLE = "stockroom_app";
const LOCAL_VAR = "CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE";
const HYPERDRIVE_NAME = "learn-mcp-step-06";

const args = process.argv.slice(2);
if (!args.includes("dev") && !args.includes("prod")) {
  console.error("Usage: npm run neon:connector -- dev   or   npm run neon:connector -- prod");
  process.exit(1);
}
const { target, url } = ownerUrl(args);

// 32 random bytes, URL-safe, so the password needs no escaping in a URL.
const password = randomBytes(32).toString("base64url");

const client = new pg.Client({ connectionString: url });
client.on("error", (error) => console.error("Postgres connection error:", error.message));
await client.connect();
try {
  const { rows } = await client.query<{ rolbypassrls: boolean }>("SELECT rolbypassrls FROM pg_roles WHERE rolname = $1", [ROLE]);
  if (rows.length === 0) throw new Error(`The role ${ROLE} doesn't exist on this branch yet. Run npm run neon:migrate${target === "prod" ? " -- prod" : ""} first.`);
  if (rows[0].rolbypassrls) throw new Error(`The role ${ROLE} has BYPASSRLS, which would skip every policy. Don't use it; check migration 0006.`);
  // ALTER ROLE can't take $1 parameters, so the password is quoted by pg.
  await client.query(`ALTER ROLE ${ROLE} LOGIN PASSWORD ${client.escapeLiteral(password)}`);
} catch (error) {
  console.error((error as Error).message);
  process.exit(1);
} finally {
  await client.end();
}

// The same host and database as the owner's string, as the connector.
const connector = new URL(url);
connector.username = ROLE;
connector.password = password;
// pg checks the certificate locally; Hyperdrive always uses TLS to Neon and
// takes the string without options.
connector.search = target === "dev" ? "?sslmode=verify-full" : "";

if (target === "dev") {
  const lines = existsSync(".env") ? readFileSync(".env", "utf8").split(/\r?\n/) : [];
  const entry = `${LOCAL_VAR}=${connector.href}`;
  const at = lines.findIndex((l) => l.startsWith(`${LOCAL_VAR}=`));
  if (at >= 0) lines[at] = entry;
  else lines.push(entry);
  writeFileSync(".env", lines.join("\n"));
  console.log(`${ROLE} can log in on ${connector.host}. Its connection string is in .env as ${LOCAL_VAR}.`);
} else {
  // Hand the new string straight to Wrangler, so the password is never shown
  // on screen (where it could end up copied into a chat or a screenshot).
  // The first run creates the Hyperdrive config, with query caching OFF, and
  // writes its id into wrangler.jsonc; later runs update it with the new
  // password.
  const config = readFileSync("wrangler.jsonc", "utf8");
  const existing = config.match(/"binding": "HYPERDRIVE",\s*"id": "([0-9a-f]{32})"/)?.[1];
  const wranglerArgs = existing
    ? ["wrangler", "hyperdrive", "update", existing, `--connection-string=${connector.href}`, "--caching-disabled"]
    : ["wrangler", "hyperdrive", "create", HYPERDRIVE_NAME, `--connection-string=${connector.href}`, "--caching-disabled"];
  console.log(`${ROLE} can log in on ${connector.host}. ${existing ? `Updating Hyperdrive ${existing}` : `Creating Hyperdrive ${HYPERDRIVE_NAME}`} (caching off)...`);
  const run = spawnSync("npx", wranglerArgs, { encoding: "utf8" });
  // Just in case Wrangler repeats the string, hide the password.
  const output = `${run.stdout ?? ""}${run.stderr ?? ""}`.replaceAll(password, "********");
  console.log(output);
  if (run.status !== 0) {
    console.error("Wrangler failed (see above). The role has a new password, so just run this script again once it is fixed.");
    process.exit(1);
  }
  if (!existing) {
    const id = output.match(/"id":\s*"([0-9a-f]{32})"/)?.[1];
    if (!id) {
      console.error("Hyperdrive was created, but its id wasn't in Wrangler's output. Copy the id into wrangler.jsonc by hand.");
      process.exit(1);
    }
    writeFileSync("wrangler.jsonc", config.replace('"id": "REPLACE-WITH-HYPERDRIVE-ID"', `"id": "${id}"`));
    console.log(`Hyperdrive ${id} is in wrangler.jsonc. Next: npm run deploy.`);
  }
}
