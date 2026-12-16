// The tenant context: which company, user, role and tier a request is for.
// Resolved ONCE per request, from the verified token, and handed to every tool.
//
// The rules (book lessons 18.7, 18.10 and 18.12):
//   - The user comes from the token's subject (sub), and the company from the
//     org_id claim, chosen by the user when they connected. Never from a tool
//     argument: the model's arguments are untrusted input.
//   - The role is NOT trusted from the token. It is read from the member table
//     on every request, so removing or demoting someone takes effect on their
//     very next call, not when their token expires.
//   - The tier and database are read from the tenants table (router.ts). Tools
//     never look at them; only the router does.
//   - Every name the server stores or sends something under starts with the
//     company, built by the helpers at the bottom of this file.
import { z } from "zod";
import { lookUpPlacement, type Placement } from "./router";

// The verified JWT payload that requireMcpAuth hands us.
type TokenClaims = Record<string, unknown>;

export type Role = "admin" | "member";

export type TenantContext = Placement & {
  orgId: string;
  userId: string;
  role: Role;
  // One ID per request, to follow it through logs and, later, queues and jobs.
  requestId: string;
  // The AI app (OAuth client) that holds the token, e.g. ChatGPT's CIMD URL.
  clientId: string;
};

export type TenantResult = { ok: true; tenant: TenantContext } | { ok: false; reason: string };

// Better Auth stores a member's roles as text, comma-separated when there are
// several. Anyone who is "admin" or "owner" gets admin rights here.
export function toRole(stored: string): Role {
  const roles = stored.split(",").map((r) => r.trim());
  return roles.includes("admin") || roles.includes("owner") ? "admin" : "member";
}

export async function resolveTenant(db: D1Database, claims: TokenClaims): Promise<TenantResult> {
  const userId = claims.sub;
  const orgId = claims.org_id;
  const clientId = typeof claims.azp === "string" ? claims.azp : String(claims.client_id ?? "");
  if (typeof userId !== "string" || !userId) return { ok: false, reason: "The token has no user." };
  if (typeof orgId !== "string" || !orgId) {
    return { ok: false, reason: "The token has no company. Disconnect and connect again to choose a company." };
  }
  // Membership first: someone who is not a member never reaches Neon.
  const row = await db
    .prepare('SELECT "role" FROM "member" WHERE "userId" = ? AND "organizationId" = ?')
    .bind(userId, orgId)
    .first<{ role: string }>();
  if (!row) return { ok: false, reason: "You are no longer a member of this company. Ask its admin to add you back." };
  const placement = await lookUpPlacement(orgId);
  return { ok: true, tenant: { orgId, userId, role: toRole(row.role), requestId: crypto.randomUUID(), clientId, ...placement } };
}

export type Profile = { name: string; email: string; companyName: string };

// The names behind the caller's IDs, so who_am_i can show "Maryam, Maryam's
// company" instead of two random strings. Both IDs come from the tenant.
export async function getProfile(db: D1Database, tenant: TenantContext): Promise<Profile> {
  const row = await db
    .prepare('SELECT u."name" AS name, u."email" AS email, o."name" AS companyName FROM "user" u, "organization" o WHERE u."id" = ? AND o."id" = ?')
    .bind(tenant.userId, tenant.orgId)
    .first<Profile>();
  return row ?? { name: "", email: "", companyName: "" };
}

export type CompanyMember = { userId: string; name: string; email: string; role: Role; joinedAt: string };

// Members of one company. orgId must come from the resolved tenant context, never from input.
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

export type MyCompany = { name: string; role: Role; current: boolean };

// Every company the caller belongs to. The only query that looks beyond the
// current company, and it shows the caller's OWN memberships: names and roles,
// no IDs, because no tool accepts one.
export async function listMyCompanies(db: D1Database, tenant: TenantContext): Promise<MyCompany[]> {
  const { results } = await db
    .prepare(
      'SELECT o."id" AS id, o."name" AS name, m."role" AS role FROM "member" m JOIN "organization" o ON o."id" = m."organizationId" ' +
        'WHERE m."userId" = ? ORDER BY o."name", o."id" LIMIT 100',
    )
    .bind(tenant.userId)
    .all<{ id: string; name: string; role: string }>();
  return results.map((r) => ({ name: r.name, role: toRole(r.role), current: r.id === tenant.orgId }));
}

// ---------- Tenant-scoped names, reused by every later step ----------

// IDs become part of a name, so refuse any character that could change its
// shape (":" separates the parts).
function safeId(id: string, what: string): string {
  if (!/^[A-Za-z0-9_-]+$/.test(id)) throw new Error(`Not a valid ${what} ID`);
  return id;
}

// KV keys, cache entries and log fields: org:<orgId>:<part>:<part>...
// Parts are escaped, so ("a:b") and ("a", "b") can't become the same key.
export function tenantKey(ctx: { orgId: string }, ...parts: [string, ...string[]]): string {
  if (parts.some((p) => !p)) throw new Error("tenantKey needs non-empty parts");
  return ["org", safeId(ctx.orgId, "company"), ...parts.map(encodeURIComponent)].join(":");
}

// Durable Object names (step 11 on): one object per user per company.
export function tenantObjectName(ctx: { orgId: string; userId: string }): string {
  return `org:${safeId(ctx.orgId, "company")}:user:${safeId(ctx.userId, "user")}`;
}

// What every queue message, Workflow run, task and event will carry (step 12
// on). It deliberately holds no role: whoever handles it later must look the
// role up again, because the user may have been removed or demoted since.
export const TenantEnvelopeSchema = z.strictObject({
  orgId: z.string().min(1),
  userId: z.string().min(1),
  requestId: z.string().min(1),
});
export type TenantEnvelope = z.infer<typeof TenantEnvelopeSchema>;

export function tenantEnvelope(ctx: TenantEnvelope): TenantEnvelope {
  return { orgId: ctx.orgId, userId: ctx.userId, requestId: ctx.requestId };
}
