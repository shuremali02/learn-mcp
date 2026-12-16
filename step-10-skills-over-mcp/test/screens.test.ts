// The screens: each tool points to one that exists, each is self-contained and
// the same for everyone, every tool still answers in text, and the calls a
// screen makes are limited to the caller's company like any other.
import { beforeAll, describe, expect, it } from "vitest";
import { ownerSql } from "./db";
import { connect, mcp, rpc, type Connection } from "./helpers";

const callTool = async (token: string, id: number, name: string, args: Record<string, unknown> = {}) =>
  (await rpc(token, id, "tools/call", { name, arguments: args }, name)).result;
const readScreen = async (token: string, id: number, uri: string) => (await rpc(token, id, "resources/read", { uri }, uri)).result.contents[0];

const SCREEN_OF = {
  list_orders: "ui://stockroom/orders-table.html",
  get_sales_summary: "ui://stockroom/sales-chart.html",
  open_order_form: "ui://stockroom/order-form.html",
};

let dana: Connection; // her company has the demo data
let erik: Connection; // his has one customer and one product of its own

beforeAll(async () => {
  dana = await connect("screens-dana@example.com");
  erik = await connect("screens-erik@example.com");
  await ownerSql("SELECT copy_demo_data($1)", [dana.orgId]);
  await ownerSql("INSERT INTO customers (org_id, name, email, city) VALUES ($1, 'Erik Only Mart', 'only@erik.example', 'Multan')", [erik.orgId]);
});

describe("the screens", () => {
  it("exactly three tools name one, and each is served as an MCP App", async () => {
    const { tools } = (await rpc(dana.token, 1, "tools/list", {})).result;
    const linked = Object.fromEntries(tools.filter((t: any) => t._meta?.ui?.resourceUri).map((t: any) => [t.name, t._meta.ui.resourceUri]));
    expect(linked).toEqual(SCREEN_OF);
    for (const [i, uri] of Object.values(SCREEN_OF).entries()) {
      const screen = await readScreen(dana.token, 10 + i, uri);
      expect(screen.mimeType).toBe("text/html;profile=mcp-app");
      expect(screen.text).toContain('<div id="root">');
    }
  });

  it("load nothing from outside, and ask the sandbox for nothing", async () => {
    for (const [i, uri] of Object.values(SCREEN_OF).entries()) {
      const { text, _meta } = await readScreen(dana.token, 20 + i, uri);
      expect(text).not.toMatch(/<script[^>]+src=|<link[^>]+href=|@import|window\.openai/);
      expect(_meta.ui.csp).toBeUndefined();
      expect(_meta.ui.permissions).toBeUndefined();
    }
  });

  it("are the same for every company, so they can hold no company's data", async () => {
    for (const [i, uri] of Object.values(SCREEN_OF).entries()) {
      expect((await readScreen(erik.token, 30 + i, uri)).text).toBe((await readScreen(dana.token, 40 + i, uri)).text);
    }
  });

  it("need a signed-in user", async () => {
    expect((await mcp(null, 50, "resources/read", { uri: SCREEN_OF.list_orders }, SCREEN_OF.list_orders)).status).toBe(401);
  });
});

describe("the data behind them", () => {
  it("comes with the currency, and with a text answer for apps that show no screens", async () => {
    for (const [i, [name, args]] of ([["list_orders", {}], ["get_sales_summary", { groupBy: "month" }], ["open_order_form", {}]] as const).entries()) {
      const result = await callTool(dana.token, 60 + i, name, args);
      expect(result.structuredContent.currency, name).toMatch(/^[A-Z]{3}$/);
      expect(result.content[0].text.length, name).toBeGreaterThan(40);
    }
  });

  it("list_orders returns what the Next page button needs to ask for the next page", async () => {
    const first = (await callTool(dana.token, 70, "list_orders", { product: "Basmati", pageSize: 2 })).structuredContent;
    expect(first.filters).toEqual({ product: "Basmati", pageSize: 2 });
    const second = (await callTool(dana.token, 71, "list_orders", { ...first.filters, cursor: first.nextCursor })).structuredContent;
    expect(second.matching).toEqual(first.matching);
    expect(second.orders[0].order_number).not.toBe(first.orders[0].order_number);
  });
});

describe("open_order_form", () => {
  it("saves nothing, and fills in only names that are really on the lists", async () => {
    const orders = async () => (await ownerSql<{ n: number }>("SELECT count(*)::int AS n FROM orders WHERE org_id = $1", [dana.orgId]))[0].n;
    const before = await orders();
    const result = await callTool(dana.token, 80, "open_order_form", {
      customer: "hamza general store",
      items: [{ product: "basmati rice 5kg", quantity: 3 }, { product: "Golden Teapot", quantity: 1 }],
    });
    expect(result.structuredContent.prefill).toEqual({ customer: "Hamza General Store", items: [{ product: "Basmati Rice 5kg", quantity: 3 }] });
    expect(result.content[0].text).toContain("Golden Teapot");
    expect(await orders()).toBe(before);
  });

  it("lists only the caller's own customers and products", async () => {
    const eriks = (await callTool(erik.token, 81, "open_order_form")).structuredContent;
    expect(eriks.customers).toEqual([{ label: "Erik Only Mart (Multan)", value: "Erik Only Mart" }]);
    expect(eriks.products).toEqual([]);
    expect(JSON.stringify(await callTool(dana.token, 82, "open_order_form"))).not.toContain("Erik Only Mart");
  });

  it("shows an email only where two customers share a name", async () => {
    await ownerSql("INSERT INTO customers (org_id, name, email, city) VALUES ($1, 'Twin Store', 'a@twin.example', 'Lahore'), ($1, 'twin store', 'b@twin.example', 'Lahore')", [erik.orgId]);
    const { customers } = (await callTool(erik.token, 83, "open_order_form")).structuredContent;
    expect(customers.map((c: { value: string }) => c.value).sort()).toEqual(["Erik Only Mart", "a@twin.example", "b@twin.example"]);
    expect(JSON.stringify(customers)).not.toContain("only@erik.example");
  });
});
