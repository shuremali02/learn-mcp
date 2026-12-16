// npm run neon:connector -- dev | prod
//
// Lets the connector role (stockroom_app, made by migration 0006) log in, with
// a new random password, on EVERY tenant database. Each database gets its own
// password. Run it after `npm run neon:migrate` on the same target.
//
//   dev   writes the connector's connection strings for the dev branches into
//         .env, as CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_<binding>,
//         which `npm run dev` gives to the Hyperdrive bindings.
//   prod  creates one Hyperdrive config per database (query caching OFF) and
//         writes its id into cloudflare.config.ts, or, if it exists already, updates
//         it with the new password.
//
// No password is ever written to a committed file or shown on screen.
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { findId, saveId } from "./config-ids.ts";
import { main, ownerUrls, withOwner, type Target, type TenantDatabase } from "./databases.ts";

const ROLE = "stockroom_app";

// Gives the role a new password on one database; returns how to log in with it.
async function newLogin(url: string, target: Target): Promise<{ connector: URL; password: string }> {
  // 32 random bytes, URL-safe, so the password needs no escaping in a URL.
  const password = randomBytes(32).toString("base64url");
  await withOwner(url, async (client) => {
    const { rows } = await client.query<{ rolbypassrls: boolean }>("SELECT rolbypassrls FROM pg_roles WHERE rolname = $1", [ROLE]);
    if (rows.length === 0) throw new Error(`The role ${ROLE} doesn't exist there yet. Run npm run neon:migrate${target === "prod" ? " -- prod" : ""} first.`);
    if (rows[0].rolbypassrls) throw new Error(`The role ${ROLE} has BYPASSRLS, which would skip every policy. Don't use it; check migration 0006.`);
    // ALTER ROLE can't take $1 parameters, so the password is quoted by pg.
    await client.query(`ALTER ROLE ${ROLE} LOGIN PASSWORD ${client.escapeLiteral(password)}`);
  });
  // The same host and database as the owner's string, as the connector.
  const connector = new URL(url);
  connector.username = ROLE;
  connector.password = password;
  // pg checks the certificate locally; Hyperdrive always uses TLS to Neon and
  // takes the string without options.
  connector.search = target === "dev" ? "?sslmode=verify-full" : "";
  return { connector, password };
}

function saveLocally(database: TenantDatabase, connector: URL): void {
  const name = `CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_${database.binding}`;
  const lines = existsSync(".env") ? readFileSync(".env", "utf8").split(/\r?\n/) : [];
  const entry = `${name}=${connector.href}`;
  const at = lines.findIndex((l) => l.startsWith(`${name}=`));
  if (at >= 0) lines[at] = entry;
  else lines.push(entry);
  writeFileSync(".env", lines.join("\n"));
  console.log(`${database.name}: ${ROLE} can log in on ${connector.host}. Its connection string is in .env as ${name}.`);
}

// Hands the new login straight to the Cloudflare CLI, so the password is never
// shown on screen (where it could end up copied into a chat or a screenshot).
function saveInHyperdrive(database: TenantDatabase, connector: URL, password: string): void {
  const existing = findId(database.binding);
  const body = {
    name: database.hyperdrive,
    origin: {
      scheme: "postgres",
      host: connector.hostname,
      port: Number(connector.port || 5432),
      database: connector.pathname.slice(1),
      user: ROLE,
      password,
    },
    // Off: the cache doesn't know which company a query ran for.
    caching: { disabled: true },
  };
  const what = existing ? ["edit", existing] : ["create"];
  console.log(`${database.name}: ${ROLE} can log in on ${connector.host}. Hyperdrive ${what.join(" ")} (caching off)...`);
  const run = spawnSync("npx", ["cf", "hyperdrive", ...what, "--body", JSON.stringify(body)], { encoding: "utf8" });
  // Just in case cf repeats the request, hide the password.
  const output = `${run.stdout ?? ""}${run.stderr ?? ""}`.replaceAll(password, "********");
  if (run.status !== 0) throw new Error(`${output}\ncf failed (see above). The role has a new password, so just run this script again once it is fixed.`);
  if (!existing) {
    const id = output.match(/"id":\s*"([0-9a-f]{32})"/)?.[1];
    if (!id) throw new Error(`${output}\nHyperdrive was created, but its id wasn't in cf's output. Copy the id into cloudflare.config.ts by hand.`);
    saveId(database.binding, id);
    console.log(`${database.name}: Hyperdrive ${id} is in cloudflare.config.ts.`);
  }
}

await main(async () => {
  const [arg] = process.argv.slice(2);
  if (arg !== "dev" && arg !== "prod") throw new Error("Usage: npm run neon:connector -- dev   or   npm run neon:connector -- prod");
  for (const { database, url } of ownerUrls(arg)) {
    const { connector, password } = await newLogin(url, arg);
    if (arg === "dev") saveLocally(database, connector);
    else saveInHyperdrive(database, connector, password);
  }
});
