-- 0010: search by meaning, with pgvector (book lessons 19.13 to 19.15).
--
-- An embeddings model turns a text into 1,024 numbers, placed so that texts
-- with similar meaning get similar numbers. pgvector stores them in a column
-- and measures how far apart two of them are (<=>, cosine distance).
--
-- Three decisions to notice:
--   - The company and the embedding are on the SAME row. With embeddings in a
--     table of their own, a vector index picks the nearest rows of EVERY
--     company first and the search can come back short, with no error.
--   - Every embedding carries the name of the model that made it. Two models'
--     numbers can't be compared, so a search reads only its own model's rows.
--   - These are ordinary business tables: the company in every key, and the
--     same forced row-level security as every table in 0007.

CREATE EXTENSION IF NOT EXISTS vector;

-- 0006 stopped PUBLIC from running functions the owner creates, and pgvector's
-- <=> operator is a function underneath. Give the connector pgvector's own
-- functions where it lacks them, and nothing else (not copy_demo_data).
DO $$
DECLARE
  f regprocedure;
BEGIN
  FOR f IN
    SELECT d.objid::regprocedure
    FROM pg_depend AS d
    JOIN pg_extension AS e ON e.oid = d.refobjid AND d.refclassid = 'pg_extension'::regclass
    WHERE e.extname = 'vector' AND d.classid = 'pg_proc'::regclass AND d.deptype = 'e'
      AND NOT has_function_privilege('stockroom_app', d.objid, 'EXECUTE')
  LOOP
    -- ROUTINE, because pgvector has aggregates as well as functions.
    EXECUTE format('GRANT EXECUTE ON ROUTINE %s TO stockroom_app', f);
  END LOOP;
END
$$;

-- ---------- Policies: one document, many passages ----------

CREATE TABLE policy_documents (
  org_id      text        NOT NULL CHECK (length(trim(org_id)) > 0),
  -- A short name used in citations, such as 'discounts'. Unique in a company.
  document_id text        NOT NULL CHECK (document_id ~ '^[a-z0-9]+(-[a-z0-9]+)*$' AND length(document_id) <= 60),
  title       text        NOT NULL CHECK (length(trim(title)) > 0),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  updated_by  text        NOT NULL,  -- a user ID, or 'npm run embed'
  PRIMARY KEY (org_id, document_id)
);
COMMENT ON TABLE policy_documents IS 'Each company''s policy documents, such as its discount rules.';

CREATE TABLE policy_passages (
  org_id          text         NOT NULL,
  document_id     text         NOT NULL,
  line            integer      NOT NULL CHECK (line > 0),  -- where the rule starts in the document
  content         text         NOT NULL CHECK (length(trim(content)) > 0),
  embedding       vector(1024) NOT NULL,
  embedding_model text         NOT NULL,
  PRIMARY KEY (org_id, document_id, line),
  -- The company is part of the key, so a passage can only belong to a document
  -- of its own company. Deleting a document deletes its passages.
  FOREIGN KEY (org_id, document_id) REFERENCES policy_documents (org_id, document_id) ON DELETE CASCADE
);
COMMENT ON TABLE policy_passages IS 'One rule per row, with the document and line to cite and its embedding.';

-- No vector index yet: with a few dozen passages per company, Postgres reads
-- the company's rows by key and measures them all, which is exact. Prompt 8
-- checks that with EXPLAIN and adds the HNSW index in its own migration.

-- ---------- Products: found by what they are for ----------

-- NULL is allowed: a company's own products may have no description yet.
ALTER TABLE products
  ADD COLUMN description                 text CHECK (length(trim(description)) > 0),
  ADD COLUMN description_embedding       vector(1024),
  ADD COLUMN description_embedding_model text,
  ADD CONSTRAINT products_embedding_is_whole CHECK (
    (description_embedding IS NULL) = (description_embedding_model IS NULL)
    AND (description_embedding IS NULL OR description IS NOT NULL)
  );

-- One plain sentence per sample product, for the demo company and for every
-- company that already loaded a copy of the sample data.
UPDATE products AS p
SET description = d.description
FROM (VALUES
  ('Atta Flour 10kg',        'Whole wheat flour for making roti, chapati and paratha at home or in a small restaurant.'),
  ('Banaspati Ghee 1kg',     'Vegetable ghee for frying, for rich curries and for traditional sweets.'),
  ('Basmati Rice 5kg',       'Long grain aromatic rice for biryani, pulao and everyday meals.'),
  ('Black Tea 900g',         'Strong loose leaf tea for a morning cup of chai with milk.'),
  ('Daal Masoor 1kg',        'Red lentils that cook quickly into a cheap meal full of protein.'),
  ('Dish Soap 500ml',        'Washing liquid that cuts grease on plates, pots and pans.'),
  ('Garam Masala 100g',      'Warm ground spice blend to finish curries and meat dishes.'),
  ('Green Tea 100 bags',     'Light tea in bags, a drink without milk for people watching their weight.'),
  ('Laundry Powder 1kg',     'Detergent for washing clothes by hand or in a machine.'),
  ('Mango Juice 1L',         'Sweet fruit drink to serve cold to guests and children in summer.'),
  ('Pink Salt 800g',         'Himalayan rock salt for seasoning food at the table and in cooking.'),
  ('Red Chilli Powder 200g', 'Hot ground chilli that makes a dish spicy and red.'),
  ('Saffron 1g',             'Precious threads that give biryani, kheer and other desserts colour and aroma.'),
  ('Sunflower Oil 1L',       'Light cooking oil for frying and salads, low in saturated fat.')
) AS d (name, description)
WHERE p.name = d.name;

-- ---------- The same protection as every other business table ----------

DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['policy_documents', 'policy_passages'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I
         USING (org_id = current_setting(''app.tenant_id'', true))
         WITH CHECK (org_id = current_setting(''app.tenant_id'', true))',
      t
    );
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO stockroom_app', t);
    EXECUTE format('REVOKE TRUNCATE ON %I FROM PUBLIC, stockroom_app, %I', t, current_user);
  END LOOP;
END
$$;

-- ---------- The sample data copy carries the new columns ----------

-- The same function as in 0005, except that products bring their description
-- and embedding. (0005 already ran, so it can't be edited.) Replacing a
-- function keeps its owner and its grants, so it stays the owner's alone.
CREATE OR REPLACE FUNCTION copy_demo_data(target_org text, replace_existing boolean DEFAULT false)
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

  INSERT INTO products (org_id, product_id, category_id, name, list_price, description, description_embedding, description_embedding_model)
  SELECT target_org, product_id, category_id, name, list_price, description, description_embedding, description_embedding_model
  FROM products WHERE org_id = 'demo';

  INSERT INTO orders (org_id, order_id, order_number, customer_id, order_date)
  SELECT target_org, order_id, order_number, customer_id, order_date FROM orders WHERE org_id = 'demo';

  INSERT INTO order_items (org_id, order_id, product_id, quantity, unit_price)
  SELECT target_org, order_id, product_id, quantity, unit_price FROM order_items WHERE org_id = 'demo';

  SELECT count(*) INTO copied FROM orders WHERE org_id = target_org;
  RETURN copied;
END;
$$;
