// The sales data the tools read: fixed SQL only.
//
// Every query here was written and reviewed by us. The model picks WHICH
// query to run (a name from a list) and may pass a date range and a limit,
// which go to Postgres as parameters ($1, $2, ...), never pasted into the SQL
// text. So the model can't run SQL of its own, and a quote in a value can't
// change a query (book lesson 19.3).
//
// Every query is scoped to ONE company: $1 is always the caller's orgId, from
// the verified identity, and every table is filtered on org_id. Step 6 adds
// row-level security so the database enforces this too.
import type { Db } from "./db";

// ---------- answer_business_question ----------

type Question = {
  title: string;
  // Whether the SQL takes $4, the most rows to return.
  usesLimit: boolean;
  sql: string;
};

// Orders and their lines, for one company, between two dates (inclusive).
// A query puts SALES first, any other JOINs after it, then IN_RANGE.
const SALES = `
  FROM orders AS o
  JOIN order_items AS oi ON oi.org_id = o.org_id AND oi.order_id = o.order_id`;
const IN_RANGE = `
  WHERE o.org_id = $1 AND o.order_date BETWEEN $2::date AND $3::date`;

export const QUESTIONS = {
  monthly_revenue: {
    title: "Revenue and number of orders for each month",
    usesLimit: false,
    sql: `
      SELECT to_char(o.order_date, 'YYYY-MM') AS month,
             count(DISTINCT o.order_id)::int AS orders,
             sum(oi.quantity * oi.unit_price)::float8 AS revenue
      ${SALES}
      ${IN_RANGE}
      GROUP BY 1
      ORDER BY 1`,
  },
  top_products: {
    title: "Products that brought in the most revenue",
    usesLimit: true,
    sql: `
      SELECT p.name AS product, c.name AS category,
             sum(oi.quantity)::int AS units_sold,
             sum(oi.quantity * oi.unit_price)::float8 AS revenue
      ${SALES}
      JOIN products AS p ON p.org_id = oi.org_id AND p.product_id = oi.product_id
      JOIN categories AS c ON c.org_id = p.org_id AND c.category_id = p.category_id
      ${IN_RANGE}
      GROUP BY p.product_id, p.name, c.name
      ORDER BY revenue DESC, product
      LIMIT $4`,
  },
  top_products_by_quantity: {
    title: "Products sold in the largest quantities",
    usesLimit: true,
    sql: `
      SELECT p.name AS product, c.name AS category,
             sum(oi.quantity)::int AS units_sold,
             count(DISTINCT o.order_id)::int AS orders
      ${SALES}
      JOIN products AS p ON p.org_id = oi.org_id AND p.product_id = oi.product_id
      JOIN categories AS c ON c.org_id = p.org_id AND c.category_id = p.category_id
      ${IN_RANGE}
      GROUP BY p.product_id, p.name, c.name
      ORDER BY units_sold DESC, product
      LIMIT $4`,
  },
  best_customers: {
    title: "Customers who spent the most",
    usesLimit: true,
    sql: `
      SELECT cu.name AS customer, cu.city,
             count(DISTINCT o.order_id)::int AS orders,
             sum(oi.quantity * oi.unit_price)::float8 AS revenue
      ${SALES}
      JOIN customers AS cu ON cu.org_id = o.org_id AND cu.customer_id = o.customer_id
      ${IN_RANGE}
      GROUP BY cu.customer_id, cu.name, cu.city
      ORDER BY revenue DESC, customer
      LIMIT $4`,
  },
  revenue_by_category: {
    title: "Revenue for each product category",
    usesLimit: false,
    sql: `
      SELECT c.name AS category, c.tax_rate::float8 AS tax_rate_percent,
             sum(oi.quantity)::int AS units_sold,
             sum(oi.quantity * oi.unit_price)::float8 AS revenue
      ${SALES}
      JOIN products AS p ON p.org_id = oi.org_id AND p.product_id = oi.product_id
      JOIN categories AS c ON c.org_id = p.org_id AND c.category_id = p.category_id
      ${IN_RANGE}
      GROUP BY c.category_id, c.name, c.tax_rate
      ORDER BY revenue DESC, category`,
  },
  revenue_by_city: {
    title: "Revenue for each customer city (the customer's current city)",
    usesLimit: false,
    sql: `
      SELECT cu.city,
             count(DISTINCT cu.customer_id)::int AS customers,
             sum(oi.quantity * oi.unit_price)::float8 AS revenue
      ${SALES}
      JOIN customers AS cu ON cu.org_id = o.org_id AND cu.customer_id = o.customer_id
      ${IN_RANGE}
      GROUP BY cu.city
      ORDER BY revenue DESC, city`,
  },
  average_order_value: {
    title: "Number of orders, total revenue and average order value",
    usesLimit: false,
    sql: `
      SELECT count(*)::int AS orders,
             coalesce(sum(order_total), 0)::float8 AS revenue,
             coalesce(round(avg(order_total), 2), 0)::float8 AS average_order_value
      FROM (
        SELECT o.order_id, sum(oi.quantity * oi.unit_price) AS order_total
        ${SALES}
        ${IN_RANGE}
        GROUP BY o.order_id
      ) AS per_order`,
  },
  repeat_customers: {
    title: "Customers who ordered more than once",
    usesLimit: true,
    sql: `
      SELECT cu.name AS customer, cu.city,
             count(*)::int AS orders,
             min(o.order_date)::text AS first_order,
             max(o.order_date)::text AS last_order
      FROM orders AS o
      JOIN customers AS cu ON cu.org_id = o.org_id AND cu.customer_id = o.customer_id
      WHERE o.org_id = $1 AND o.order_date BETWEEN $2::date AND $3::date
      GROUP BY cu.customer_id, cu.name, cu.city
      HAVING count(*) > 1
      ORDER BY orders DESC, customer
      LIMIT $4`,
  },
  products_not_sold: {
    title: "Products in the catalog with no sales in the period",
    usesLimit: true,
    sql: `
      SELECT p.name AS product, c.name AS category, p.list_price::float8 AS list_price
      FROM products AS p
      JOIN categories AS c ON c.org_id = p.org_id AND c.category_id = p.category_id
      WHERE p.org_id = $1
        AND NOT EXISTS (
          SELECT 1
          FROM order_items AS oi
          JOIN orders AS o ON o.org_id = oi.org_id AND o.order_id = oi.order_id
          WHERE oi.org_id = p.org_id AND oi.product_id = p.product_id
            AND o.order_date BETWEEN $2::date AND $3::date
        )
      ORDER BY product
      LIMIT $4`,
  },
  price_history: {
    title: "Products sold at more than one price (the price at the time of sale, kept on each order line)",
    usesLimit: true,
    sql: `
      SELECT p.name AS product, p.list_price::float8 AS list_price,
             min(oi.unit_price)::float8 AS lowest_sale_price,
             max(oi.unit_price)::float8 AS highest_sale_price,
             string_agg(DISTINCT oi.unit_price::text, ', ' ORDER BY oi.unit_price::text) AS prices_charged
      ${SALES}
      JOIN products AS p ON p.org_id = oi.org_id AND p.product_id = oi.product_id
      ${IN_RANGE}
      GROUP BY p.product_id, p.name, p.list_price
      HAVING count(DISTINCT oi.unit_price) > 1
      ORDER BY product
      LIMIT $4`,
  },
} satisfies Record<string, Question>;

