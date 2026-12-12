// Direct database access for the tests only. The Worker never has these:
// it reaches Neon through its Hyperdrive bindings, as the connector role.
import { env } from "cloudflare:workers";
import { withClient } from "../src/db";

export const testEnv = env as unknown as Env & { TEST_DATABASE_URL: string; TEST_CONNECTOR_URL: string; ENTERPRISE_TEST_DATABASE_URL: string; ENTERPRISE_TEST_CONNECTOR_URL: string };

// As the OWNER of the test branch. On Neon the owner has BYPASSRLS, so it sees
// every company's rows: right for setting up data, and for the query check.
export const ownerSql = <T extends Record<string, unknown>>(text: string, params: unknown[] = []) =>
  withClient(testEnv.TEST_DATABASE_URL, async (db) => (await db.query<T>(text, params)).rows);

// The same, on the enterprise company's own database.
export const enterpriseSql = <T extends Record<string, unknown>>(text: string, params: unknown[] = []) =>
  withClient(testEnv.ENTERPRISE_TEST_DATABASE_URL, async (db) => (await db.query<T>(text, params)).rows);

// Puts a company on the enterprise tier, as `npm run tenant:enterprise` does.
export const makeEnterprise = (orgId: string) =>
  ownerSql("INSERT INTO tenants (org_id, tier, database) VALUES ($1, 'enterprise', 'HYPERDRIVE_ENTERPRISE')", [orgId]);
