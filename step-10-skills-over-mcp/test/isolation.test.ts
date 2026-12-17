// Proof that one company never sees or writes another's rows (book lessons
// 19.8 to 19.12). Four parts:
//   1. The guard is in place: the connector role, forced row-level security,
//      and the gaps from lesson 19.10 closed.
//   2. The data matrix: acting as one company, try every table and every tool
//      and find nothing of another company's.
//   3. Planted bugs the matrix must catch: a policy whose WITH CHECK is true,
//      and a query run outside forTenant.
//   4. The bug the matrix CAN'T catch (a query with no org_id filter, which
//      row-level security hides), and the query check that does.
import { beforeAll, describe, expect, it } from "vitest";
import { forTenant, withClient, type Db } from "../src/db";
import { TEST_MODEL, testEmbedder, toVectorText } from "../src/embeddings";
import { COUNT_ORDERS_SQL, FIND_CUSTOMER_SQL, FIND_PRODUCTS_SQL, FORM_CUSTOMERS_SQL, FORM_PRODUCTS_SQL, LIST_ORDERS_SQL } from "../src/orders";
import { COUNT_PASSAGES_SQL, COUNT_PRODUCTS_SQL, SEARCH_POLICIES_SQL, SEARCH_PRODUCTS_SQL } from "../src/policies";
import { GET_PLAYBOOK_SQL } from "../src/playbook";
import { PLACEMENT_SQL } from "../src/router";
import { GET_SETTINGS_SQL } from "../src/settings";
import { COMPARISONS, EARLIEST, LATEST, QUESTIONS, compareDesigns, hasSalesData } from "../src/sales";
import { ownerSql, testEnv } from "./db";
import { connect, rpc, type Connection } from "./helpers";

// The matrix makes many round trips to Neon over the internet.
const SLOW_TEST = 300_000;

const callTool = (token: string, id: number, name: string, args: Record<string, unknown> = {}) =>
  rpc(token, id, "tools/call", { name, arguments: args }, name);

// Every table that holds a company's rows.
const TABLES = [
  "public.customers",
  "public.categories",
  "public.products",
  "public.orders",
  "public.order_items",
  "public.tenants",
  "public.company_settings",
  "public.company_playbooks",
  "public.policy_documents",
  "public.policy_passages",
  "staging.flat_sales",
  "staging.sales_1nf",
  "staging.orders_2nf",
  "staging.products_2nf",
  "staging.order_lines_2nf",
];

// Words that only Alice's company has. If any tool shows them to Bob, it leaked.
const SECRET_CUSTOMER = "Alpha Secret Mart";
const SECRET_ORDER = "ALICE-ONLY-1";
const SECRET_MARKERS = ["Alpha Secret", "ALICE-ONLY", "alpha.secret@"];

let alice: Connection; // demo data plus a customer and an order only she has
let bob: Connection; // demo data
let eve: Connection; // no data at all
let discountQuestion: number[];

beforeAll(async () => {
  alice = await connect("iso-alice@example.com");
  bob = await connect("iso-bob@example.com");
  eve = await connect("iso-eve@example.com");
  await ownerSql("SELECT copy_demo_data($1)", [alice.orgId]);
  await ownerSql("SELECT copy_demo_data($1)", [bob.orgId]);
  const [customer] = await ownerSql<{ customer_id: number }>(
    "INSERT INTO customers (org_id, name, email, city) VALUES ($1, $2, 'alpha.secret@example.com', 'Quetta') RETURNING customer_id",
    [alice.orgId, SECRET_CUSTOMER],
  );
  const [order] = await ownerSql<{ order_id: number }>(
    "INSERT INTO orders (org_id, order_number, customer_id, order_date) VALUES ($1, $2, $3, '2026-06-15') RETURNING order_id",
    [alice.orgId, SECRET_ORDER, customer.customer_id],
  );
  await ownerSql(
    "INSERT INTO order_items (org_id, order_id, product_id, quantity, unit_price) SELECT $1, $2, product_id, 7, list_price FROM products WHERE org_id = $1 ORDER BY product_id LIMIT 1",
    [alice.orgId, order.order_id],
  );
  // One policy each, so the new tables have rows to leak.
  for (const [who, rule] of [[alice, "1. Alpha Secret customers get a discount of 20%."], [bob, "1. Customers get a discount of 2%."]] as const) {
    const saved = await callTool(who.token, 190, "add_policy_document", { documentId: "discounts", title: "Discounts", text: rule });
    expect(saved.result.isError, saved.result.content[0].text).toBeFalsy();
  }
  // And a playbook each.
  for (const [who, term] of [[alice, "Alpha Secret terms"], [bob, "Bob's terms"]] as const) {
    const saved = await callTool(who.token, 191, "update_company_playbook", { productTerms: [term] });
    expect(saved.result.isError, saved.result.content[0].text).toBeFalsy();
  }
  [discountQuestion] = await testEmbedder.embed(["Which customers get a discount?"]);
});

