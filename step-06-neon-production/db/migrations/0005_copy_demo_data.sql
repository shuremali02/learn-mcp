-- 0005: copy the demo company's sales into a real company.
--
-- The migrations load the sample data into the demo company ('demo'). A
-- signed-in user only ever sees their OWN company's rows, so to try the tools
-- you copy the demo data into your company with:
--   npm run neon:seed -- <your companyId from the who_am_i tool>
-- which calls this function. The tests call it too.
--
-- The copy keeps the same ID numbers. That is safe because org_id is part of
-- every key: (your company, customer 3) and ('demo', customer 3) are
-- different rows.
--
-- It refuses to copy over a company that already has sales unless
-- replace_existing is true, so a second run can't silently wipe real data.

CREATE FUNCTION copy_demo_data(target_org text, replace_existing boolean DEFAULT false)
RETURNS integer  -- the number of orders copied
LANGUAGE plpgsql
AS $$
DECLARE
  copied integer;
BEGIN
  IF target_org IS NULL OR length(trim(target_org)) = 0 OR target_org = 'demo' THEN
    RAISE EXCEPTION 'copy_demo_data needs a real company ID, not %', coalesce(quote_literal(target_org), 'NULL');
  END IF;

  IF EXISTS (SELECT 1 FROM orders WHERE org_id = target_org)
     OR EXISTS (SELECT 1 FROM staging.flat_sales WHERE org_id = target_org) THEN
    IF NOT replace_existing THEN
      RAISE EXCEPTION 'Company % already has sales data. Pass replace_existing => true to replace it.', target_org;
    END IF;
    -- Children before parents, so no foreign key is ever left dangling.
    DELETE FROM order_items WHERE org_id = target_org;
    DELETE FROM orders WHERE org_id = target_org;
    DELETE FROM products WHERE org_id = target_org;
    DELETE FROM categories WHERE org_id = target_org;
    DELETE FROM customers WHERE org_id = target_org;
    DELETE FROM staging.flat_sales WHERE org_id = target_org;
  END IF;

  INSERT INTO staging.flat_sales
    (line_no, org_id, order_number, order_date, customer_name, customer_email, customer_city,
     product_name, category, category_tax_rate, unit_price, quantity)
  SELECT line_no, target_org, order_number, order_date, customer_name, customer_email, customer_city,
         product_name, category, category_tax_rate, unit_price, quantity
  FROM staging.flat_sales WHERE org_id = 'demo';

  INSERT INTO customers (org_id, customer_id, name, email, city)
  SELECT target_org, customer_id, name, email, city FROM customers WHERE org_id = 'demo';

  INSERT INTO categories (org_id, category_id, name, tax_rate)
  SELECT target_org, category_id, name, tax_rate FROM categories WHERE org_id = 'demo';

  INSERT INTO products (org_id, product_id, category_id, name, list_price)
  SELECT target_org, product_id, category_id, name, list_price FROM products WHERE org_id = 'demo';

  INSERT INTO orders (org_id, order_id, order_number, customer_id, order_date)
  SELECT target_org, order_id, order_number, customer_id, order_date FROM orders WHERE org_id = 'demo';

  INSERT INTO order_items (org_id, order_id, product_id, quantity, unit_price)
  SELECT target_org, order_id, product_id, quantity, unit_price FROM order_items WHERE org_id = 'demo';

  SELECT count(*) INTO copied FROM orders WHERE org_id = target_org;
  RETURN copied;
END;
$$;
