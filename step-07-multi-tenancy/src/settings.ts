// Each company's own settings: stored in the company's database, cached in KV.
//
// Neon holds the real values. KV holds a copy under org:<orgId>:settings so
// most calls skip a query. An update deletes the copy, but KV takes up to a
// minute to show that everywhere, so settings must never decide who may see or
// do something. The copy also expires by itself.
import { env } from "cloudflare:workers";
import { z } from "zod";
import { withTenantDb } from "./router";
import { tenantKey, type TenantContext } from "./tenant";

export const SettingsSchema = z.object({
  currency: z.string().regex(/^[A-Z]{3}$/).describe("Three-letter currency code that amounts are shown in, e.g. PKR."),
  fiscalYearStartMonth: z.number().int().min(1).max(12).describe("Month the fiscal year starts, 1 (January) to 12."),
  salesThreshold: z.number().positive().nullable().describe("Orders with a total of at least this are large orders. null: no threshold."),
});
export type Settings = z.infer<typeof SettingsSchema>;
export type SettingsChange = Partial<Settings>;

// For a company that has never changed its settings.
export const DEFAULT_SETTINGS: Settings = { currency: "PKR", fiscalYearStartMonth: 7, salesThreshold: null };

const CACHE_SECONDS = 300;

const COLUMNS = 'currency, fiscal_year_start_month AS "fiscalYearStartMonth", sales_threshold::float8 AS "salesThreshold"';
export const GET_SETTINGS_SQL = `SELECT ${COLUMNS} FROM company_settings WHERE org_id = $1`;

// $5 says whether the threshold was given at all, because null is a real
// value for it ("no threshold"), not "leave it alone".
const SAVE_SETTINGS_SQL = `
  INSERT INTO company_settings AS s (org_id, currency, fiscal_year_start_month, sales_threshold, updated_by)
  VALUES ($1, coalesce($2::text, '${DEFAULT_SETTINGS.currency}'), coalesce($3::smallint, ${DEFAULT_SETTINGS.fiscalYearStartMonth}::smallint), $4::numeric, $6)
  ON CONFLICT (org_id) DO UPDATE SET
    currency = coalesce($2::text, s.currency),
    fiscal_year_start_month = coalesce($3::smallint, s.fiscal_year_start_month),
    sales_threshold = CASE WHEN $5::boolean THEN $4::numeric ELSE s.sales_threshold END,
    updated_at = now(),
    updated_by = $6
  RETURNING ${COLUMNS}`;

export async function getSettings(tenant: TenantContext): Promise<Settings> {
  const key = tenantKey(tenant, "settings");
  // A cache problem is never a reason to fail the call: fall back to Neon.
  const cached = SettingsSchema.safeParse(await env.CONFIG.get(key, "json").catch(() => null));
  if (cached.success) return cached.data;
  const row = await withTenantDb(tenant, async (db) => (await db.query<Settings>(GET_SETTINGS_SQL, [tenant.orgId])).rows[0]);
  const settings = row ?? DEFAULT_SETTINGS;
  await env.CONFIG.put(key, JSON.stringify(settings), { expirationTtl: CACHE_SECONDS }).catch(() => {});
  return settings;
}

export async function updateSettings(tenant: TenantContext, change: SettingsChange): Promise<Settings> {
  const saved = await withTenantDb(tenant, async (db) => {
    const { rows } = await db.query<Settings>(SAVE_SETTINGS_SQL, [
      tenant.orgId,
      change.currency ?? null,
      change.fiscalYearStartMonth ?? null,
      change.salesThreshold ?? null,
      change.salesThreshold !== undefined,
      tenant.userId,
    ]);
    return rows[0];
  });
  // Saved already, so a cache that can't be cleared is logged, not reported
  // as a failed update: the old copy expires within CACHE_SECONDS.
  await env.CONFIG.delete(tenantKey(tenant, "settings")).catch((error: Error) => console.error("Settings cache not cleared:", error.message));
  return saved;
}