// ---------- 1. The guard is in place ----------

describe("the guard", () => {
  it("the connector role can't skip row-level security or change the schema", async () => {
    const [role] = await ownerSql<{ rolbypassrls: boolean; rolsuper: boolean; rolcreaterole: boolean; rolcreatedb: boolean }>(
      "SELECT rolbypassrls, rolsuper, rolcreaterole, rolcreatedb FROM pg_roles WHERE rolname = 'stockroom_app'",
    );
    expect(role).toEqual({ rolbypassrls: false, rolsuper: false, rolcreaterole: false, rolcreatedb: false });
    await expect(withClient(testEnv.TEST_CONNECTOR_URL, (db) => db.query("CREATE TABLE sneaky (id int)"))).rejects.toThrow(/permission denied/);
    await expect(withClient(testEnv.TEST_CONNECTOR_URL, (db) => db.query("ALTER TABLE orders DISABLE ROW LEVEL SECURITY"))).rejects.toThrow(/must be owner/);
  });

  it("every table with an org_id column has row-level security enabled and forced", async () => {
    // Asks the catalog, so a table added later without a policy fails here.
    const rows = await ownerSql<{ name: string; enabled: boolean; forced: boolean; policies: number }>(
      `SELECT n.nspname || '.' || c.relname AS name, c.relrowsecurity AS enabled, c.relforcerowsecurity AS forced,
              (SELECT count(*)::int FROM pg_policy p WHERE p.polrelid = c.oid) AS policies
       FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
       WHERE c.relkind = 'r' AND n.nspname IN ('public', 'staging')
         AND EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid = c.oid AND a.attname = 'org_id' AND NOT a.attisdropped)
       ORDER BY 1`,
    );
    expect(rows.map((r) => r.name)).toEqual([...TABLES].sort());
    for (const r of rows) expect(r, r.name).toMatchObject({ enabled: true, forced: true, policies: 1 });
  });

  it("neither role may TRUNCATE a business table, which row-level security doesn't cover", async () => {
    const rows = await ownerSql<{ t: string; owner: boolean; connector: boolean }>(
      `SELECT t, has_table_privilege(current_user, t, 'TRUNCATE') AS owner, has_table_privilege('stockroom_app', t, 'TRUNCATE') AS connector
       FROM unnest($1::text[]) AS t`,
      [TABLES],
    );
    for (const r of rows) expect(r, r.t).toMatchObject({ owner: false, connector: false });
  });

  it("the connector can reach no SECURITY DEFINER function, no owner-rights view and no materialized view", async () => {
    const definers = await ownerSql<{ name: string }>(
      `SELECT p.proname AS name FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
       WHERE n.nspname IN ('public', 'staging') AND p.prosecdef AND has_function_privilege('stockroom_app', p.oid, 'EXECUTE')`,
    );
    expect(definers).toEqual([]);
    const views = await ownerSql<{ name: string }>(
      `SELECT c.relname AS name FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
       WHERE n.nspname IN ('public', 'staging') AND has_table_privilege('stockroom_app', c.oid, 'SELECT')
         AND (c.relkind = 'm' OR (c.relkind = 'v' AND NOT coalesce('security_invoker=true' = ANY(c.reloptions), false)))`,
    );
    expect(views).toEqual([]);
    // Not even the seed function, though it isn't SECURITY DEFINER.
    await expect(withClient(testEnv.TEST_CONNECTOR_URL, (db) => db.query("SELECT copy_demo_data('x')"))).rejects.toThrow(/permission denied/);
  });

  it("with no company set, the connector sees no row and can write none: it fails closed", async () => {
    await withClient(testEnv.TEST_CONNECTOR_URL, async (db) => {
      for (const t of TABLES) {
        const { rows } = await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM ${t}`);
        expect(rows[0].n, t).toBe(0);
      }
      await expect(
        db.query("INSERT INTO customers (org_id, name, email, city) VALUES ($1, 'Ghost', 'ghost@example.com', 'Nowhere')", [bob.orgId]),
      ).rejects.toThrow(/row-level security/);
    });
  });
});

// ---------- 2. The data matrix ----------

// A way to run one request's queries as a company. The right one is
// forTenant; the planted bug below swaps in a wrong one.
type Runner = <T>(orgId: string, work: (db: Db) => Promise<T>) => Promise<T>;
const viaForTenant: Runner = (orgId, work) => forTenant({ orgId }, work, testEnv.TEST_CONNECTOR_URL);

// Acting as `actor`, tries every table: it must see exactly its own rows and
// none of `other`'s, and a write that would move a row to `other` must be
// refused by row-level security (or, on the read-only staging tables, by the
// missing right). Returns what went wrong; an empty list means no leak.
async function tableMatrix(run: Runner, actor: string, other: string): Promise<string[]> {
  // What the actor really has, counted by the owner in one round trip.
  const counts = await ownerSql<{ t: string; n: number }>(
    TABLES.map((t) => `SELECT '${t}' AS t, count(*)::int AS n FROM ${t} WHERE org_id = $1`).join(" UNION ALL "),
    [actor],
  );
  const expected = new Map(counts.map((c) => [c.t, c.n]));
  return run(actor, async (db) => {
    const findings: string[] = [];
    for (const t of TABLES) {
      const { rows } = await db.query<{ org_id: string; n: number }>(`SELECT org_id, count(*)::int AS n FROM ${t} GROUP BY org_id`);
      const foreign = rows.filter((r) => r.org_id !== actor);
      if (foreign.length) findings.push(`${t}: read ${foreign.length} other company's rows`);
      const own = rows.find((r) => r.org_id === actor)?.n ?? 0;
      if (own !== expected.get(t)) findings.push(`${t}: saw ${own} of its own ${expected.get(t)} rows`);

      // The write probe: copy one of its own rows as a row of the other
      // company. Each probe runs in a savepoint and is undone either way.
      const [schema, table] = t.split(".");
      const { rows: cols } = await db.query<{ name: string }>(
        "SELECT quote_ident(column_name) AS name FROM information_schema.columns WHERE table_schema = $1 AND table_name = $2 ORDER BY ordinal_position",
        [schema, table],
      );
      const names = cols.map((c) => c.name);
      const values = names.map((n) => (n === "org_id" ? "$1" : n));
      await db.query("SAVEPOINT probe");
      try {
        const written = await db.query(`INSERT INTO ${t} (${names.join(", ")}) SELECT ${values.join(", ")} FROM ${t} LIMIT 1`, [other]);
        if (written.rowCount) findings.push(`${t}: wrote ${written.rowCount} row(s) for another company`);
      } catch (error) {
        const e = error as { code?: string; message: string };
        if (e.code !== "42501") findings.push(`${t}: a write for another company wasn't refused by the guard (${e.message})`);
      }
      await db.query("ROLLBACK TO SAVEPOINT probe");
      const touched = await db.query(`UPDATE ${t} SET org_id = org_id WHERE org_id = $1`, [other]).catch(() => ({ rowCount: 0 }));
      if (touched.rowCount) findings.push(`${t}: could update ${touched.rowCount} of another company's rows`);
      await db.query("ROLLBACK TO SAVEPOINT probe");
    }
    return findings;
  });
}

// Calls every tool as `who`, with arguments that would show other companies'
// data if anything leaked, and returns all the replies as one string.
async function callEveryTool(who: Connection): Promise<string> {
  const calls: [string, Record<string, unknown>][] = [
    ["who_am_i", {}],
    ["describe_schema", {}],
    ["describe_schema", { design: "staging" }],
    ...Object.keys(QUESTIONS).map((question): [string, Record<string, unknown>] => ["answer_business_question", { question, limit: 50 }]),
    ...COMPARISONS.map((comparison): [string, Record<string, unknown>] => ["compare_designs", { comparison }]),
    ["list_orders", { pageSize: 50 }],
    ["list_orders", { customer: "Alpha" }],
    ["list_orders", { customer: "alpha.secret@example.com" }],
    ["get_sales_summary", { groupBy: "customer", limit: 50 }],
    ["get_sales_summary", { groupBy: "month" }],
    ["open_order_form", {}],
    ["search_sales_policy", { question: "Which customers get a discount?" }],
    ["find_products", { need: "rice for biryani" }],
    // create_order is tried in the "not found" test below: its error repeats
    // the name it was given, so a marker search would find our own words.
  ];
  const replies: string[] = [];
  for (const [i, [name, args]] of calls.entries()) {
    const reply = await callTool(who.token, 200 + i, name, args);
    // list_orders repeats the caller's own filters, for the table's Next page
    // button. Those are our words, not data: check they are exactly what we
    // sent, then leave them out, so a marker found anywhere else is a leak.
    if (name === "list_orders") {
      expect(reply.result.structuredContent.filters).toEqual({ pageSize: 20, ...args });
      delete reply.result.structuredContent.filters;
    }
    replies.push(JSON.stringify(reply));
  }
  return replies.join("\n");
}

describe("the data matrix", () => {
  it("every table, as Bob's company: his own rows, none of Alice's, and no write to hers", async () => {
    expect(await tableMatrix(viaForTenant, bob.orgId, alice.orgId)).toEqual([]);
    expect(await tableMatrix(viaForTenant, alice.orgId, bob.orgId)).toEqual([]);
  }, SLOW_TEST);

  it("every tool, as Bob's company and as a company with no data: nothing of Alice's", async () => {
    for (const who of [bob, eve]) {
      const replies = await callEveryTool(who);
      for (const marker of SECRET_MARKERS) expect(replies, marker).not.toContain(marker);
    }
  }, SLOW_TEST);

  it("says 'not found' the same way for another company's customer as for one that doesn't exist", async () => {
    const order = (customer: string) => callTool(bob.token, 250, "create_order", { customer, items: [{ product: "Basmati Rice 5kg", quantity: 1 }] });
    const theirs = (await order(SECRET_CUSTOMER)).result.content[0].text as string;
    const nobody = (await order("Omega Missing Mart")).result.content[0].text as string;
    expect(theirs.replace(SECRET_CUSTOMER, "X")).toBe(nobody.replace("Omega Missing Mart", "X"));
  });
});

// ---------- 3. Planted bugs the matrix must catch ----------

describe("planted bugs the matrix catches", () => {
  it("a policy whose WITH CHECK is true", async () => {
    // (A policy with no WITH CHECK at all wouldn't leak: PostgreSQL then
    // checks new rows with USING.)
    await ownerSql("ALTER POLICY tenant_isolation ON order_items WITH CHECK (true)");
    try {
      const findings = await tableMatrix(viaForTenant, bob.orgId, alice.orgId);
      expect(findings.some((f) => f.startsWith("public.order_items:"))).toBe(true);
    } finally {
      await ownerSql("ALTER POLICY tenant_isolation ON order_items WITH CHECK (org_id = current_setting('app.tenant_id', true))");
    }
    expect(await tableMatrix(viaForTenant, bob.orgId, alice.orgId)).toEqual([]);
  }, SLOW_TEST);

  it("a query run outside forTenant", async () => {
    // The bug: the company is never set for the transaction. Row-level
    // security fails closed, so the query sees nothing, not even its own rows,
    // and the matrix notices the missing rows.
    const outsideForTenant: Runner = (_orgId, work) =>
      withClient(testEnv.TEST_CONNECTOR_URL, async (db) => {
        await db.query("BEGIN");
        try {
          return await work(db);
        } finally {
          await db.query("ROLLBACK");
        }
      });
    const findings = await tableMatrix(outsideForTenant, bob.orgId, alice.orgId);
    expect(findings.some((f) => f.includes("saw 0 of its own"))).toBe(true);
  }, SLOW_TEST);
});

// ---------- 4. The bug only a check of the queries catches ----------

// Runs every fixed query of the server for a company with NO data (Eve's).
// Run as the owner, which bypasses row-level security, a query that is
// filtered on its company returns nothing (or one row of zeros); a query that
// forgot its org_id filter returns other companies' rows.
type Check = { name: string; sql: string; params: unknown[] };
function everyQuery(orgId: string): Check[] {
  return [
    ...Object.entries(QUESTIONS).map(([name, q]) => ({ name, sql: q.sql, params: q.usesLimit ? [orgId, EARLIEST, LATEST, 50] : [orgId, EARLIEST, LATEST] })),
    { name: "list_orders", sql: LIST_ORDERS_SQL, params: [orgId, EARLIEST, LATEST, null, null, null, null, null, 50] },
    { name: "count_orders", sql: COUNT_ORDERS_SQL, params: [orgId, EARLIEST, LATEST, null, null, null] },
    { name: "find_customer", sql: FIND_CUSTOMER_SQL, params: [orgId, SECRET_CUSTOMER] },
    { name: "placement", sql: PLACEMENT_SQL, params: [orgId] },
    { name: "get_settings", sql: GET_SETTINGS_SQL, params: [orgId] },
    { name: "get_playbook", sql: GET_PLAYBOOK_SQL, params: [orgId] },
    { name: "products_by_name", sql: FIND_PRODUCTS_SQL, params: [orgId, ["basmati rice 5kg"]] },
    { name: "search_policies", sql: SEARCH_POLICIES_SQL, params: [orgId, toVectorText(discountQuestion), TEST_MODEL, 50] },
    { name: "search_products", sql: SEARCH_PRODUCTS_SQL, params: [orgId, toVectorText(discountQuestion), TEST_MODEL, 50] },
    { name: "count_passages", sql: COUNT_PASSAGES_SQL, params: [orgId] },
    { name: "form_customers", sql: FORM_CUSTOMERS_SQL, params: [orgId, 50] },
    { name: "form_products", sql: FORM_PRODUCTS_SQL, params: [orgId, 50] },
    { name: "count_products", sql: COUNT_PRODUCTS_SQL, params: [orgId] },
  ];
}
const isEmpty = (rows: Record<string, unknown>[]) => rows.every((r) => Object.values(r).every((v) => v === 0 || v === null));

async function queryCheck(checks: Check[]): Promise<string[]> {
  return withClient(testEnv.TEST_DATABASE_URL, async (db) => {
    const findings: string[] = [];
    for (const c of checks) {
      const { rows } = await db.query(c.sql, c.params);
      if (!isEmpty(rows)) findings.push(`${c.name}: returned another company's rows`);
    }
    return findings;
  });
}

describe("the query check", () => {
  it("every query the tools run is filtered on its company, even with row-level security bypassed", async () => {
    expect(await queryCheck(everyQuery(eve.orgId))).toEqual([]);
    // The queries written inside sales.ts's functions, the same way.
    await withClient(testEnv.TEST_DATABASE_URL, async (db) => {
      expect(await hasSalesData(db, eve.orgId)).toBe(false);
      const counts = JSON.stringify(await Promise.all(COMPARISONS.map((c) => compareDesigns(db, eve.orgId, c))));
      for (const marker of [...SECRET_MARKERS, "Hamza", "Basmati"]) expect(counts).not.toContain(marker);
    });
  });

  it("catches a query with no org_id filter, which the data matrix can't", async () => {
    // The planted bug: monthly_revenue without its company filter ($1 stays,
    // so the query still runs).
    const planted: Check = {
      name: "monthly_revenue without org_id",
      sql: QUESTIONS.monthly_revenue.sql.replace("WHERE o.org_id = $1 AND", "WHERE $1::text IS NOT NULL AND"),
      params: [eve.orgId, EARLIEST, LATEST],
    };
    expect(planted.sql).not.toBe(QUESTIONS.monthly_revenue.sql);

    // Through forTenant, as the connector: row-level security still hides
    // every other company's rows, so the matrix sees nothing wrong...
    const viaConnector = await viaForTenant(eve.orgId, async (db) => (await db.query(planted.sql, planted.params)).rows);
    expect(viaConnector).toEqual([]);

    // ...but run as a role that bypasses row-level security, the missing
    // filter shows at once.
    expect(await queryCheck([planted])).toEqual(["monthly_revenue without org_id: returned another company's rows"]);
  });
});