export type QuestionName = keyof typeof QUESTIONS;
export const QUESTION_NAMES = Object.keys(QUESTIONS) as [QuestionName, ...QuestionName[]];

export type Cell = string | number | null;
export type Row = Record<string, Cell>;

// Used when the caller gives no dates: every sale the company has.
export const EARLIEST = "1900-01-01";
export const LATEST = "2999-12-31";

export async function hasSalesData(db: Db, orgId: string): Promise<boolean> {
  const { rows } = await db.query<{ has: boolean }>(
    "SELECT EXISTS (SELECT 1 FROM products WHERE org_id = $1) OR EXISTS (SELECT 1 FROM staging.flat_sales WHERE org_id = $1) AS has",
    [orgId],
  );
  return rows[0].has;
}

export async function answerQuestion(
  db: Db,
  orgId: string,
  question: QuestionName,
  range: { from: string; to: string },
  limit: number,
): Promise<{ columns: string[]; rows: Row[] }> {
  const spec: Question = QUESTIONS[question];
  const params: (string | number)[] = [orgId, range.from, range.to];
  if (spec.usesLimit) params.push(limit);
  const result = await db.query<Row>(spec.sql, params);
  return { columns: result.fields.map((f) => f.name), rows: result.rows };
}

// ---------- describe_schema ----------

// What each table is for, in words the model can repeat to the user.
const TABLE_PURPOSE: Record<string, string> = {
  customers: "One row per customer of the company: name, email (unique in the company) and current city.",
  categories: "One row per product category, with the sales tax rate in percent that applies to it.",
  products: "The catalog: one row per product, its category and today's list price, even if it was never sold.",
  orders: "One row per order: its number, date and the customer who placed it.",
  order_items: "One row per product on an order: quantity and unit_price, the price at the time of sale (a copy kept on purpose).",
  flat_sales: "The original spreadsheet as it arrived: one row per order line, repeating customer and product details; some rows hold several products in one cell.",
  sales_1nf: "Step 1 of normalizing: one product per row, with real number types (first normal form).",
  orders_2nf: "Step 2: the order's date and customer, moved out because they depend on the order alone (second normal form).",
  products_2nf: "Step 2: the product's category, tax rate and list price, moved out because they depend on the product alone.",
  order_lines_2nf: "Step 2: what depends on the whole key (order and product): quantity and the sale price.",
};

