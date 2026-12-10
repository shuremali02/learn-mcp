Live /mcp URL: https://learn-mcp-step-05.shurem.workers.dev/mcp

# Step 05 notes: a sales database on Neon, normalized to 3NF

## What was built

- Copied from step 04 (source and config only), renamed to `learn-mcp-step-05`, with its own D1 sign-in database `learn-mcp-step-05-auth` and a fresh `BETTER_AUTH_SECRET`, so step 04 keeps working while it is graded.
- **The KV notes are gone.** The notes tools, the `note://{id}` resource, the `summarize_notes` prompt and the `NOTES` binding were removed. Business data now lives in **Neon Postgres**; D1 keeps only the sign-in data.
- **One Neon branch per step:** `step-05` (this step), with `step-05-dev` (to try things) and `step-05-test` (the tests wipe and rebuild it on every run) made from it.
- **Driver:** `pg` (node-postgres), the driver Neon recommends with Hyperdrive, which step 6 adds. `src/db.ts` is the only place that opens a connection: one per tool call, closed when done, with an `error` listener so a dropped connection is logged instead of crashing the request.
- **Secret:** the connection string is the Wrangler secret `DATABASE_URL` (and `.dev.vars` locally). It is never in `wrangler.jsonc` or git.
- **Migrations:** numbered SQL files in `db/migrations/`, applied by `npm run neon:migrate` (`scripts/migrate.ts`). Each runs once, in order, in a transaction, and is recorded with a checksum in `schema_migrations`; editing a file that already ran is refused.
- **Three read-only tools** with fixed, parameterized SQL (`src/sales.ts`), every query filtered by the caller's `org_id`:
  - `describe_schema`: tables, columns, keys and checks, read live from Postgres's catalog.
  - `answer_business_question`: one of ten named questions (`monthly_revenue`, `top_products`, `top_products_by_quantity`, `best_customers`, `revenue_by_category`, `revenue_by_city`, `average_order_value`, `repeat_customers`, `products_not_sold`, `price_history`), with an optional date range and limit.
  - `compare_designs`: runs `customer_cities`, `total_revenue` or `product_catalog` against the flat spreadsheet and the normalized tables, and names the anomaly.
- `who_am_i` and the admin-only `list_company_members` stay from step 4. `who_am_i` now shows the companyId, which you need to load the sample data.

## Tables, rows and keys, using what we created

- A **table** holds one kind of thing: `customers` holds customers, `orders` holds orders.
- A **row** is one of those things: one customer, one order.
- A **primary key** names one row and never repeats. In `customers` it is `(org_id, customer_id)`: the company and the customer's number inside it.
- A **foreign key** is a column that points to a row in another table. `orders.customer_id` points to `customers`, and because the foreign key is `(org_id, customer_id)`, an order can only point to a customer of the **same** company.
- `customers` to `orders` is **one-to-many** (one customer, many orders). `orders` and `products` are **many-to-many** (an order has many products, a product is on many orders), so `order_items` sits between them, one row per product on an order.

## The flat spreadsheet and its anomalies (migration 0001)

`staging.flat_sales` is the year of sales as it arrived: 253 spreadsheet rows, 124 orders, December 2025 to November 2026, for the demo company. Every row repeats the customer's name, email and city and the product's name, category, tax rate and price. Seven rows squeeze a whole order into one row (`'Basmati Rice 5kg, Atta Flour 10kg'`, `'1450, 1150'`).

Queries to see each anomaly (run them on the dev branch):

```sql
-- Update anomaly: Hamza General Store moved, and only the new rows say so.
SELECT customer_name, customer_city, count(*) AS rows
FROM staging.flat_sales WHERE customer_email = 'hamza.store@example.com'
GROUP BY 1, 2;

-- Insert anomaly: there is no row we could add for a new product that
-- nobody has bought yet, without inventing a fake order and customer.
-- (In the 3NF design, Pink Salt 800g is simply a row in products.)

-- Delete anomaly: Saffron 1g was sold once. Delete that order's rows and
-- the spreadsheet forgets Saffron exists, and Bilal Kiryana with it.
SELECT line_no, order_number, customer_name, product_name
FROM staging.flat_sales WHERE product_name LIKE '%Saffron%';
```

## 1NF, 2NF and 3NF, one form at a time

**First normal form (migration 0002).** *Rule:* every cell holds one value, with no repeating groups. *What breaks it:* the seven rows whose `product_name`, `category`, `category_tax_rate`, `unit_price` and `quantity` hold comma-separated lists. *Fix:* `staging.sales_1nf` splits each list into one row per product (`unnest` walks the lists side by side) and gives the columns real types with checks (`numeric`, `integer`, `quantity > 0`). Key: `(org_id, order_number, product_name)`.

