-- 0009: each company's own settings, one row per company, in that company's
-- own database. A company without a row gets the defaults in src/settings.ts.
CREATE TABLE company_settings (
  org_id                  text          PRIMARY KEY CHECK (length(trim(org_id)) > 0),
  currency                text          NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  fiscal_year_start_month smallint      NOT NULL CHECK (fiscal_year_start_month BETWEEN 1 AND 12),
  -- An order whose total reaches this is a large order. NULL: no threshold.
  sales_threshold         numeric(14,2) CHECK (sales_threshold > 0),
  updated_at              timestamptz   NOT NULL DEFAULT now(),
  updated_by              text          NOT NULL
);
COMMENT ON TABLE company_settings IS 'One row of settings per company: currency, fiscal year start and large-order threshold.';

ALTER TABLE company_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE company_settings FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON company_settings
  USING (org_id = current_setting('app.tenant_id', true))
  WITH CHECK (org_id = current_setting('app.tenant_id', true));

GRANT SELECT, INSERT, UPDATE ON company_settings TO stockroom_app;
DO $$ BEGIN EXECUTE format('REVOKE TRUNCATE ON company_settings FROM PUBLIC, stockroom_app, %I', current_user); END $$;
