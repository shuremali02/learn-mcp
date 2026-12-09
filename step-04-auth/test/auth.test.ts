import { exports, env } from "cloudflare:workers";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { fetchClientMetadataResource, isRefusedHost } from "../src/cimd-fetch";
import { BASE, connect, mcp, rpc, type Connection } from "./helpers";

const get = (path: string) => exports.default.fetch(`${BASE}${path}`);
const callTool = (token: string, id: number, name: string, args: Record<string, unknown> = {}) =>
  rpc(token, id, "tools/call", { name, arguments: args }, name);

describe("discovery: how a client finds where to sign in", () => {
  it("answers /mcp without a token with a 401 that points to the resource metadata", async () => {
    const reply = await mcp(null, 1, "tools/list", {});
    expect(reply.status).toBe(401);
    expect(reply.headers.get("www-authenticate")).toContain(`resource_metadata="${BASE}/.well-known/oauth-protected-resource/mcp"`);
  });

  it("publishes protected-resource metadata naming /mcp and our auth server", async () => {
    const metadata = await (await get("/.well-known/oauth-protected-resource/mcp")).json<Record<string, unknown>>();
    expect(metadata.resource).toBe(`${BASE}/mcp`);
    expect(metadata.authorization_servers).toEqual([`${BASE}/api/auth`]);
  });

  it("publishes auth-server metadata with CIMD preferred and registration as a fallback", async () => {
    const metadata = await (await get("/.well-known/oauth-authorization-server/api/auth")).json<Record<string, unknown>>();
    expect(metadata.issuer).toBe(`${BASE}/api/auth`);
    expect(metadata.client_id_metadata_document_supported).toBe(true);
    expect(metadata.registration_endpoint).toBe(`${BASE}/api/auth/oauth2/register`);
    expect(metadata.code_challenge_methods_supported).toContain("S256");
  });

  it("refuses a made-up token and a token whose payload was changed", async () => {
    expect((await mcp("not-a-real-token", 2, "tools/list", {})).status).toBe(401);
    const { token } = await connect("tamper@example.com");
    const [header, payload, signature] = token.split(".");
    const claims = JSON.parse(atob(payload.replace(/-/g, "+").replace(/_/g, "/")));
    const forged = btoa(JSON.stringify({ ...claims, org_id: "someone-elses-company" })).replace(/=+$/, "");
    expect((await mcp(`${header}.${forged}.${signature}`, 3, "tools/list", {})).status).toBe(401);
  });

  it("serves the sign-in page with a strict Content-Security-Policy", async () => {
    const page = await get("/sign-in");
    expect(page.status).toBe(200);
    expect(page.headers.get("content-security-policy")).toContain("script-src 'self'");
    expect(page.headers.get("content-security-policy")).toContain("frame-ancestors 'none'");
  });
});

describe("each user sees only their own notes", () => {
  let alice: Connection;
  let bob: Connection;
  beforeAll(async () => {
    alice = await connect("alice@example.com");
    bob = await connect("bob@example.com");
  });

  it("gives every user their own company, as its admin", async () => {
    const a = await callTool(alice.token, 10, "who_am_i");
    const b = await callTool(bob.token, 11, "who_am_i");
    expect(a.result.structuredContent).toMatchObject({ userId: alice.userId, role: "admin", email: "alice@example.com", companyName: "alice's company" });
    expect(a.result.content[0].text).toContain("alice@example.com");
    expect(b.result.structuredContent.companyId).not.toBe(a.result.structuredContent.companyId);
  });

  it("doesn't let one user read, list or delete another user's note, even with its ID", async () => {
    const created = await callTool(alice.token, 12, "create_note", { account: "Karachi Foods", text: "Alice's private note" });
    const id = created.result.structuredContent.id;

    const read = await callTool(bob.token, 13, "get_note", { id });
    expect(read.result.isError).toBe(true);
    const listed = await callTool(bob.token, 14, "list_notes", {});
    expect(listed.result.structuredContent.notes.map((n: { id: string }) => n.id)).not.toContain(id);
    const resource = await rpc(bob.token, 15, "resources/read", { uri: `note://${id}` }, `note://${id}`);
    expect(resource.error).toBeDefined();
    const deleted = await callTool(bob.token, 16, "delete_note", { id });
    expect(deleted.result.isError).toBe(true);

    // Alice still has it, so Bob's delete really did nothing.
    const still = await callTool(alice.token, 17, "get_note", { id });
    expect(still.result.structuredContent.text).toBe("Alice's private note");
  });

  it("stores notes under org:<orgId>:user:<userId>:note:<noteId>", async () => {
    const created = await callTool(alice.token, 18, "create_note", { account: "Lahore Traders", text: "key check" });
    const key = `org:${alice.orgId}:user:${alice.userId}:note:${created.result.structuredContent.id}`;
    expect(await env.NOTES.get(key)).not.toBeNull();
  });
});

