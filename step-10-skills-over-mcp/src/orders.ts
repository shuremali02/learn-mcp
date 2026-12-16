// Orders: list them page by page, sum them up, and record a new one.
//
// Same rules as sales.ts: fixed SQL only, every value a parameter, and every
// query filtered on org_id = $1 even though row-level security filters it
// again (two guards: the query check in the tests proves the first, the data
// matrix the second). Each function runs inside forTenant's transaction.
import type { Db } from "./db";
import { EARLIEST, LATEST, answerQuestion, type Row } from "./sales";

// ---------- list_orders ----------

export const PAGE_SIZE_DEFAULT = 20;
export const PAGE_SIZE_MAX = 50;

export type OrderFilters = {
  from?: string;
  to?: string;
  customer?: string; // part of the customer's name, or their exact email
  product?: string; // part of a product's name
};

export type OrderRow = {
  order_number: string;
  order_date: string;
  customer: string;
  city: string;
  products: string;
  lines: number;
  total: number;
};

// Where the next page starts: the last order of this page, in the list's
// order (newest date first, then highest order_id). Keyset paging: no OFFSET,
// so page 50 is as fast as page 1 and a new order can't shift the pages.
export type Cursor = { date: string; id: number };

export function encodeCursor(c: Cursor): string {
  return btoa(JSON.stringify(c)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

// A cursor comes back from the model, so it is untrusted input: decode it
// carefully and return null for anything that isn't one of ours.
export function decodeCursor(text: string): Cursor | null {
  try {
    const json = JSON.parse(atob(text.replace(/-/g, "+").replace(/_/g, "/")));
    if (typeof json?.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(json.date) && Number.isInteger(json?.id) && json.id > 0) {
      return { date: json.date, id: json.id };
    }
  } catch {
    // fall through
  }
  return null;
}

// LIKE treats % and _ as wildcards; a customer called "100%_Mart" must match
// itself, not everything.
const likeEscape = (text: string) => `%${text.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

// $1 company, $2 from, $3 to, $4 customer pattern or NULL, $5 customer email
// or NULL, $6 product pattern or NULL.
const ORDER_FILTERS = `
  WHERE o.org_id = $1
    AND o.order_date BETWEEN $2::date AND $3::date
    AND ($4::text IS NULL OR cu.name ILIKE $4 OR lower(cu.email) = $5)
    AND ($6::text IS NULL OR EXISTS (
      SELECT 1 FROM order_items AS fi
      JOIN products AS fp ON fp.org_id = fi.org_id AND fp.product_id = fi.product_id
      WHERE fi.org_id = o.org_id AND fi.order_id = o.order_id AND fp.name ILIKE $6))`;

export const LIST_ORDERS_SQL = `
  SELECT o.order_id, o.order_number, o.order_date::text AS order_date,
         cu.name AS customer, cu.city,
         string_agg(p.name || ' x' || oi.quantity, ', ' ORDER BY p.name) AS products,
         count(*)::int AS lines,
         sum(oi.quantity * oi.unit_price)::float8 AS total
  FROM orders AS o
  JOIN customers AS cu ON cu.org_id = o.org_id AND cu.customer_id = o.customer_id
  JOIN order_items AS oi ON oi.org_id = o.org_id AND oi.order_id = o.order_id
  JOIN products AS p ON p.org_id = oi.org_id AND p.product_id = oi.product_id
  ${ORDER_FILTERS}
    AND ($7::date IS NULL OR (o.order_date, o.order_id) < ($7::date, $8::int))
  GROUP BY o.order_id, o.order_number, o.order_date, cu.name, cu.city
  ORDER BY o.order_date DESC, o.order_id DESC
  LIMIT $9`;

// The short summary that comes with every page: how many orders match the
// filters in all, and what they add up to.
export const COUNT_ORDERS_SQL = `
  SELECT count(DISTINCT o.order_id)::int AS orders,
         coalesce(sum(oi.quantity * oi.unit_price), 0)::float8 AS revenue
  FROM orders AS o
  JOIN customers AS cu ON cu.org_id = o.org_id AND cu.customer_id = o.customer_id
  JOIN order_items AS oi ON oi.org_id = o.org_id AND oi.order_id = o.order_id
  ${ORDER_FILTERS}`;

function filterParams(orgId: string, f: OrderFilters): (string | null)[] {
  const customer = f.customer?.trim() || null;
  const product = f.product?.trim() || null;
  return [
    orgId,
    f.from ?? EARLIEST,
    f.to ?? LATEST,
    customer ? likeEscape(customer) : null,
    customer ? customer.toLowerCase() : null,
    product ? likeEscape(product) : null,
  ];
}

export async function listOrders(
  db: Db,
  orgId: string,
  filters: OrderFilters,
  pageSize: number,
  after: Cursor | null,
): Promise<{ orders: OrderRow[]; nextCursor: string | null; matching: { orders: number; revenue: number } }> {
  const params = filterParams(orgId, filters);
  // Ask for one extra row: if it comes back, there is another page.
  const { rows } = await db.query<OrderRow & { order_id: number }>(LIST_ORDERS_SQL, [
    ...params,
    after?.date ?? null,
    after?.id ?? null,
    pageSize + 1,
  ]);
  const page = rows.slice(0, pageSize);
  const last = page.at(-1);
  const nextCursor = rows.length > pageSize && last ? encodeCursor({ date: last.order_date, id: last.order_id }) : null;
  const count = await db.query<{ orders: number; revenue: number }>(COUNT_ORDERS_SQL, params);
  // order_id is internal; the order number is what people use.
  return { orders: page.map(({ order_id: _id, ...order }) => order), nextCursor, matching: count.rows[0] };
}

// ---------- get_sales_summary ----------

export const GROUPINGS = ["month", "product", "customer"] as const;
export type Grouping = (typeof GROUPINGS)[number];

// Reuses the reviewed queries behind answer_business_question.
const QUESTION_FOR: Record<Grouping, "monthly_revenue" | "top_products" | "best_customers"> = {
  month: "monthly_revenue",
  product: "top_products",
  customer: "best_customers",
};

export async function salesSummary(
  db: Db,
  orgId: string,
  groupBy: Grouping,
  range: { from: string; to: string },
  limit: number,
): Promise<{ groups: Row[]; totals: { orders: number; revenue: number; average_order_value: number } }> {
  const groups = await answerQuestion(db, orgId, QUESTION_FOR[groupBy], range, limit);
  const totals = await answerQuestion(db, orgId, "average_order_value", range, limit);
  return { groups: groups.rows, totals: totals.rows[0] as { orders: number; revenue: number; average_order_value: number } };
}

// ---------- create_order ----------

export type NewOrder = {
  customer: string; // the customer's exact email or exact name
  orderDate: string;
  items: { product: string; quantity: number }[]; // exact product names
};

export type CreatedOrder = {
  order_number: string;
  order_date: string;
  customer: string;
  items: { product: string; quantity: number; unit_price: number; line_total: number }[];
  total: number;
};

// Something the user can fix: a customer or product that isn't found, or a
// name that matches more than one customer. The message is safe to show.
export class OrderInputError extends Error {}

export const FIND_CUSTOMER_SQL = `
  SELECT customer_id, name FROM customers
  WHERE org_id = $1 AND (lower(email) = lower($2) OR lower(name) = lower($2))
  ORDER BY customer_id
  LIMIT 2`;

export const FIND_PRODUCTS_SQL = `
  SELECT product_id, name, list_price::float8 AS list_price FROM products
  WHERE org_id = $1 AND lower(name) = ANY($2::text[])`;

export const INSERT_ORDER_SQL = `
  INSERT INTO orders (org_id, order_number, customer_id, order_date)
  VALUES ($1, $2, $3, $4::date)
  RETURNING order_id`;

// unit_price is copied from today's list price on purpose (step 5): a later
// price change must not rewrite what this customer was charged.
export const INSERT_ITEM_SQL = `
  INSERT INTO order_items (org_id, order_id, product_id, quantity, unit_price)
  SELECT $1, $2, p.product_id, $4, p.list_price
  FROM products AS p
  WHERE p.org_id = $1 AND p.product_id = $3
  RETURNING unit_price::float8 AS unit_price`;

// A new order number like SO-20261211-4F9K2Q. Random, so two orders created
// at the same moment don't collide, and readable over the phone.
function newOrderNumber(orderDate: string): string {
  const alphabet = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
  const bytes = crypto.getRandomValues(new Uint8Array(6));
  const suffix = Array.from(bytes, (b) => alphabet[b % alphabet.length]).join("");
  return `SO-${orderDate.replaceAll("-", "")}-${suffix}`;
}

// Runs inside forTenant's transaction: if any step fails, the whole order is
// rolled back, so there is never an order without its lines.
export async function createOrder(db: Db, orgId: string, input: NewOrder): Promise<CreatedOrder> {
  const customers = await db.query<{ customer_id: number; name: string }>(FIND_CUSTOMER_SQL, [orgId, input.customer.trim()]);
  // The same words whether the customer doesn't exist or belongs to another
  // company: a different answer would tell the caller the other one exists.
  if (customers.rows.length === 0) throw new OrderInputError(`No customer called "${input.customer}" was found. Check the name or use their email.`);
  if (customers.rows.length > 1) throw new OrderInputError(`More than one customer is called "${input.customer}". Use the customer's email instead.`);
  const customer = customers.rows[0];

  const wanted = input.items.map((i) => i.product.trim().toLowerCase());
  const products = await db.query<{ product_id: number; name: string; list_price: number }>(FIND_PRODUCTS_SQL, [orgId, wanted]);
  const byName = new Map(products.rows.map((p) => [p.name.toLowerCase(), p]));
  const missing = input.items.filter((i) => !byName.has(i.product.trim().toLowerCase())).map((i) => `"${i.product}"`);
  if (missing.length) throw new OrderInputError(`No product called ${missing.join(", ")} was found. Use the exact product name.`);

  const orderNumber = newOrderNumber(input.orderDate);
  const order = await db.query<{ order_id: number }>(INSERT_ORDER_SQL, [orgId, orderNumber, customer.customer_id, input.orderDate]);
  const orderId = order.rows[0].order_id;

  const items: CreatedOrder["items"] = [];
  for (const item of input.items) {
    const product = byName.get(item.product.trim().toLowerCase())!;
    const inserted = await db.query<{ unit_price: number }>(INSERT_ITEM_SQL, [orgId, orderId, product.product_id, item.quantity]);
    const unitPrice = inserted.rows[0].unit_price;
    items.push({ product: product.name, quantity: item.quantity, unit_price: unitPrice, line_total: Math.round(unitPrice * item.quantity * 100) / 100 });
  }
  const total = Math.round(items.reduce((sum, i) => sum + i.line_total, 0) * 100) / 100;
  return { order_number: orderNumber, order_date: input.orderDate, customer: customer.name, items, total };
}

// ---------- open_order_form ----------

// The most a form lists. Enough for a small distributor, and small enough for
// a model's context; the form says so when a company has more.
export const FORM_LIST_MAX = 200;

export const FORM_CUSTOMERS_SQL = `
  SELECT name, city, email, count(*) OVER (PARTITION BY lower(name))::int AS same_name
  FROM customers
  WHERE org_id = $1
  ORDER BY name, city, customer_id
  LIMIT $2`;

export const FORM_PRODUCTS_SQL = `
  SELECT name, list_price::float8 AS list_price
  FROM products
  WHERE org_id = $1
  ORDER BY name
  LIMIT $2`;

export type FormOptions = {
  customers: { label: string; value: string }[];
  products: { name: string; list_price: number }[];
  moreCustomers: boolean;
  moreProducts: boolean;
};

export async function orderFormOptions(db: Db, orgId: string): Promise<FormOptions> {
  // One extra row each: if it comes back, there are more than the form lists.
  const customers = (await db.query<{ name: string; city: string; email: string; same_name: number }>(FORM_CUSTOMERS_SQL, [orgId, FORM_LIST_MAX + 1])).rows;
  const products = (await db.query<{ name: string; list_price: number }>(FORM_PRODUCTS_SQL, [orgId, FORM_LIST_MAX + 1])).rows;
  return {
    // create_order takes a name or an email. Emails are personal, so one is
    // sent only where two customers share a name and the name can't tell them apart.
    customers: customers.slice(0, FORM_LIST_MAX).map((c) => ({
      label: c.same_name > 1 ? `${c.name} (${c.city}, ${c.email})` : `${c.name} (${c.city})`,
      value: c.same_name > 1 ? c.email : c.name,
    })),
    products: products.slice(0, FORM_LIST_MAX),
    moreCustomers: customers.length > FORM_LIST_MAX,
    moreProducts: products.length > FORM_LIST_MAX,
  };
}