const DESIGNS = {
  normalized: { schema: "public", tables: ["customers", "categories", "products", "orders", "order_items"] },
  staging: { schema: "staging", tables: ["flat_sales", "sales_1nf", "orders_2nf", "products_2nf", "order_lines_2nf"] },
} as const;

export type Design = keyof typeof DESIGNS;

export type TableInfo = {
  table: string;
  purpose: string;
  columns: { name: string; type: string; nullable: boolean }[];
  primaryKey: string | null;
  foreignKeys: string[];
  unique: string[];
  checks: string[];
};

// The schema comes from Postgres's own catalog, so it is always the live
// design, not what we think we migrated. It holds no company data.
export async function describeSchema(db: Db, design: Design): Promise<TableInfo[]> {
  const { schema, tables } = DESIGNS[design];
  const columns = await db.query<{ table_name: string; column_name: string; data_type: string; is_nullable: string }>(
    `SELECT table_name, column_name, data_type, is_nullable
     FROM information_schema.columns
     WHERE table_schema = $1 AND table_name = ANY($2::text[])
     ORDER BY table_name, ordinal_position`,
    [schema, tables],
  );
  const constraints = await db.query<{ table_name: string; kind: string; definition: string }>(
    `SELECT cl.relname AS table_name, con.contype::text AS kind, pg_get_constraintdef(con.oid) AS definition
     FROM pg_constraint AS con
     JOIN pg_class AS cl ON cl.oid = con.conrelid
     JOIN pg_namespace AS n ON n.oid = cl.relnamespace
     WHERE n.nspname = $1 AND cl.relname = ANY($2::text[]) AND con.contype IN ('p', 'f', 'u', 'c')
     ORDER BY cl.relname, con.contype, definition`,
    [schema, tables],
  );
  return tables
    .filter((t) => columns.rows.some((c) => c.table_name === t))
    .map((table) => {
      const mine = constraints.rows.filter((c) => c.table_name === table);
      const of = (kind: string) => mine.filter((c) => c.kind === kind).map((c) => c.definition);
      return {
        table: schema === "public" ? table : `${schema}.${table}`,
        purpose: TABLE_PURPOSE[table] ?? "",
        columns: columns.rows
          .filter((c) => c.table_name === table)
          .map((c) => ({ name: c.column_name, type: c.data_type, nullable: c.is_nullable === "YES" })),
        primaryKey: of("p")[0] ?? null,
        foreignKeys: of("f"),
        unique: of("u"),
        checks: of("c"),
      };
    });
}

// ---------- compare_designs ----------

export const COMPARISONS = ["customer_cities", "total_revenue", "product_catalog"] as const;
export type Comparison = (typeof COMPARISONS)[number];

export type ComparisonResult = {
  comparison: Comparison;
  flat: Record<string, unknown>;
  normalized: Record<string, unknown>;
  anomaly: string;
};

// A spreadsheet cell that holds exactly one number (no lists like "1450, 1150").
const ONE_NUMBER = String.raw`'^\s*\d+(\.\d+)?\s*$'`;

