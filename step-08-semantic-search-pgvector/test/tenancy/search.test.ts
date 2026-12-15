// Search by meaning, as three companies: Alice's (shared tier), Dana's (its
// own database) and Eve's (shared tier, with nothing in it). The test embedder
// is used, so these prove our code and the isolation, not the real model.
import { beforeAll, describe, expect, it } from "vitest";
import { forTenant } from "../../src/db";
import { TEST_MODEL, testEmbedder, toVectorText } from "../../src/embeddings";
import { SEARCH_POLICIES_SQL, SEARCH_PRODUCTS_SQL } from "../../src/policies";
import { enterpriseSql, makeEnterprise, ownerSql, testEnv } from "../db";
import { connect, rpc, type Connection } from "../helpers";

const SLOW_TEST = 300_000;
let id = 5000;
const callTool = async (token: string, name: string, args: Record<string, unknown> = {}) =>
  (await rpc(token, ++id, "tools/call", { name, arguments: args }, name)).result;
const ask = (who: Connection, question: string) => callTool(who.token, "search_sales_policy", { question });

let alice: Connection;
let dana: Connection;
let eve: Connection;

// The same question, with a different rule and a word only that company uses.
const QUESTION = "What discount can a salesperson give?";
const ALICES = "# Discounts\n\n1. A salesperson may give a discount of 10%, code zebrafish.\n2. Opened boxes can't be returned.";
const DANAS = "# Discounts\n\n1. A salesperson may give a discount of 4%, code marmalade.";

const addDiscounts = (who: Connection, text: string) => callTool(who.token, "add_policy_document", { documentId: "discounts", title: "Discounts", text });

// What `npm run embed` does for products, with the test embedder.
async function embedProducts(sql: typeof ownerSql, orgId: string): Promise<void> {
  const rows = await sql<{ product_id: number; description: string }>("SELECT product_id, description FROM products WHERE org_id = $1", [orgId]);
  const vectors = await testEmbedder.embed(rows.map((r) => r.description));
  await sql(
    `UPDATE products AS p SET description_embedding = n.embedding::vector, description_embedding_model = $2
     FROM unnest($3::int[], $4::text[]) AS n (product_id, embedding) WHERE p.org_id = $1 AND p.product_id = n.product_id`,
    [orgId, TEST_MODEL, rows.map((r) => r.product_id), vectors.map(toVectorText)],
  );
}

beforeAll(async () => {
  alice = await connect("search-alice@example.com");
  dana = await connect("search-dana@example.com");
  eve = await connect("search-eve@example.com");
  // The database takes one enterprise company; another test file made its own.
  await ownerSql("DELETE FROM tenants WHERE database = 'HYPERDRIVE_ENTERPRISE'");
  await makeEnterprise(dana.orgId);
  for (const [who, sql, text] of [[alice, ownerSql, ALICES], [dana, enterpriseSql, DANAS]] as const) {
    await sql("SELECT copy_demo_data($1)", [who.orgId]);
    await embedProducts(sql, who.orgId);
    const saved = await addDiscounts(who, text);
    expect(saved.isError, saved.content[0].text).toBeFalsy();
  }
}, SLOW_TEST);

describe("each company finds its own rules only", () => {
  it("the same question gets each company's own rule, with its document and line", async () => {
    for (const [who, own, other] of [[alice, "zebrafish", "marmalade"], [dana, "marmalade", "zebrafish"]] as const) {
      const reply = await ask(who, QUESTION);
      expect(reply.structuredContent.passages[0]).toMatchObject({ document: "discounts", title: "Discounts", line: 3 });
      expect(reply.structuredContent.passages[0].content).toContain(own);
      expect(JSON.stringify(reply)).not.toContain(other);
    }
  });

  it("asking for the other company's exact words finds nothing of it", async () => {
    for (const [who, other] of [[alice, "marmalade"], [dana, "zebrafish"], [eve, "zebrafish"]] as const) {
      const reply = await ask(who, `code ${other}`);
      for (const p of reply.structuredContent.passages) expect(p.content).not.toContain(other);
    }
  });

  it("no passage of one company is in the other's database", async () => {
    expect(await enterpriseSql("SELECT 1 FROM policy_passages WHERE org_id = $1", [alice.orgId])).toEqual([]);
    expect(await ownerSql("SELECT 1 FROM policy_passages WHERE org_id = $1", [dana.orgId])).toEqual([]);
  });

  it("row-level security still guards a search with its company filter removed", async () => {
    const [question] = await testEmbedder.embed([QUESTION]);
    const sql = SEARCH_POLICIES_SQL.replace("p.org_id = $1 AND", "$1::text IS NOT NULL AND").replace("d.org_id = p.org_id AND", "");
    expect(sql).not.toBe(SEARCH_POLICIES_SQL);
    const asCompany = (orgId: string) =>
      forTenant({ orgId }, async (db) => (await db.query(sql, [orgId, toVectorText(question), TEST_MODEL, 50])).rows, testEnv.TEST_CONNECTOR_URL);
    expect(JSON.stringify(await asCompany(alice.orgId))).toContain("zebrafish");
    expect(await asCompany(eve.orgId)).toEqual([]);
  });

  it("both searches are filtered on the company even where row-level security is bypassed", async () => {
    const [question] = await testEmbedder.embed([QUESTION]);
    for (const sql of [SEARCH_POLICIES_SQL, SEARCH_PRODUCTS_SQL]) {
      const params = (orgId: string) => [orgId, toVectorText(question), TEST_MODEL, 50];
      expect(await ownerSql(sql, params(eve.orgId))).toEqual([]);
      expect((await ownerSql(sql, params(alice.orgId))).length).toBeGreaterThan(0);
    }
  });
});

