-- 0002: first normal form (1NF).
--
-- The rule: every cell holds ONE value, and there are no repeating groups.
--
-- What breaks it in staging.flat_sales: a few rows put a whole order in one
-- row, so product_name, category, category_tax_rate, unit_price and quantity
-- hold lists such as 'Basmati Rice 5kg, Atta Flour 10kg' and '1450, 1150'.
-- You can't add up '1450, 1150', join on it or put a constraint on it.
--
-- The fix: split every list into one row per product, and give each column a
-- real type (numeric, integer) with a check, so a bad value is refused.
--
-- The key of a 1NF row is (org_id, order_number, product_name): one order
-- never lists the same product twice.

CREATE TABLE staging.sales_1nf (
  org_id            text          NOT NULL,
  order_number      text          NOT NULL,
  order_date        date          NOT NULL,
  customer_name     text          NOT NULL,
  customer_email    text          NOT NULL,
  customer_city     text          NOT NULL,
  product_name      text          NOT NULL,
  category          text          NOT NULL,
  category_tax_rate numeric(5, 2) NOT NULL CHECK (category_tax_rate BETWEEN 0 AND 100),
  unit_price        numeric(12, 2) NOT NULL CHECK (unit_price >= 0),
  quantity          integer       NOT NULL CHECK (quantity > 0),
  PRIMARY KEY (org_id, order_number, product_name)
);

-- unnest() with several arrays walks them side by side, so the first product
-- gets the first category, price and quantity, the second the second, and so
-- on. A single-product row is just a list of one.
INSERT INTO staging.sales_1nf
  (org_id, order_number, order_date, customer_name, customer_email, customer_city,
   product_name, category, category_tax_rate, unit_price, quantity)
SELECT f.org_id, f.order_number, f.order_date, f.customer_name, f.customer_email, f.customer_city,
       trim(p.product_name), trim(p.category), trim(p.tax_rate)::numeric,
       trim(p.unit_price)::numeric, trim(p.quantity)::integer
FROM staging.flat_sales AS f
CROSS JOIN LATERAL unnest(
  string_to_array(f.product_name, ','),
  string_to_array(f.category, ','),
  string_to_array(f.category_tax_rate, ','),
  string_to_array(f.unit_price, ','),
  string_to_array(f.quantity, ',')
) AS p(product_name, category, tax_rate, unit_price, quantity);
