// The sales tools, against a real Neon test branch rebuilt by global-setup.ts.
import { beforeAll, describe, expect, it } from "vitest";
import { ownerSql } from "./db";
import { QUESTION_NAMES } from "../src/sales";
import { connect, mcp, rpc, type Connection } from "./helpers";

const callTool = (token: string, id: number, name: string, args: Record<string, unknown> = {}) =>
  rpc(token, id, "tools/call", { name, arguments: args }, name);

const sql = ownerSql;

// The total worked out ANOTHER way (book lesson 19.3): straight from the
// spreadsheet's cells in JavaScript, splitting the lists by hand, without any
// of the SQL under test.
async function spreadsheetTotal(orgId: string): Promise<number> {
  const rows = await sql<{ unit_price: string; quantity: string }>(
    "SELECT unit_price, quantity FROM staging.flat_sales WHERE org_id = $1",
    [orgId],
  );
  let total = 0;
  for (const row of rows) {
    const prices = row.unit_price.split(",").map(Number);
    const quantities = row.quantity.split(",").map(Number);
    prices.forEach((price, i) => (total += price * quantities[i]));
  }
  return total;
}

let alice: Connection; // her company gets the demo data
let bob: Connection; // his company has no sales at all

beforeAll(async () => {
  alice = await connect("sales-alice@example.com");
  bob = await connect("sales-bob@example.com");
  await sql("SELECT copy_demo_data($1)", [alice.orgId]);
});

describe("the migrations", () => {
  it("ran every numbered file once, in order", async () => {
    const rows = await sql<{ name: string }>("SELECT name FROM schema_migrations ORDER BY name");
    expect(rows.map((r) => r.name)).toEqual([
      "0001_staging_flat_sales.sql",
      "0002_first_normal_form.sql",
      "0003_second_normal_form.sql",
      "0004_third_normal_form.sql",
      "0005_copy_demo_data.sql",
      "0006_connector_role.sql",
      "0007_row_level_security.sql",
      "0008_tenants.sql",
      "0009_company_settings.sql",
      "0010_search_by_meaning.sql",
      "0011_vector_index.sql",
      "0012_company_playbooks.sql",
    ]);
  });

  it("lose no order line on the way from the spreadsheet to 3NF", async () => {
    const [{ n: lines1nf }] = await sql<{ n: number }>("SELECT count(*)::int AS n FROM staging.sales_1nf WHERE org_id = 'demo'");
    const [{ n: items }] = await sql<{ n: number }>("SELECT count(*)::int AS n FROM order_items WHERE org_id = 'demo'");
    expect(items).toBe(lines1nf);
    expect(lines1nf).toBeGreaterThan(await sql<{ n: number }>("SELECT count(*)::int AS n FROM staging.flat_sales WHERE org_id = 'demo'").then((r) => r[0].n));
  });

  it("refuse a row that breaks a rule, such as a quantity of zero", async () => {
    await expect(sql("UPDATE order_items SET quantity = 0 WHERE org_id = $1", [alice.orgId])).rejects.toThrow(/check constraint/);
  });

  it("won't let a company's order point at a customer that only another company has", async () => {
    // Customer 1 exists for Alice's company, not Bob's: org_id is in the foreign key.
    await expect(
      sql("INSERT INTO orders (org_id, order_number, customer_id, order_date) VALUES ($1, 'X-1', 1, '2026-01-01')", [bob.orgId]),
    ).rejects.toThrow(/foreign key/);
  });

  it("copy_demo_data won't overwrite a company that already has sales", async () => {
    await expect(sql("SELECT copy_demo_data($1)", [alice.orgId])).rejects.toThrow(/already has sales data/);
  });
});