describe("roles: admins and members", () => {
  let admin: Connection;
  let memberUserId: string;
  beforeAll(async () => {
    admin = await connect("company-admin@example.com");
    // Sign the second person up, then add them to the admin's company as a
    // member, the way an accepted invitation would.
    memberUserId = (await connect("company-member@example.com")).userId;
    await env.AUTH_DB.prepare('INSERT INTO "member" ("id", "organizationId", "userId", "role", "createdAt") VALUES (?, ?, ?, ?, ?)')
      .bind(crypto.randomUUID(), admin.orgId, memberUserId, "member", new Date().toISOString())
      .run();
  });

  const connectMemberToAdminsCompany = () =>
    connect("company-member@example.com", { pickCompany: (companies) => companies.find((c) => c.id === admin.orgId)!.id });

  it("lets an admin list the company's members", async () => {
    const reply = await callTool(admin.token, 20, "list_company_members");
    const members = reply.result.structuredContent.members;
    expect(members.map((m: { userId: string; role: string }) => [m.userId, m.role])).toEqual(
      expect.arrayContaining([[admin.userId, "admin"], [memberUserId, "member"]]),
    );
  });

  it("refuses list_company_members for a member with a clear 403-style error", async () => {
    const member = await connectMemberToAdminsCompany();
    const who = await callTool(member.token, 21, "who_am_i");
    expect(who.result.structuredContent).toMatchObject({ companyId: admin.orgId, role: "member" });
    const reply = await callTool(member.token, 22, "list_company_members");
    expect(reply.result.isError).toBe(true);
    expect(reply.result.content[0].text).toContain("Forbidden (403)");
  });

  it("keeps a person's notes in one company apart from their notes in another", async () => {
    const inAdminsCompany = await connectMemberToAdminsCompany();
    const inOwnCompany = await connect("company-member@example.com");
    const created = await callTool(inAdminsCompany.token, 23, "create_note", { account: "Shared Co", text: "work note" });
    const other = await callTool(inOwnCompany.token, 24, "get_note", { id: created.result.structuredContent.id });
    expect(other.result.isError).toBe(true);
  });

  it("checks the role on every call, so a promotion or a removal works on the very next call", async () => {
    const member = await connectMemberToAdminsCompany();
    const setRole = (role: string) =>
      env.AUTH_DB.prepare('UPDATE "member" SET "role" = ? WHERE "userId" = ? AND "organizationId" = ?').bind(role, memberUserId, admin.orgId).run();

    await setRole("admin");
    const promoted = await callTool(member.token, 25, "list_company_members");
    expect(promoted.result.isError).toBeFalsy();

    await setRole("member");
    const demoted = await callTool(member.token, 26, "list_company_members");
    expect(demoted.result.isError).toBe(true);

    await env.AUTH_DB.prepare('DELETE FROM "member" WHERE "userId" = ? AND "organizationId" = ?').bind(memberUserId, admin.orgId).run();
    const removed = await mcp(member.token, 27, "tools/list", {});
    expect(removed.status).toBe(403);
    expect(JSON.stringify(removed.body)).toContain("no longer a member");
  });
});

describe("fetching an AI app's Client ID Metadata Document", () => {
  afterEach(() => vi.restoreAllMocks());
  const stubFetch = (status: number, headers: Record<string, string> = {}) =>
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(status === 304 ? null : "{}", { status, headers }));

  it.each([301, 302, 303, 307, 308])("never follows a %i redirect, so the plugin rejects it", async (status) => {
    const fetchSpy = stubFetch(status, { location: "https://evil.example/client.json" });
    const response = await fetchClientMetadataResource("https://chatgpt.com/oauth/client.json");
    expect(response.status).toBe(status);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect((fetchSpy.mock.calls[0][1] as RequestInit).redirect).toBe("manual");
  });

  it("lets 304 Not Modified through, for the plugin's cache revalidation", async () => {
    stubFetch(304);
    const response = await fetchClientMetadataResource("https://chatgpt.com/oauth/client.json", {
      headers: { "if-none-match": '"abc"' },
    });
    expect(response.status).toBe(304);
  });

  it("refuses plain HTTP, IP addresses and private host names without fetching", async () => {
    const fetchSpy = stubFetch(200);
    for (const url of ["http://chatgpt.com/client.json", "https://127.0.0.1/c.json", "https://[::1]/c.json", "https://localhost/c.json", "https://printer.local/c.json"]) {
      await expect(fetchClientMetadataResource(url)).rejects.toThrow();
    }
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(isRefusedHost("chatgpt.com")).toBe(false);
    expect(isRefusedHost("10.0.0.5")).toBe(true);
  });
});
