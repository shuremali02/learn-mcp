-- 0007: row-level security on every table that holds a company's rows.
--
-- The tools already filter every query on org_id. This makes the database
-- enforce it too, so one query with a missing or wrong filter can't show one
-- company another's rows (book lessons 19.8 and 19.9).
--
-- For each table:
--   ENABLE  turns the policies on.
--   FORCE   applies them to the table's owner too, so no role we connect as
--           skips them by accident. (A role with BYPASSRLS still skips them:
--           on Neon the console's neondb_owner has it, which is why the
--           Worker never connects as the owner. See NOTES.md.)
--   USING       which rows a query may see, update or delete.
--   WITH CHECK  which rows a query may write: a row for another company is
--               refused, never silently written.
--
-- The company comes from app.tenant_id, which the Worker's forTenant helper
-- sets for ONE transaction with set_config('app.tenant_id', $1, true).
-- current_setting(..., true) returns NULL when nothing is set, and
-- org_id = NULL is never true, so a query with no company set sees no rows
-- and can write none: it fails closed.
--
-- The policy is for every role (no TO clause), not only the connector.
DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'public.customers', 'public.categories', 'public.products', 'public.orders', 'public.order_items',
    'staging.flat_sales', 'staging.sales_1nf', 'staging.orders_2nf', 'staging.products_2nf', 'staging.order_lines_2nf'
  ] LOOP
    EXECUTE format('ALTER TABLE %s ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %s FORCE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %s
         USING (org_id = current_setting(''app.tenant_id'', true))
         WITH CHECK (org_id = current_setting(''app.tenant_id'', true))',
      t
    );
  END LOOP;
END
$$;
