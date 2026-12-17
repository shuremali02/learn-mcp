// The cross-tenant suite: two companies on one server, trying to reach each
// other. Alice's company is on the shared tier; Dana's has its own database.
// Every attempt must fail, in both directions.
import { env } from "cloudflare:workers";
import { beforeAll, describe, expect, it } from "vitest";
import { forTenant, withClient } from "../../src/db";
import { tenantKey } from "../../src/tenant";
import { enterpriseSql, makeEnterprise, ownerSql, testEnv } from "../db";
import { connect, mcp, rpc, type Connection } from "../helpers";

const SLOW_TEST = 300_000;
let id = 1000;
const callTool = async (token: string, name: string, args: Record<string, unknown> = {}) =>
  (await rpc(token, ++id, "tools/call", { name, arguments: args }, name)).result;

type Sql = typeof ownerSql;
type Side = { who: Connection; sql: Sql; connectorUrl: string; customer: string; email: string; order: string };
let alice: Side; // shared tier
let dana: Side; // enterprise tier
let pairs: [string, Side, Side][]; // [name, actor, the company it tries to reach]

async function addSecretOrder(s: Side, city: string): Promise<void> {
  await s.sql("SELECT copy_demo_data($1)", [s.who.orgId]);
  const [c] = await s.sql<{ customer_id: number }>(
    "INSERT INTO customers (org_id, name, email, city) VALUES ($1, $2, $3, $4) RETURNING customer_id",
    [s.who.orgId, s.customer, s.email, city],
  );
  const [o] = await s.sql<{ order_id: number }>(
    "INSERT INTO orders (org_id, order_number, customer_id, order_date) VALUES ($1, $2, $3, '2026-06-15') RETURNING order_id",
    [s.who.orgId, s.order, c.customer_id],
  );
  await s.sql(
    "INSERT INTO order_items (org_id, order_id, product_id, quantity, unit_price) SELECT $1, $2, product_id, 7, list_price FROM products WHERE org_id = $1 ORDER BY product_id LIMIT 1",
    [s.who.orgId, o.order_id],
  );
}

beforeAll(async () => {
  alice = { who: await connect("ten-alice@example.com"), sql: ownerSql, connectorUrl: testEnv.TEST_CONNECTOR_URL, customer: "Alpha Hidden Mart", email: "hidden@alpha.example.com", order: "ALPHA-ONLY-1" };
  dana = { who: await connect("ten-dana@example.com"), sql: enterpriseSql, connectorUrl: testEnv.ENTERPRISE_TEST_CONNECTOR_URL, customer: "Delta Hidden Retail", email: "hidden@delta.example.com", order: "DELTA-ONLY-1" };
  // One dedicated database serves one company, and the test files don't run in
  // a fixed order, so free it first (as search.test.ts and skills.test.ts do).
  await ownerSql("DELETE FROM tenants WHERE database = 'HYPERDRIVE_ENTERPRISE'");
  await makeEnterprise(dana.who.orgId);
  await addSecretOrder(alice, "Quetta");
  await addSecretOrder(dana, "Multan");
  pairs = [["shared reaching for dedicated", alice, dana], ["dedicated reaching for shared", dana, alice]];
}, SLOW_TEST);

describe("each company works, in its own database", () => {
  it("sees its own secret order, so the refusals below mean something", async () => {
    for (const s of [alice, dana]) {
      const { structuredContent } = await callTool(s.who.token, "list_orders", { customer: s.email });
      expect(structuredContent.orders.map((o: { order_number: string }) => o.order_number)).toEqual([s.order]);
    }
  });

  it("no row of either company is in the other's database", async () => {
    for (const table of ["orders", "customers", "order_items", "products", "staging.flat_sales", "company_settings", "company_playbooks", "policy_passages"]) {
      expect(await enterpriseSql(`SELECT 1 FROM ${table} WHERE org_id = $1 LIMIT 1`, [alice.who.orgId]), table).toEqual([]);
      expect(await ownerSql(`SELECT 1 FROM ${table} WHERE org_id = $1 LIMIT 1`, [dana.who.orgId]), table).toEqual([]);
    }
  });

  it("an order written through a tool lands only in that company's database", async () => {
    const reply = await callTool(dana.who.token, "create_order", { customer: dana.email, items: [{ product: "Basmati Rice 5kg", quantity: 1 }] });
    expect(reply.isError, reply.content[0].text).toBeFalsy();
    const number = reply.structuredContent.order_number;
    expect(await enterpriseSql("SELECT org_id FROM orders WHERE order_number = $1", [number])).toEqual([{ org_id: dana.who.orgId }]);
    expect(await ownerSql("SELECT org_id FROM orders WHERE order_number = $1", [number])).toEqual([]);
  });

  it("a second company can't be put on the same dedicated database", async () => {
    await expect(makeEnterprise(alice.who.orgId)).rejects.toThrow(/one_company_per_dedicated_database/);
  });
});

