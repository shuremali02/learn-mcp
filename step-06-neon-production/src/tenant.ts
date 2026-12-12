// Who is calling: turns a verified access token into the identity the tools use.
//
// The rules (book lessons 18.7 and 18.10):
//   - The user comes from the token's subject (sub), and the company from the
//     org_id claim, chosen by the user when they connected. Never from a tool
//     argument: the model's arguments are untrusted input.
//   - The role is NOT trusted from the token. It is read from the member table
//     on every request, so removing or demoting someone takes effect on their
//     very next call, not when their token expires.

// The verified JWT payload that requireMcpAuth hands us.
type TokenClaims = Record<string, unknown>;

export type Role = "admin" | "member";

export type Identity = {
  userId: string;
  orgId: string;
  role: Role;
  // The AI app (OAuth client) that holds the token, e.g. ChatGPT's CIMD URL.
  clientId: string;
};

export type IdentityResult = { ok: true; identity: Identity } | { ok: false; reason: string };

// Better Auth stores a member's roles as text, comma-separated when there are
// several. Anyone who is "admin" or "owner" gets admin rights here.
export function toRole(stored: string): Role {
  const roles = stored.split(",").map((r) => r.trim());
  return roles.includes("admin") || roles.includes("owner") ? "admin" : "member";
}

export async function resolveIdentity(db: D1Database, claims: TokenClaims): Promise<IdentityResult> {
  const userId = claims.sub;
  const orgId = claims.org_id;
  const clientId = typeof claims.azp === "string" ? claims.azp : String(claims.client_id ?? "");
  if (typeof userId !== "string" || !userId) return { ok: false, reason: "The token has no user." };
  if (typeof orgId !== "string" || !orgId) {
    return { ok: false, reason: "The token has no company. Disconnect and connect again to choose a company." };
  }
  const row = await db
    .prepare('SELECT "role" FROM "member" WHERE "userId" = ? AND "organizationId" = ?')
    .bind(userId, orgId)
    .first<{ role: string }>();
  if (!row) return { ok: false, reason: "You are no longer a member of this company. Ask its admin to add you back." };
  return { ok: true, identity: { userId, orgId, role: toRole(row.role), clientId } };
}

export type Profile = { name: string; email: string; companyName: string };

// The names behind the caller's IDs, so who_am_i can show "Maryam, Maryam's
// company" instead of two random strings. Both IDs come from the identity.
export async function getProfile(db: D1Database, identity: Identity): Promise<Profile> {
  const row = await db
    .prepare('SELECT u."name" AS name, u."email" AS email, o."name" AS companyName FROM "user" u, "organization" o WHERE u."id" = ? AND o."id" = ?')
    .bind(identity.userId, identity.orgId)
    .first<Profile>();
  return row ?? { name: "", email: "", companyName: "" };
}

export type CompanyMember ={ userId: string; name: string; email: string; role: Role; joinedAt: string };

// Members of one company. orgId must come from a resolved Identity, never from input.
export async function listCompanyMembers(db: D1Database, orgId: string): Promise<CompanyMember[]> {
  const { results } = await db
    .prepare(
      'SELECT u."id" AS userId, u."name" AS name, u."email" AS email, m."role" AS role, m."createdAt" AS joinedAt ' +
        'FROM "member" m JOIN "user" u ON u."id" = m."userId" WHERE m."organizationId" = ? ORDER BY m."createdAt" LIMIT 200',
    )
    .bind(orgId)
    .all<{ userId: string; name: string; email: string; role: string; joinedAt: string | number }>();
  return results.map((r) => ({
    userId: r.userId,
    name: r.name,
    email: r.email,
    role: toRole(r.role),
    joinedAt: new Date(r.joinedAt).toISOString(),
  }));
}