**Second normal form (migration 0003).** *Rule:* with a key of several columns, every other column depends on the whole key. *What breaks it:* only `quantity` and `unit_price` need the whole key. `order_date` and the customer columns depend on the order alone; `category`, `category_tax_rate` and the price list depend on the product alone. *Fix:* `staging.orders_2nf` (key: the order), `staging.products_2nf` (key: the product) and `staging.order_lines_2nf` (key: order and product).

**Third normal form (migration 0004).** *Rule:* no column depends on another non-key column. *What breaks it:* in `orders_2nf`, the customer's name and city depend on `customer_email`, not on the order; in `products_2nf`, the tax rate depends on `category`, not on the product. *Fix:* `customers` and `categories` get their own tables, and `orders` and `products` point to them by key. The final design is `customers`, `categories`, `products`, `orders` and `order_items`.

**The copy kept on purpose.** `order_items.unit_price` looks like it belongs to the product, but it is the price **at the time of that sale**. Basmati Rice went from 1450 to 1600 in June 2026 and Sunflower Oil from 520 to 560 in April; old orders must keep the old price. Today's price lives once, in `products.list_price`.

**A decision to notice.** `customers.city` is the customer's *current* city (from their latest order). The city on an old order isn't kept; if the business needed it, it would be another copy on purpose, on `orders`.

**Constraints that enforce the rules:** `NOT NULL` on every column, `CHECK` (quantity above zero, prices not negative, tax between 0 and 100, an `@` in emails), `UNIQUE` (one email, one category name, one product name, one order number per company), and primary and foreign keys that all include `org_id`.

## ER diagram

```mermaid
erDiagram
    customers ||--o{ orders : places
    orders ||--|{ order_items : contains
    products ||--o{ order_items : "sold as"
    categories ||--o{ products : groups

    customers {
        text org_id PK
        int customer_id PK
        text name
        text email "unique per company"
        text city "current city"
    }
    categories {
        text org_id PK
        int category_id PK
        text name "unique per company"
        numeric tax_rate "percent"
    }
    products {
        text org_id PK
        int product_id PK
        int category_id FK
        text name "unique per company"
        numeric list_price "today's price"
    }
    orders {
        text org_id PK
        int order_id PK
        text order_number "unique per company"
        int customer_id FK
        date order_date
    }
    order_items {
        text org_id PK
        int order_id PK
        int product_id PK
        int quantity "above 0"
        numeric unit_price "price at sale, on purpose"
    }
```

Every foreign key includes `org_id`, so a row can only point to a row of the same company.

## How to run it

All commands run in WSL, in `step-05-relational-databases/`.

```bash
npm run neon:migrate                     # apply migrations to DATABASE_URL (the dev branch)
npm run neon:seed -- <companyId>         # copy the demo sales into your company (companyId from who_am_i)
npm test                                 # rebuilds the step-05-test branch, then runs every test
npm run dev                              # local server at http://localhost:8787/mcp
```

## Submission checklist

- [x] Fork synced with the bootcamp repo
- [ ] All code for this step is in `step-05-relational-databases/` and pushed to my fork
- [x] No secrets committed (`.dev.vars.example` only, no Neon connection string)
- [x] Deployed to my Cloudflare account and the `/mcp` URL works
- [x] Migrations run cleanly on a fresh Neon branch
- [x] NOTES.md has the 1NF, 2NF and 3NF walkthrough and the ER diagram
- [x] Works in claude.ai or Claude Desktop
- [x] Works in ChatGPT (custom MCP server)
- [x] `claude.png` and `chatgpt.png` committed, showing the schema explained and a business question answered
- [x] NOTES.md starts with the live `/mcp` URL
- [x] Reflection written (below)
- [ ] Tagged `step-05-done` and pushed
- [ ] Submitted through the form (or response updated)

## Practice

Practice: 1 C, 2 A, 3 C, 4 B, 5 A, 6 C, 7 B, 8 D, 9 A, 10 A, 11 D, 12 C, 13 B, 14 B, 15 A

## Reflection

- What I learned: In this step, I learned how to organize sales data into different tables and connect them using primary and foreign keys. I also got a better understanding of 1NF, 2NF and 3NF, and why we should not keep repeating the same information in different rows.
- What was hard and how I got past it: Understanding where each piece of data should go was a bit confusing, especially when working with composite keys and deciding when keeping a duplicate value is actually necessary. Going through examples and testing different scenarios helped me understand it better.
- What I will learn next on my own: I want to practice more SQL queries, especially joins and aggregations, and learn how to check query results properly. I also want to explore PostgreSQL performance and indexing.
