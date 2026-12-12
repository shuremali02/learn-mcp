// Which Neon branch a script works on, as the OWNER role.
//
//   npm run neon:migrate            -> DATABASE_URL       (the step-06-dev branch)
//   npm run neon:migrate -- prod    -> PROD_DATABASE_URL  (the step-06 branch the deployed Worker uses)
//
// The strings come from .env (git-ignored), read by `node --env-file-if-exists=.env`,
// so you never paste a password into a command. Only these scripts use the
// owner's string; the Worker connects through Hyperdrive as the connector role.
export type Target = "dev" | "prod";

export function ownerUrl(args: string[]): { target: Target; url: string; rest: string[] } {
  const target: Target = args.includes("prod") ? "prod" : "dev";
  const name = target === "prod" ? "PROD_DATABASE_URL" : "DATABASE_URL";
  const url = process.env[name];
  if (!url || !url.startsWith("postgres") || url.includes("@HOST/")) {
    console.error(`${name} is not set. Put the owner's Neon connection string for the ${target === "prod" ? "step-06" : "step-06-dev"} branch in .env (see .env.example).`);
    process.exit(1);
  }
  return { target, url, rest: args.filter((a) => a !== "prod" && a !== "dev") };
}
