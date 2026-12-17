-- 0012: each company's playbook: its sales target, product terms and sign-off
-- steps. One row per company, in that company's own database. The server builds
-- the company-playbook skill from it (src/playbook.ts). No row: nothing is set.
CREATE TABLE company_playbooks (
  org_id               text          PRIMARY KEY CHECK (length(trim(org_id)) > 0),
  -- In the company's currency. NULL: no target.
  monthly_sales_target numeric(14,2) CHECK (monthly_sales_target > 0),
  -- One short rule per element. The tool limits each rule's length; these
  -- checks are the last line of defence against a huge skill.
  product_terms        text[]        NOT NULL DEFAULT '{}' CHECK (cardinality(product_terms) <= 10 AND array_position(product_terms, NULL) IS NULL),
  sign_off_steps       text[]        NOT NULL DEFAULT '{}' CHECK (cardinality(sign_off_steps) <= 10 AND array_position(sign_off_steps, NULL) IS NULL),
  updated_at           timestamptz   NOT NULL DEFAULT now(),
  updated_by           text          NOT NULL
);
COMMENT ON TABLE company_playbooks IS 'One playbook per company: monthly sales target, product terms and sign-off steps.';

ALTER TABLE company_playbooks ENABLE ROW LEVEL SECURITY;
ALTER TABLE company_playbooks FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON company_playbooks
  USING (org_id = current_setting('app.tenant_id', true))
  WITH CHECK (org_id = current_setting('app.tenant_id', true));

GRANT SELECT, INSERT, UPDATE ON company_playbooks TO stockroom_app;
DO $$ BEGIN EXECUTE format('REVOKE TRUNCATE ON company_playbooks FROM PUBLIC, stockroom_app, %I', current_user); END $$;
