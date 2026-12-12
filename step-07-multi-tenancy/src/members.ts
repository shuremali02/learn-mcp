// Inviting and removing members, for a company's admins.
//
// Better Auth's own invite and remove endpoints need a signed-in browser
// session, and a tool call only has the connector's token. So these functions
// write through Better Auth's database adapter instead. That skips its checks,
// so every check it would have made is made here. The company always comes from
// the tenant context, and people are named by email, never by an ID.
import type { Auth } from "./auth";
import { toRole, type Role, type TenantContext } from "./tenant";

type Adapter = Awaited<Auth["$context"]>["adapter"];
type User = { id: string; email: string; name: string };
type Member = { id: string; userId: string; role: string };

// Something the admin can fix or should know. The message is safe to show.
export class MemberInputError extends Error {}

const INVITATION_HOURS = 48;
const MAX_PENDING_INVITATIONS = 50;

// The tool checks the role too. This is the second lock, beside the write.
function requireAdmin(tenant: TenantContext): void {
  if (tenant.role !== "admin") throw new MemberInputError("Forbidden (403): only a company admin can do this.");
}

async function findMember(adapter: Adapter, orgId: string, email: string): Promise<{ user: User; member: Member } | null> {
  const user = await adapter.findOne<User>({ model: "user", where: [{ field: "email", value: email }] });
  if (!user) return null;
  const member = await adapter.findOne<Member>({
    model: "member",
    where: [{ field: "organizationId", value: orgId }, { field: "userId", value: user.id }],
  });
  return member ? { user, member } : null;
}

export async function inviteMember(
  auth: Auth,
  baseURL: string,
  tenant: TenantContext,
  input: { email: string; role: Role },
): Promise<{ email: string; role: Role; expiresAt: string; acceptUrl: string }> {
  requireAdmin(tenant);
  const { adapter } = await auth.$context;
  const email = input.email.trim().toLowerCase();
  if (await findMember(adapter, tenant.orgId, email)) throw new MemberInputError(`${email} is already a member of your company.`);

  const now = new Date();
  const pending = await adapter.findMany<{ id: string; email: string; expiresAt: Date }>({
    model: "invitation",
    where: [{ field: "organizationId", value: tenant.orgId }, { field: "status", value: "pending" }],
    limit: 500,
  });
  const live = pending.filter((i) => new Date(i.expiresAt) > now && i.email !== email);
  if (live.length >= MAX_PENDING_INVITATIONS) {
    throw new MemberInputError(`Your company already has ${live.length} open invitations, the most allowed. Wait for some to be accepted or to expire.`);
  }
  // A new invitation replaces an older one to the same person, so an old link
  // can't still carry a role the admin has since changed.
  for (const old of pending.filter((i) => i.email === email)) {
    await adapter.update({ model: "invitation", where: [{ field: "id", value: old.id }], update: { status: "canceled" } });
  }
  const expiresAt = new Date(now.getTime() + INVITATION_HOURS * 3_600_000);
  const invitation = await adapter.create<{ id: string }>({
    model: "invitation",
    data: { organizationId: tenant.orgId, email, role: input.role, status: "pending", expiresAt, createdAt: now, inviterId: tenant.userId },
  });
  return {
    email,
    role: input.role,
    expiresAt: expiresAt.toISOString(),
    acceptUrl: `${baseURL.replace(/\/$/, "")}/accept-invitation?invitation=${encodeURIComponent(invitation.id)}`,
  };
}

export async function removeMember(auth: Auth, tenant: TenantContext, input: { email: string }): Promise<{ email: string; name: string; role: Role }> {
  requireAdmin(tenant);
  const { adapter } = await auth.$context;
  const email = input.email.trim().toLowerCase();
  const found = await findMember(adapter, tenant.orgId, email);
  // The same words for someone in another company and for someone unknown.
  if (!found) throw new MemberInputError(`${email} is not a member of your company.`);
  // So a company always keeps at least the admin who is calling.
  if (found.user.id === tenant.userId) throw new MemberInputError("You can't remove yourself. Ask another admin of your company to do it.");

  // The membership goes first: from here on, their next call is refused.
  await adapter.delete({ model: "member", where: [{ field: "id", value: found.member.id }] });
  // Then what would let their AI apps ask for new tokens for this company.
  // Their connections to other companies are untouched (referenceId is the company).
  const theirs = [{ field: "userId", value: found.user.id }, { field: "referenceId", value: tenant.orgId }];
  await adapter.deleteMany({ model: "oauthRefreshToken", where: theirs });
  await adapter.deleteMany({ model: "oauthConsent", where: theirs });
  return { email, name: found.user.name, role: toRole(found.member.role) };
}