describe("the vector index", () => {
  it("can't make a company's search come back short because of other companies' rows", async () => {
    // Sixty passages of another company, all nearer to the question than
    // Alice's own. An index scan meets those first (its default is 40 rows).
    const [question] = await testEmbedder.embed([QUESTION]);
    await ownerSql("INSERT INTO policy_documents (org_id, document_id, title, updated_by) VALUES ('crowd', 'crowd', 'Crowd', 'test')");
    await ownerSql(
      "INSERT INTO policy_passages (org_id, document_id, line, content, embedding, embedding_model) SELECT 'crowd', 'crowd', n, 'crowd', $1::vector, $2 FROM generate_series(1, 60) AS n",
      [toVectorText(question), TEST_MODEL],
    );
    try {
      const rows = await forTenant(
        alice,
        async (db) => {
          // Push Postgres to use the index, which it wouldn't at this size.
          await db.query("SET LOCAL enable_seqscan = off; SET LOCAL enable_sort = off; SET LOCAL enable_bitmapscan = off");
          const params = [alice.orgId, toVectorText(question), TEST_MODEL, 2];
          const plan = await db.query(`EXPLAIN ${SEARCH_POLICIES_SQL}`, params);
          expect(JSON.stringify(plan.rows)).toContain("policy_passages_embedding");
          return (await db.query(SEARCH_POLICIES_SQL, params)).rows;
        },
        testEnv.TEST_CONNECTOR_URL,
      );
      expect(rows).toHaveLength(2);
      expect(JSON.stringify(rows)).not.toContain("crowd");
    } finally {
      await ownerSql("DELETE FROM policy_documents WHERE org_id = 'crowd'");
    }
  });
});

describe("citing and abstaining", () => {
  it("abstains on a question the policies don't cover", async () => {
    const { structuredContent } = await ask(alice, "What is the capital of France?");
    expect(structuredContent).toMatchObject({ abstained: true, passages: [] });
    expect(structuredContent.message).toContain("don't cover it");
  });

  it("a company with no documents gets an abstention that says so", async () => {
    const { structuredContent } = await ask(eve, QUESTION);
    expect(structuredContent).toMatchObject({ abstained: true, passages: [] });
    expect(structuredContent.message).toContain("no policy documents yet");
  });

  it("never compares with rules another model embedded: it says so instead", async () => {
    await ownerSql("UPDATE policy_passages SET embedding_model = 'another-model' WHERE org_id = $1", [alice.orgId]);
    try {
      const reply = await ask(alice, QUESTION);
      expect(reply.isError).toBe(true);
      expect(reply.content[0].text).toContain("npm run embed");
    } finally {
      await ownerSql("UPDATE policy_passages SET embedding_model = $2 WHERE org_id = $1", [alice.orgId, TEST_MODEL]);
    }
  });
});

describe("products by meaning", () => {
  it("finds a product by its use, and abstains when nothing fits", async () => {
    for (const who of [alice, dana]) {
      const found = (await callTool(who.token, "find_products", { need: "something for washing clothes" })).structuredContent;
      expect(found.products[0]).toMatchObject({ product: "Laundry Powder 1kg", category: "Household" });
      const none = (await callTool(who.token, "find_products", { need: "laptop charger" })).structuredContent;
      expect(none).toMatchObject({ abstained: true, products: [] });
    }
  });

  it("a company with no products finds none", async () => {
    expect((await callTool(eve.token, "find_products", { need: "washing clothes" })).structuredContent).toMatchObject({ abstained: true, products: [] });
  });
});

describe("adding documents", () => {
  it("replaces the whole previous version, for that company only", async () => {
    const add = (text: string) => callTool(alice.token, "add_policy_document", { documentId: "shipping", title: "Shipping", text });
    expect((await add("1. Delivery takes three days.\n2. Delivery to Quetta costs extra.")).structuredContent).toMatchObject({ rules: 2, replaced: false });
    expect((await add("1. Delivery takes five days.")).structuredContent).toMatchObject({ rules: 1, replaced: true });
    const rows = await ownerSql("SELECT org_id, line, content FROM policy_passages WHERE document_id = 'shipping'");
    expect(rows).toEqual([{ org_id: alice.orgId, line: 1, content: "Delivery takes five days." }]);
  });

  it("two companies can use the same document name", async () => {
    await addDiscounts(dana, DANAS);
    expect((await ask(alice, QUESTION)).structuredContent.passages[0].content).toContain("zebrafish");
  });

  it("refuses a document with no rules, and saves nothing", async () => {
    const reply = await callTool(alice.token, "add_policy_document", { documentId: "empty", title: "Empty", text: "# Only a heading" });
    expect(reply.isError).toBe(true);
    expect(reply.content[0].text).toContain("Nothing was saved");
    expect(await ownerSql("SELECT 1 FROM policy_documents WHERE document_id = 'empty'")).toEqual([]);
  });
});
