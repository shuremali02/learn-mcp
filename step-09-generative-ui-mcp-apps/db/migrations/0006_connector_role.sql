-- 0006: the connector role, the least-privilege role the Worker uses.
--
-- Two roles from now on (book lessons 19.8 to 19.10):
--   - The OWNER (neondb_owner, from the Neon console) runs these migrations
--     and the seed script, from your machine. It can change the schema.
--   - The CONNECTOR (stockroom_app, made here) is the only role the Worker
--     uses, through Hyperdrive. It can read and write the business rows and
--     nothing else: it can't create, alter or drop anything, it can't
--     TRUNCATE, and it has NOBYPASSRLS, so the row-level security policies in
--     0007 always apply to it.
--
-- Why in SQL and not in the Neon console: a role made in the console or the
-- API joins neon_superuser and gets BYPASSRLS, which skips every policy.
--
-- The role is made with NOLOGIN and no password: a password never goes in a
-- committed file. `npm run neon:connector` gives it LOGIN and a password per
-- branch afterwards. Roles belong to the whole branch, not to a schema, so
-- the role may already exist (the tests rebuild their schemas on every run).
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'stockroom_app') THEN
    -- Not a superuser, can't create databases or roles: those are the defaults.
    CREATE ROLE stockroom_app NOLOGIN NOINHERIT NOBYPASSRLS;
  END IF;
END
$$;

-- Reach the two schemas, but create nothing in them.
GRANT USAGE ON SCHEMA public, staging TO stockroom_app;
REVOKE CREATE ON SCHEMA public, staging FROM stockroom_app;

-- The business tables: read and write rows. No TRUNCATE, no REFERENCES, no
-- TRIGGER. order_items has no DELETE need yet, but a later step's "cancel
-- order" will, and row-level security limits it to the company anyway.
GRANT SELECT, INSERT, UPDATE, DELETE ON customers, categories, products, orders, order_items TO stockroom_app;
-- New orders and customers get their IDs from identity sequences.
GRANT USAGE ON ALL SEQUENCES IN SCHEMA public TO stockroom_app;

-- The spreadsheet and the in-between normal forms: read only. compare_designs
-- reads flat_sales, and describe_schema can only list the columns of tables
-- the role may read.
GRANT SELECT ON ALL TABLES IN SCHEMA staging TO stockroom_app;

-- Nothing on schema_migrations: the Worker has no business with it.

-- Functions: PostgreSQL lets every role (PUBLIC) execute a new function by
-- default. copy_demo_data is for the owner's seed script only, so take that
-- away, and do the same for every function the owner creates from now on.
REVOKE EXECUTE ON FUNCTION copy_demo_data(text, boolean) FROM PUBLIC;
ALTER DEFAULT PRIVILEGES REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;

-- TRUNCATE skips row-level security, so no role may use it on a business
-- table, not even the owner (who gets every right on its own tables unless
-- one is taken away). A later migration that really needs it can grant it
-- back for that one statement.
DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'public.customers', 'public.categories', 'public.products', 'public.orders', 'public.order_items',
    'staging.flat_sales', 'staging.sales_1nf', 'staging.orders_2nf', 'staging.products_2nf', 'staging.order_lines_2nf'
  ] LOOP
    EXECUTE format('REVOKE TRUNCATE ON %s FROM PUBLIC, stockroom_app, %I', t, current_user);
  END LOOP;
END
$$;