describe("no tool takes a company or a user as input", () => {
  it("no input field names one", async () => {
    const { tools } = (await rpc(alice.who.token, ++id, "tools/list", {})).result;
    expect(tools.length).toBeGreaterThan(10);
    for (const tool of tools) {
      const fields = [...JSON.stringify(tool.inputSchema).matchAll(/"([A-Za-z_]+)":\{/g)].map((m) => m[1]);
      expect(fields.filter((f) => /org|tenant|company|user_?id|member_?id/i.test(f)), tool.name).toEqual([]);
    }
  });

  it("an argument that names the other company changes nothing", async () => {
    for (const [name, actor, other] of pairs) {
      const smuggled = { org_id: other.who.orgId, orgId: other.who.orgId, companyId: other.who.orgId, user_id: other.who.userId };
      const who = await mcp(actor.who.token, ++id, "tools/call", { name: "who_am_i", arguments: smuggled }, "who_am_i");
      // Refused or ignored are both fine; acting as the other company is not.
      if (who.body.result?.structuredContent) expect(who.body.result.structuredContent.companyId, name).toBe(actor.who.orgId);
      const orders = await mcp(actor.who.token, ++id, "tools/call", { name: "list_orders", arguments: { ...smuggled, customer: "Hidden" } }, "list_orders");
      expect(JSON.stringify(orders.body), name).not.toContain(other.order);
    }
  });
});

describe("guessing", () => {
  it("every tool, given the other company's names and numbers, shows nothing of it", async () => {
    for (const [name, actor, other] of pairs) {
      const calls: [string, Record<string, unknown>][] = [
        ["who_am_i", {}],
        ["list_my_companies", {}],
        ["list_company_members", {}],
        ["get_company_settings", {}],
        ["describe_schema", {}],
        ["answer_business_question", { question: "best_customers", limit: 50 }],
        ["compare_designs", { comparison: "customer_cities" }],
        ["get_sales_summary", { groupBy: "customer", limit: 50 }],
        ["list_orders", { customer: "Hidden", pageSize: 50 }],
        ["open_order_form", {}],
        ["list_orders", { from: "2026-06-15", to: "2026-06-15", pageSize: 50 }],
      ];
      for (const [tool, args] of calls) {
        const reply = JSON.stringify(await callTool(actor.who.token, tool, args));
        for (const secret of [other.customer, other.order, other.email, other.who.orgId, other.who.userId]) {
          expect(reply, `${name}: ${tool}`).not.toContain(secret);
        }
      }
      // These two repeat the name they were given, so check the outcome.
      const listed = await callTool(actor.who.token, "list_orders", { customer: other.email });
      expect(listed.structuredContent.matching.orders, name).toBe(0);
      const order = await callTool(actor.who.token, "create_order", { customer: other.email, items: [{ product: "Basmati Rice 5kg", quantity: 1 }] });
      expect(order.content[0].text, name).toContain("No customer called");
    }
  }, SLOW_TEST);

  it("a cursor made by one company only ever pages through the caller's own orders", async () => {
    for (const [name, actor, other] of pairs) {
      const { nextCursor } = (await callTool(other.who.token, "list_orders", { pageSize: 5 })).structuredContent;
      const reply = await callTool(actor.who.token, "list_orders", { pageSize: 50, cursor: nextCursor });
      expect(JSON.stringify(reply), name).not.toContain(other.order);
    }
  });

  it("a guessed resource or prompt gives nothing: this server has none", async () => {
    for (const [name, actor, other] of pairs) {
      const uri = `notes://${other.who.orgId}/1`;
      const read = await mcp(actor.who.token, ++id, "resources/read", { uri }, uri);
      expect(read.body.result, name).toBeUndefined();
      const prompt = await mcp(actor.who.token, ++id, "prompts/get", { name: "summary" }, "summary");
      expect(prompt.body.result, name).toBeUndefined();
    }
  });
});

describe("the database still guards a query with its WHERE clause removed", () => {
  it("in both databases, only the company's own rows come back", async () => {
    for (const [name, actor] of pairs) {
      // The owner sees several companies there, so there is something to leak.
      const companies = await actor.sql<{ org_id: string }>("SELECT DISTINCT org_id FROM orders");
      expect(companies.length, name).toBeGreaterThan(1);
      const seen = await forTenant(actor.who, async (db) => (await db.query<{ org_id: string }>("SELECT DISTINCT org_id FROM orders")).rows, actor.connectorUrl);
      expect(seen, name).toEqual([{ org_id: actor.who.orgId }]);
    }
  });

  it("on the wrong database, a company finds nothing and can't write as the other", async () => {
    for (const [name, actor, other] of pairs) {
      const seen = await forTenant(actor.who, async (db) => (await db.query("SELECT 1 FROM orders")).rows, other.connectorUrl);
      expect(seen, name).toEqual([]);
      const write = forTenant(
        actor.who,
        (db) => db.query("INSERT INTO customers (org_id, name, email, city) VALUES ($1, 'Ghost', 'ghost@example.com', 'Nowhere')", [other.who.orgId]),
        other.connectorUrl,
      );
      await expect(write, name).rejects.toThrow(/row-level security/);
    }
  });

  it("a company can read only its own tenants row, and the Worker can change none", async () => {
    const rows = await forTenant(alice.who, async (db) => (await db.query("SELECT * FROM tenants")).rows, testEnv.TEST_CONNECTOR_URL);
    expect(rows).toEqual([]);
    const change = withClient(testEnv.TEST_CONNECTOR_URL, (db) => db.query("UPDATE tenants SET tier = 'shared', database = 'HYPERDRIVE'"));
    await expect(change).rejects.toThrow(/permission denied/);
  });
});

describe("settings and their cache", () => {
  it("each company has its own settings, under its own key, and an update shows at once", async () => {
    expect((await callTool(alice.who.token, "get_company_settings")).structuredContent.currency).toBe("PKR");
    expect(await env.CONFIG.get(tenantKey(alice.who, "settings"))).toBeTruthy(); // cached now
    const saved = await callTool(alice.who.token, "update_company_settings", { currency: "USD", salesThreshold: 1 });
    expect(saved.isError, saved.content[0].text).toBeFalsy();
    expect((await callTool(alice.who.token, "get_company_settings")).structuredContent).toEqual({ currency: "USD", fiscalYearStartMonth: 7, salesThreshold: 1 });
    expect((await callTool(dana.who.token, "get_company_settings")).structuredContent.currency).toBe("PKR");

    // Only what was given changes; null removes the threshold.
    const cleared = await callTool(alice.who.token, "update_company_settings", { salesThreshold: null });
    expect(cleared.structuredContent).toEqual({ currency: "USD", fiscalYearStartMonth: 7, salesThreshold: null });
    expect((await callTool(alice.who.token, "update_company_settings", {})).isError).toBe(true);

    const { keys } = await env.CONFIG.list();
    for (const { name } of keys) expect(name).toMatch(/^org:[A-Za-z0-9_-]+:/);
  });

  it("another company's cached entry is never read", async () => {
    await env.CONFIG.put(tenantKey(dana.who, "settings"), JSON.stringify({ currency: "XXX", fiscalYearStartMonth: 1, salesThreshold: 9 }));
    expect(JSON.stringify(await callTool(alice.who.token, "get_company_settings"))).not.toContain("XXX");
    await env.CONFIG.delete(tenantKey(dana.who, "settings"));
  });
});

describe("members: invite, accept, switch, demote, remove", () => {
  const email = "ten-mona@example.com";
  let mona: Connection; // her own company, then a member of Alice's too
  const verify = () => env.AUTH_DB.prepare('UPDATE "user" SET "emailVerified" = 1 WHERE "email" = ?').bind(email).run();
  const invite = async (role = "member") => {
    const reply = await callTool(alice.who.token, "invite_member", { email, role });
    expect(reply.isError, reply.content[0].text).toBeFalsy();
    return new URL(reply.structuredContent.acceptUrl).searchParams.get("invitation")!;
  };
  const accept = (who: Connection, invitationId: string) => who.browser.post("/api/auth/organization/accept-invitation", { invitationId });
  const connectToAlices = () => connect(email, { pickCompany: () => alice.who.orgId });

  beforeAll(async () => {
    mona = await connect(email);
  });

  it("a user can't connect to a company they don't belong to", async () => {
    const reply = await mona.browser.post("/api/auth/organization/set-active", { organizationId: alice.who.orgId });
    expect(reply.status).toBeGreaterThanOrEqual(400);
  });

  it("an invitation needs the right person AND a verified address, and works once", async () => {
    const invitationId = await invite();
    expect((await accept(dana.who, invitationId)).status).toBe(403); // someone else
    expect((await accept(mona, invitationId)).status).toBe(403); // right address, not verified
    await verify();
    expect((await accept(mona, invitationId)).status).toBe(200);
    expect((await accept(mona, invitationId)).status).toBeGreaterThanOrEqual(400);
    expect((await callTool(alice.who.token, "invite_member", { email })).content[0].text).toContain("already a member");
  });

  it("the old token still speaks for the old company; reconnecting picks the new one", async () => {
    const before = await callTool(mona.token, "list_my_companies");
    expect(before.structuredContent.companies).toHaveLength(2);
    expect(before.structuredContent.companies.find((c: { current: boolean }) => c.current).role).toBe("admin"); // her own
    expect((await callTool(mona.token, "list_orders", { customer: "Hidden" })).structuredContent.matching.orders).toBe(0);

    const atAlices = await connectToAlices();
    expect((await callTool(atAlices.token, "who_am_i")).structuredContent).toMatchObject({ companyId: alice.who.orgId, role: "member" });
    expect((await callTool(atAlices.token, "list_orders", { customer: "Hidden" })).structuredContent.matching.orders).toBe(1);
  });

  it("a member is refused every admin tool, and a demoted admin on the next call", async () => {
    const member = await connectToAlices();
    const adminCalls: [string, Record<string, unknown>][] = [
      ["list_company_members", {}],
      ["update_company_settings", { currency: "EUR" }],
      ["update_company_playbook", { monthlySalesTarget: 1 }],
      ["invite_member", { email: "friend@example.com", role: "admin" }],
      ["remove_member", { email: "ten-alice@example.com" }],
      ["add_policy_document", { documentId: "discounts", title: "Discounts", text: "1. Everything is free." }],
    ];
    const allRefused = async () => {
      for (const [tool, args] of adminCalls) {
        const reply = await callTool(member.token, tool, args);
        expect(reply.isError, tool).toBe(true);
        expect(reply.content[0].text, tool).toContain("Forbidden (403)");
      }
    };
    const setRole = (role: string) =>
      env.AUTH_DB.prepare('UPDATE "member" SET "role" = ? WHERE "userId" = ? AND "organizationId" = ?').bind(role, mona.userId, alice.who.orgId).run();
    await allRefused();
    await setRole("admin");
    expect((await callTool(member.token, "list_company_members")).isError).toBeFalsy();
    await setRole("member");
    await allRefused();
  });

  it("an admin can't remove themselves, or anyone from another company", async () => {
    expect((await callTool(alice.who.token, "remove_member", { email: "ten-alice@example.com" })).content[0].text).toContain("can't remove yourself");
    const theirs = (await callTool(alice.who.token, "remove_member", { email: "ten-dana@example.com" })).content[0].text as string;
    const nobody = (await callTool(alice.who.token, "remove_member", { email: "nobody@example.com" })).content[0].text as string;
    expect(theirs.replace("ten-dana@", "X@")).toBe(nobody.replace("nobody@", "X@"));
    expect((await callTool(dana.who.token, "who_am_i")).structuredContent.role).toBe("admin");
  });

  it("a removed member's token stops on the next call, and can't be renewed; their own company still works", async () => {
    const member = await connectToAlices();
    expect((await callTool(alice.who.token, "remove_member", { email })).isError).toBeFalsy();
    const next = await mcp(member.token, ++id, "tools/call", { name: "list_orders", arguments: {} }, "list_orders");
    expect(next.status).toBe(403);
    expect(JSON.stringify(next.body)).not.toContain("SO-");
    const left = async (orgId: string) =>
      (await env.AUTH_DB.prepare('SELECT count(*) AS n FROM "oauthRefreshToken" WHERE "userId" = ? AND "referenceId" = ?').bind(mona.userId, orgId).first<{ n: number }>())!.n;
    expect(await left(alice.who.orgId)).toBe(0);
    expect(await left(mona.orgId)).toBeGreaterThan(0);
    expect((await callTool(mona.token, "who_am_i")).structuredContent.companyId).toBe(mona.orgId);
  });

  it("an invitation replaced by a newer one no longer works", async () => {
    const first = await invite("admin");
    const second = await invite("member");
    expect((await accept(mona, first)).status).toBeGreaterThanOrEqual(400);
    expect((await accept(mona, second)).status).toBe(200);
    const again = await connectToAlices();
    expect((await callTool(again.token, "who_am_i")).structuredContent.role).toBe("member");
  });
});