describe("the tools", () => {
  it("are the expected ones, and exactly six of them write", async () => {
    const reply = await rpc(alice.token, 1, "tools/list", {});
    const tools = reply.result.tools as { name: string; annotations: { readOnlyHint?: boolean; destructiveHint?: boolean } }[];
    expect(tools.map((t) => t.name).sort()).toEqual([
      "add_policy_document",
      "answer_business_question",
      "compare_designs",
      "create_order",
      "describe_schema",
      "find_products",
      "get_company_settings",
      "get_sales_summary",
      "invite_member",
      "list_company_members",
      "list_my_companies",
      "list_orders",
      "open_order_form",
      "remove_member",
      "search_sales_policy",
      "update_company_playbook",
      "update_company_settings",
      "who_am_i",
    ]);
    // Each tool that writes, and whether it can overwrite or take something away.
    const writers: Record<string, boolean> = { add_policy_document: true, create_order: false, invite_member: false, remove_member: true, update_company_playbook: true, update_company_settings: true };
    for (const tool of tools) {
      expect(tool.annotations.readOnlyHint, tool.name).toBe(!(tool.name in writers));
      if (tool.name in writers) expect(tool.annotations.destructiveHint, tool.name).toBe(writers[tool.name]);
    }
  });

  it("describe_schema shows the 3NF tables with the company in every key", async () => {
    const reply = await callTool(alice.token, 2, "describe_schema");
    const tables = reply.result.structuredContent.tables as { table: string; primaryKey: string; foreignKeys: string[] }[];
    expect(tables.map((t) => t.table)).toEqual(["customers", "categories", "products", "orders", "order_items"]);
    const items = tables.find((t) => t.table === "order_items")!;
    expect(items.primaryKey).toBe("PRIMARY KEY (org_id, order_id, product_id)");
    expect(items.foreignKeys.join(" ")).toContain("FOREIGN KEY (org_id, order_id) REFERENCES orders(org_id, order_id)");

    const staging = await callTool(alice.token, 3, "describe_schema", { design: "staging" });
    expect(staging.result.structuredContent.tables[0].table).toBe("staging.flat_sales");
  });

  it("answers every one of the ten questions without an error", async () => {
    for (const [i, question] of QUESTION_NAMES.entries()) {
      const reply = await callTool(alice.token, 30 + i, "answer_business_question", { question, limit: 3 });
      expect(reply.result.isError, `${question}: ${reply.result.content[0].text}`).toBeFalsy();
      expect(reply.result.structuredContent.rows.length, question).toBeGreaterThan(0);
    }
  }, 300_000); // Ten calls in a row, each of them to Neon over the internet.

  it("monthly_revenue adds up to the total worked out from the spreadsheet by hand", async () => {
    const reply = await callTool(alice.token, 4, "answer_business_question", { question: "monthly_revenue" });
    const rows = reply.result.structuredContent.rows as { month: string; revenue: number }[];
    expect(rows).toHaveLength(12);
    expect(rows[0].month).toBe("2025-12");
    const sum = rows.reduce((total, r) => total + r.revenue, 0);
    expect(sum).toBeCloseTo(await spreadsheetTotal(alice.orgId), 2);
  });

  it("keeps to the dates asked for", async () => {
    const reply = await callTool(alice.token, 5, "answer_business_question", { question: "monthly_revenue", from: "2026-03-01", to: "2026-03-31" });
    expect(reply.result.structuredContent.rows.map((r: { month: string }) => r.month)).toEqual(["2026-03"]);
  });

  it("ranks best_customers from the highest spender down, up to the limit", async () => {
    const reply = await callTool(alice.token, 6, "answer_business_question", { question: "best_customers", limit: 3 });
    const revenue = reply.result.structuredContent.rows.map((r: { revenue: number }) => r.revenue);
    expect(revenue).toHaveLength(3);
    expect([...revenue].sort((a, b) => b - a)).toEqual(revenue);
  });

  it("finds the product that was never sold and the price that changed", async () => {
    const notSold = await callTool(alice.token, 7, "answer_business_question", { question: "products_not_sold" });
    expect(notSold.result.structuredContent.rows.map((r: { product: string }) => r.product)).toEqual(["Pink Salt 800g"]);
    const prices = await callTool(alice.token, 8, "answer_business_question", { question: "price_history" });
    expect(prices.result.structuredContent.rows).toEqual(
      expect.arrayContaining([expect.objectContaining({ product: "Basmati Rice 5kg", lowest_sale_price: 1450, highest_sale_price: 1600, list_price: 1600 })]),
    );
  });

  it("answers a backwards period with a clear, recoverable error", async () => {
    const reply = await callTool(alice.token, 9, "answer_business_question", { question: "monthly_revenue", from: "2026-05-01", to: "2026-01-01" });
    expect(reply.result.isError).toBe(true);
    expect(reply.result.content[0].text).toContain("backwards");
  });

  it("never accepts anything but a named question, so the model can't send SQL", async () => {
    const reply = await mcp(alice.token, 10, "tools/call", { name: "answer_business_question", arguments: { question: "monthly_revenue; DROP TABLE orders" } }, "answer_business_question");
    const failed = reply.body.error !== undefined || reply.body.result?.isError === true;
    expect(failed).toBe(true);
    expect((await sql<{ n: number }>("SELECT count(*)::int AS n FROM orders WHERE org_id = $1", [alice.orgId]))[0].n).toBeGreaterThan(0);
  });

  it("compare_designs shows the customer the spreadsheet gave two cities", async () => {
    const reply = await callTool(alice.token, 11, "compare_designs", { comparison: "customer_cities" });
    const { flat, normalized } = reply.result.structuredContent;
    expect(flat.customersWithMoreThanOneCity).toEqual([{ name: "Hamza General Store", cities: ["Islamabad", "Lahore"] }]);
    expect(normalized.thoseCustomersNow).toEqual([{ name: "Hamza General Store", city: "Islamabad" }]);
  });

  it("compare_designs shows the revenue the multi-product cells hide", async () => {
    const reply = await callTool(alice.token, 12, "compare_designs", { comparison: "total_revenue" });
    const { flat, normalized } = reply.result.structuredContent;
    expect(normalized.revenue).toBeCloseTo(await spreadsheetTotal(alice.orgId), 2);
    expect(flat.revenueFromThoseRows).toBeLessThan(normalized.revenue);
    expect(flat.ordersWithSeveralProductsInOneCell.length).toBeGreaterThan(0);
  });

  it("compare_designs shows a product only the normalized catalog can hold", async () => {
    const reply = await callTool(alice.token, 13, "compare_designs", { comparison: "product_catalog" });
    const { flat, normalized } = reply.result.structuredContent;
    expect(normalized.productsNeverSold.map((p: { name: string }) => p.name)).toEqual(["Pink Salt 800g"]);
    expect(flat.productsWithMoreThanOnePrice.map((p: { product: string }) => p.product)).toContain("Basmati Rice 5kg");
  });
});

