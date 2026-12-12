// list_orders, get_sales_summary and create_order, through the Worker, as
// the connector role, against the real Neon test branch.
import { beforeAll, describe, expect, it } from "vitest";
import { forTenant } from "../src/db";
import { createOrder } from "../src/orders";
import { ownerSql, testEnv } from "./db";
import { connect, mcp, rpc, type Connection } from "./helpers";

const callTool = (token: string, id: number, name: string, args: Record<string, unknown> = {}) =>
  rpc(token, id, "tools/call", { name, arguments: args }, name);

type ListedOrder = { order_number: string; order_date: string; customer: string; products: string; total: number };

let carol: Connection; // her company gets the demo data
const orderCount = async (orgId: string) =>
  (await ownerSql<{ n: number }>("SELECT count(*)::int AS n FROM orders WHERE org_id = $1", [orgId]))[0].n;

beforeAll(async () => {
  carol = await connect("orders-carol@example.com");
  await ownerSql("SELECT copy_demo_data($1)", [carol.orgId]);
});

describe("list_orders", () => {
  it("pages through every order exactly once, newest first", async () => {
    const all: ListedOrder[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < 10; page++) {
      const reply = await callTool(carol.token, 100 + page, "list_orders", { pageSize: 30, ...(cursor ? { cursor } : {}) });
      const { orders, nextCursor, matching } = reply.result.structuredContent;
      expect(orders.length).toBeLessThanOrEqual(30);
      expect(matching.orders).toBe(await orderCount(carol.orgId));
      all.push(...orders);
      if (!nextCursor) break;
      cursor = nextCursor;
    }
    expect(all).toHaveLength(await orderCount(carol.orgId));
    expect(new Set(all.map((o) => o.order_number)).size).toBe(all.length);
    const dates = all.map((o) => o.order_date);
    expect([...dates].sort().reverse()).toEqual(dates);
  });

  it("filters by customer, product and dates, and says how many match", async () => {
    const byCustomer = await callTool(carol.token, 130, "list_orders", { customer: "hamza" });
    const orders = byCustomer.result.structuredContent.orders as ListedOrder[];
    expect(orders.length).toBeGreaterThan(0);
    for (const o of orders) expect(o.customer).toBe("Hamza General Store");

    const byProduct = await callTool(carol.token, 131, "list_orders", { product: "Basmati" });
    for (const o of byProduct.result.structuredContent.orders as ListedOrder[]) expect(o.products).toContain("Basmati");

    const march = await callTool(carol.token, 132, "list_orders", { from: "2026-03-01", to: "2026-03-31" });
    for (const o of march.result.structuredContent.orders as ListedOrder[]) expect(o.order_date.slice(0, 7)).toBe("2026-03");
    expect(march.result.structuredContent.matching.orders).toBeGreaterThan(0);
  });

  it("treats % and _ in a filter as plain characters", async () => {
    const reply = await callTool(carol.token, 133, "list_orders", { customer: "%" });
    expect(reply.result.structuredContent.matching.orders).toBe(0);
  });

  it("refuses a cursor it didn't make, with a way to recover", async () => {
    const reply = await callTool(carol.token, 134, "list_orders", { cursor: "not-a-cursor" });
    expect(reply.result.isError).toBe(true);
    expect(reply.result.content[0].text).toContain("without a cursor");
  });

  it("caps the page size, so a page always fits the model's context", async () => {
    const reply = await mcp(carol.token, 135, "tools/call", { name: "list_orders", arguments: { pageSize: 5000 } }, "list_orders");
    expect(reply.body.error !== undefined || reply.body.result?.isError === true).toBe(true);
  });
});