export async function compareDesigns(db: Db, orgId: string, comparison: Comparison): Promise<ComparisonResult> {
  if (comparison === "customer_cities") {
    const flat = await db.query<{ email: string; name: string; cities: string[] }>(
      `SELECT customer_email AS email, min(customer_name) AS name,
              array_agg(DISTINCT customer_city ORDER BY customer_city) AS cities
       FROM staging.flat_sales WHERE org_id = $1
       GROUP BY customer_email ORDER BY name`,
      [orgId],
    );
    const several = flat.rows.filter((r) => r.cities.length > 1);
    const normalized = await db.query<{ name: string; email: string; city: string }>(
      "SELECT name, email, city FROM customers WHERE org_id = $1 AND email = ANY($2::text[]) ORDER BY name",
      [orgId, several.map((r) => r.email)],
    );
    const total = await db.query<{ n: number }>("SELECT count(*)::int AS n FROM customers WHERE org_id = $1", [orgId]);
    return {
      comparison,
      flat: { customers: flat.rows.length, customersWithMoreThanOneCity: several.map(({ name, cities }) => ({ name, cities })) },
      normalized: { customers: total.rows[0].n, thoseCustomersNow: normalized.rows.map(({ name, city }) => ({ name, city })) },
      anomaly:
        several.length === 0
          ? "No customer has conflicting cities in the flat table."
          : "Update anomaly: the flat table types the customer's city on every order line, so when a customer moved, older rows kept the old city and the same customer now has two cities. In the normalized design the city is stored once, in customers, so there is one answer.",
    };
  }

  if (comparison === "total_revenue") {
    const flat = await db.query<{ rows: number; usable_rows: number; revenue: number; unusable_orders: string[] | null }>(
      `SELECT count(*)::int AS rows,
              count(*) FILTER (WHERE unit_price ~ ${ONE_NUMBER} AND quantity ~ ${ONE_NUMBER})::int AS usable_rows,
              coalesce(sum(CASE WHEN unit_price ~ ${ONE_NUMBER} AND quantity ~ ${ONE_NUMBER}
                                THEN unit_price::numeric * quantity::numeric END), 0)::float8 AS revenue,
              array_agg(order_number ORDER BY order_number)
                FILTER (WHERE NOT (unit_price ~ ${ONE_NUMBER} AND quantity ~ ${ONE_NUMBER})) AS unusable_orders
       FROM staging.flat_sales WHERE org_id = $1`,
      [orgId],
    );
    const normalized = await db.query<{ lines: number; revenue: number }>(
      "SELECT count(*)::int AS lines, coalesce(sum(quantity * unit_price), 0)::float8 AS revenue FROM order_items WHERE org_id = $1",
      [orgId],
    );
    const f = flat.rows[0];
    const n = normalized.rows[0];
    return {
      comparison,
      flat: {
        spreadsheetRows: f.rows,
        rowsThatCanBeAdded: f.usable_rows,
        revenueFromThoseRows: f.revenue,
        ordersWithSeveralProductsInOneCell: (f.unusable_orders ?? []).slice(0, 10),
      },
      normalized: { orderLines: n.lines, revenue: n.revenue },
      anomaly: `First normal form: ${f.rows - f.usable_rows} spreadsheet row(s) hold several prices and quantities in one cell, such as "1450, 1150", which SQL can't multiply or add. Summing only the rows that hold one number gives ${f.revenue}, missing ${Math.round((n.revenue - f.revenue) * 100) / 100} rupees. After splitting every list into its own row, the total is ${n.revenue}.`,
    };
  }

  const flatProducts = await db.query<{ distinct_cells: number; cells_with_lists: number }>(
    `SELECT count(DISTINCT product_name)::int AS distinct_cells,
            count(DISTINCT product_name) FILTER (WHERE product_name LIKE '%,%')::int AS cells_with_lists
     FROM staging.flat_sales WHERE org_id = $1`,
    [orgId],
  );
  const flatPrices = await db.query<{ product: string; prices: string }>(
    `SELECT product_name AS product, string_agg(DISTINCT unit_price, ', ' ORDER BY unit_price) AS prices
     FROM staging.flat_sales
     WHERE org_id = $1 AND product_name NOT LIKE '%,%'
     GROUP BY product_name HAVING count(DISTINCT unit_price) > 1 ORDER BY product`,
    [orgId],
  );
  const catalog = await db.query<{ products: number }>("SELECT count(*)::int AS products FROM products WHERE org_id = $1", [orgId]);
  const neverSold = await db.query<{ name: string; list_price: number }>(
    `SELECT p.name, p.list_price::float8 AS list_price FROM products AS p
     WHERE p.org_id = $1
       AND NOT EXISTS (SELECT 1 FROM order_items AS oi WHERE oi.org_id = p.org_id AND oi.product_id = p.product_id)
     ORDER BY p.name`,
    [orgId],
  );
  const fp = flatProducts.rows[0];
  return {
    comparison,
    flat: {
      distinctProductCells: fp.distinct_cells,
      cellsThatAreReallyListsOfProducts: fp.cells_with_lists,
      productsWithMoreThanOnePrice: flatPrices.rows,
    },
    normalized: {
      products: catalog.rows[0].products,
      productsNeverSold: neverSold.rows,
    },
    anomaly:
      "Insert anomaly: the flat table can only hold a product once someone has bought it, so a new product (like one in productsNeverSold) has nowhere to go. Counting distinct product cells also counts lists like 'Rice, Flour' as products. And with only sale prices, a product shows several prices with no way to tell which is today's; the normalized design keeps today's price once in products.list_price and the price at the time of sale on each order line, on purpose. (Delete anomaly: delete the only order of a product, and the flat table forgets the product exists.)",
  };
}
