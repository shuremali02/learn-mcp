-- 0008: which database each company's data lives in.
--
-- The tenant router (src/router.ts) reads this table once per request, in the
-- SHARED database only. The same migrations run on every tenant database, so
-- a dedicated database has this table too, but there it stays empty.
--
-- A company with no row here is on the shared tier: people sign up by
-- themselves, so most companies never need one. Only the owner, from your
-- machine (npm run tenant:enterprise), can add or change a row. The Worker may
-- read its own company's row and nothing else.
CREATE TABLE tenants (
  org_id     text        PRIMARY KEY CHECK (length(trim(org_id)) > 0),
  tier       text        NOT NULL CHECK (tier IN ('shared', 'enterprise')),
  -- The NAME of the Worker's Hyperdrive binding, never a connection string.
  database   text        NOT NULL CHECK (database ~ '^HYPERDRIVE(_[A-Z0-9]+)*$'),
  created_at timestamptz NOT NULL DEFAULT now(),
  -- Shared companies use the shared binding; an enterprise company never does.
  CHECK ((tier = 'shared') = (database = 'HYPERDRIVE'))
);
COMMENT ON TABLE tenants IS 'Which tier and which database each company uses. No row means the shared tier.';

-- "Dedicated" means one company: two companies can never share that database.
CREATE UNIQUE INDEX tenants_one_company_per_dedicated_database ON tenants (database) WHERE tier = 'enterprise';

ALTER TABLE tenants ENABLE ROW LEVEL SECURITY;
ALTER TABLE tenants FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON tenants
  USING (org_id = current_setting('app.tenant_id', true))
  WITH CHECK (org_id = current_setting('app.tenant_id', true));

GRANT SELECT ON tenants TO stockroom_app;
DO $$ BEGIN EXECUTE format('REVOKE TRUNCATE ON tenants FROM PUBLIC, stockroom_app, %I', current_user); END $$;
