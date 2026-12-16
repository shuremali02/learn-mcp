-- 0003: second normal form (2NF).
--
-- The rule: in a table whose key has several columns, every other column
-- depends on the WHOLE key, not on part of it.
--
-- The key of staging.sales_1nf is (org_id, order_number, product_name). Only
-- quantity and unit_price need the whole key (this product, on this order).
-- The rest depend on part of it:
--   - order_date, customer_name, customer_email, customer_city depend on the
--     order alone (org_id, order_number), so they repeat on every line.
--   - category and category_tax_rate depend on the product alone
--     (org_id, product_name), so they repeat on every sale of the product.
--
-- The fix: one table per part of the key, and the order lines keep only what
-- needs the whole key.
--
-- unit_price stays on the order line ON PURPOSE. It looks like a fact about
-- the product, but it is the price at the time of THIS sale: Basmati Rice
-- went from 1450 to 1600 in June 2026, and old orders must keep 1450. The
-- product's current price is a separate fact, list_price.

CREATE TABLE staging.orders_2nf (
  org_id         text NOT NULL,
  order_number   text NOT NULL,
  order_date     date NOT NULL,
  customer_name  text NOT NULL,
  customer_email text NOT NULL,
  customer_city  text NOT NULL,  -- where the customer was when they ordered
  PRIMARY KEY (org_id, order_number)
);

CREATE TABLE staging.products_2nf (
  org_id            text           NOT NULL,
  product_name      text           NOT NULL,
  category          text           NOT NULL,
  category_tax_rate numeric(5, 2)  NOT NULL,
  list_price        numeric(12, 2) NOT NULL CHECK (list_price > 0),  -- today's price
  PRIMARY KEY (org_id, product_name)
);

CREATE TABLE staging.order_lines_2nf (
  org_id       text           NOT NULL,
  order_number text           NOT NULL,
  product_name text           NOT NULL,
  quantity     integer        NOT NULL CHECK (quantity > 0),
  unit_price   numeric(12, 2) NOT NULL CHECK (unit_price >= 0),  -- the copy kept on purpose
  PRIMARY KEY (org_id, order_number, product_name),
  FOREIGN KEY (org_id, order_number) REFERENCES staging.orders_2nf (org_id, order_number),
  FOREIGN KEY (org_id, product_name) REFERENCES staging.products_2nf (org_id, product_name)
);

-- Every line of an order has the same date and customer, so any one line
-- gives the order's details. DISTINCT ON keeps the first row per order.
INSERT INTO staging.orders_2nf (org_id, order_number, order_date, customer_name, customer_email, customer_city)
SELECT DISTINCT ON (org_id, order_number)
       org_id, order_number, order_date, customer_name, customer_email, customer_city
FROM staging.sales_1nf
ORDER BY org_id, order_number;

-- The list price is the price of the product's most recent sale.
INSERT INTO staging.products_2nf (org_id, product_name, category, category_tax_rate, list_price)
SELECT DISTINCT ON (org_id, product_name)
       org_id, product_name, category, category_tax_rate, unit_price
FROM staging.sales_1nf
ORDER BY org_id, product_name, order_date DESC;

INSERT INTO staging.order_lines_2nf (org_id, order_number, product_name, quantity, unit_price)
SELECT org_id, order_number, product_name, quantity, unit_price
FROM staging.sales_1nf;