describe("get_sales_summary", () => {
  it("groups by month, and the months add up to the period's total", async () => {
    const reply = await callTool(carol.token, 140, "get_sales_summary", { groupBy: "month" });
    const { groups, totals } = reply.result.structuredContent;
    expect(groups.length).toBeGreaterThan(1);
    const sum = groups.reduce((t: number, g: { revenue: number }) => t + g.revenue, 0);
    expect(sum).toBeCloseTo(totals.revenue, 2);
  });

  it("groups by product and customer, largest first, up to the limit", async () => {
    for (const groupBy of ["product", "customer"]) {
      const reply = await callTool(carol.token, 141, "get_sales_summary", { groupBy, limit: 3 });
      const revenue = reply.result.structuredContent.groups.map((g: { revenue: number }) => g.revenue);
      expect(revenue, groupBy).toHaveLength(3);
      expect([...revenue].sort((a, b) => b - a)).toEqual(revenue);
    }
  });
});

describe("create_order", () => {
  it("records an order at today's list price, and list_orders shows it", async () => {
    const before = await orderCount(carol.orgId);
    const reply = await callTool(carol.token, 150, "create_order", {
      customer: "Hamza General Store",
      orderDate: "2026-12-01",
      items: [
        { product: "Basmati Rice 5kg", quantity: 2 },
        { product: "pink salt 800g", quantity: 3 },
      ],
    });
    expect(reply.result.isError, reply.result.content[0].text).toBeFalsy();
    const order = reply.result.structuredContent;
    expect(order.order_number).toMatch(/^SO-20261201-[A-Z0-9]{6}$/);
    const [{ list_price }] = await ownerSql<{ list_price: number }>(
      "SELECT list_price::float8 AS list_price FROM products WHERE org_id = $1 AND name = 'Basmati Rice 5kg'",
      [carol.orgId],
    );
    expect(order.items[0]).toEqual({ product: "Basmati Rice 5kg", quantity: 2, unit_price: list_price, line_total: list_price * 2 });
    expect(order.items[1].product).toBe("Pink Salt 800g");
    expect(await orderCount(carol.orgId)).toBe(before + 1);

    const listed = await callTool(carol.token, 151, "list_orders", { from: "2026-12-01", to: "2026-12-01" });
    expect(listed.result.structuredContent.orders.map((o: ListedOrder) => o.order_number)).toContain(order.order_number);
  });

  it("saves nothing when a product isn't found, and says so", async () => {
    const before = await orderCount(carol.orgId);
    const reply = await callTool(carol.token, 152, "create_order", {
      customer: "Hamza General Store",
      items: [
        { product: "Basmati Rice 5kg", quantity: 1 },
        { product: "Golden Teapot", quantity: 1 },
      ],
    });
    expect(reply.result.isError).toBe(true);
    expect(reply.result.content[0].text).toContain('No product called "Golden Teapot"');
    expect(reply.result.content[0].text).toContain("Nothing was saved");
    expect(await orderCount(carol.orgId)).toBe(before);
  });

  it("rolls the whole order back when a line fails after the header was written", async () => {
    // Skips the tool's input checks on purpose: quantity 0 breaks a CHECK
    // constraint on the second line, after the order row was inserted.
    const before = await orderCount(carol.orgId);
    await expect(
      forTenant(
        carol,
        (db) =>
          createOrder(db, carol.orgId, {
            customer: "Hamza General Store",
            orderDate: "2026-12-02",
            items: [
              { product: "Basmati Rice 5kg", quantity: 1 },
              { product: "Pink Salt 800g", quantity: 0 },
            ],
          }),
        testEnv.TEST_CONNECTOR_URL,
      ),
    ).rejects.toThrow(/check constraint/);
    expect(await orderCount(carol.orgId)).toBe(before);
  });

  it("refuses a date in the future, a repeated product and an empty order", async () => {
    const future = await callTool(carol.token, 153, "create_order", { customer: "Hamza General Store", orderDate: "2999-01-01", items: [{ product: "Basmati Rice 5kg", quantity: 1 }] });
    expect(future.result.isError).toBe(true);
    expect(future.result.content[0].text).toContain("in the future");
    for (const items of [[], [{ product: "Basmati Rice 5kg", quantity: 1 }, { product: "basmati rice 5kg", quantity: 2 }]]) {
      const reply = await mcp(carol.token, 154, "tools/call", { name: "create_order", arguments: { customer: "Hamza General Store", items } }, "create_order");
      expect(reply.body.error !== undefined || reply.body.result?.isError === true).toBe(true);
    }
  });
});