describe("tenant isolation", () => {
  it("shows a company with no sales nothing from another company", async () => {
    for (const question of ["monthly_revenue", "best_customers", "products_not_sold"]) {
      const reply = await callTool(bob.token, 20, "answer_business_question", { question });
      expect(reply.result.structuredContent.rows, question).toEqual([]);
      expect(reply.result.content[0].text).toContain("no sales data");
    }
    const compared = await callTool(bob.token, 21, "compare_designs", { comparison: "customer_cities" });
    expect(compared.result.content[0].text).toContain("no sales data");
    expect(JSON.stringify(compared.result)).not.toContain("Hamza");
  });

  it("gives two companies with the same data their own separate totals", async () => {
    await sql("SELECT copy_demo_data($1)", [bob.orgId]);
    await sql("UPDATE order_items SET quantity = quantity + 1 WHERE org_id = $1", [bob.orgId]);
    const ask = (c: Connection) => callTool(c.token, 22, "answer_business_question", { question: "average_order_value" });
    const a = (await ask(alice)).result.structuredContent.rows[0].revenue;
    const b = (await ask(bob)).result.structuredContent.rows[0].revenue;
    expect(a).toBeCloseTo(await spreadsheetTotal(alice.orgId), 2);
    expect(b).toBeGreaterThan(a);
  });
});
