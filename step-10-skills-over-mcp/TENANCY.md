# Tenancy: how this server keeps companies apart

A **tenant** is one customer company. This server has one deployment for all of them. This file records which isolation model each kind of company gets, why, and how the separation is tested.

## Decision

- **Most companies: shared tables with row-level security** (the "shared" tier). This is the default for everyone who signs up.
- **A company with a written reason: its own Neon database** (the "enterprise" tier). Good reasons are a contract or law that requires it, a size that slows others down, or a need for its own backups and restores.
- **Not used: a schema per company.** It needs a migration run per company, like separate databases do, but the companies still share one database's compute and backups.

The choice is made per company in the `tenants` table. The tools don't know which tier they are using.

## The three models compared

| | Shared tables + row-level security | A schema per company | A database (or Neon project) per company |
| --- | --- | --- | --- |
| **Isolation** | Good, if every table has a forced policy and the app connects as a role that can't skip it. One mistake can expose many companies | Better, but still one database, and the code must pick the right schema | Strongest. A wrong query can't reach rows that aren't there |
| **Cost** | Lowest: one database for everyone | About the same compute as shared, more work | Highest in upkeep. On Neon an idle project scales to zero, so a quiet company costs little compute |
| **Migrations** | Run once | Run once per company. Thousands of schemas also strain the catalog | Run once per database, so it must be scripted |
| **Noisy neighbours** | One heavy company can slow the others | Same problem | None: each has its own compute |
| **Backups and restore** | All companies together. Restoring one means picking its rows out | Hard to restore just one | Restore one company without touching the others |
| **Compliance** | Harder: one region and one set of keys for all | Little better than shared | Easiest: own region, own retention, and deleting the project deletes everything |
| **Fits** | Hundreds of small companies | Few cases today | A few large or regulated companies |

Neon's own guide prefers a project per tenant, because projects are cheap when idle. We still start with shared tables, because hundreds of databases mean hundreds of migration runs, Hyperdrive configs and bindings for customers who don't need them.

Sources: [Neon: multitenancy](https://neon.com/docs/guides/multitenancy) and [lesson 19.7](https://agentfactory.panaversity.org/building-ai-workers/business-data-and-retrieval/three-ways-to-keep-data-apart/). The cells Neon's guide doesn't cover (noisy neighbours and backups for shared tables and schemas) are our own reasoning.

## How a request finds its data

1. `requireMcpAuth` verifies the token. The company is the token's `org_id`, chosen on the sign-in page. It never comes from a tool argument.
2. `resolveTenant` (`src/tenant.ts`) checks in D1 that the user is **still** a member and reads their **current** role. Not a member: 403.
3. `lookUpPlacement` (`src/router.ts`) reads the company's tier and database from `tenants` in the shared database. It isn't cached, because a stale answer would send rows to the wrong place.
4. Every tool gets that one context. `withTenantDb` picks the Hyperdrive binding and runs the queries in one transaction with the company set.
5. Row-level security checks every row, in the dedicated database too.

If step 2 or 3 fails because a database is down, the request gets a 503 and no tool runs. An enterprise company whose binding is missing gets an error, never the shared database.

## Every place that touches company data

| Place | How it gets the company |
| --- | --- |
| Sales, order and schema tools | `withTenantDb(tenant, ...)`, plus `org_id = $1` in each query that reads company rows |
| `who_am_i`, `list_company_members` | `tenant.orgId` and `tenant.userId` in fixed D1 queries |
| `list_my_companies` | `tenant.userId`: the caller's own memberships, names and roles only |
| `get_company_settings`, `update_company_settings` | Neon through the router, and KV under `tenantKey(tenant, "settings")` |
| `update_company_playbook` | `tenant.orgId`, after an admin check. Written through the router, never cached in KV |
| Skills (`skills/list`, `skills/get`, `resources/read`) | The playbook is built per request from `tenant`, through the router. Its address has no company ID. Every answer is `cacheScope: "private"` |
| `invite_member`, `remove_member` | `tenant.orgId`, after an admin check. People are named by email |
| `search_sales_policy`, `find_products` | `withTenantDb(tenant, ...)`, plus `org_id = $1` in each query. Passages and embeddings are rows in the company's own tables, under the same forced row-level security |
| `add_policy_document` | `tenant.orgId`, after an admin check. It replaces a document of that company only |
| Workers AI | Gets only the text to embed, with no company or user ID |
| Screens (`ui://`) and prompts | The screens are the same files for everyone and hold no data. There are no prompts |
| Logs | The router logs `org:<orgId>`, a request ID and the binding's name. No rows or parameters |
| Hyperdrive | Query caching is off, because its cache doesn't know the company |
| Later: queues, Workflows, tasks, events | `TenantEnvelope` (`orgId`, `userId`, `requestId`). No role, because it must be looked up again |
| Later: Durable Objects | `tenantObjectName(tenant)` |

## A company's life

| Event | What happens |
| --- | --- |
| **Created** | Signing up makes a company with the new user as its admin, on the shared tier |
| **Made enterprise** | `npm run tenant:enterprise -- <companyId>`, before it has data. The script refuses a company that already has rows, because it moves none. One database serves one company |
| **Invites someone** | `invite_member` returns a link (48 hours, one use). A new invitation to the same address cancels the old one |
| **Works in another company** | Connect again and choose it. No tool switches company |
| **Changes a role or removes someone** | Takes effect on their next call. Removal also deletes their refresh tokens and consents for this company |
| **Closes** | `npm run tenant:close -- <companyId>` shows what would go. With `--yes` it stops access, deletes the rows, counts again, then clears the cached settings. The dedicated Neon project is deleted by hand |

To add another enterprise company: create its database, then add a line to `scripts/databases.ts`, a Hyperdrive binding to `cloudflare.config.ts` and a line to `DEDICATED` in `src/router.ts`.

## Known limits

- **No email is sent.** An invitation works only for a signed-in user whose **verified** address matches it, but this server can't verify an address by itself. Until an email service is added, the operator checks who owns the address and runs `npm run auth:verify-email -- <email>`. Without the verified rule, anyone could sign up with another person's address and take their invitation.
- **Settings can be up to a minute old in other locations**, because KV takes that long to spread a change. A rare overlap of a read and an update can keep an old copy for up to 5 minutes. Settings therefore never decide who may see or do something.
- **`currency` is only a label.** Changing it converts nothing.
- **The shared database is needed by everyone**, because it holds the `tenants` table. If it is down, enterprise companies are refused too.
- **Two admins who remove each other at the same moment** could leave a company with no admin.
- **Backups.** Neon's restore history keeps a closed company's rows until it expires.
- **Single sign-on** (optional in this step) is not built.

## Skills, added in step 10 (2026-12-17)

`test/tenancy/skills.test.ts` has 16 tests, with two shared-tier companies, one dedicated-tier company and one that has set nothing. Each company gets only its own playbook through `skills/list`, `skills/get` and `resources/read`, and another company's digest never shows either, because it would let someone test guesses. A member is refused `update_company_playbook` (in `cross-tenant.test.ts`). Results are in NOTES.md.

## Step 08 test results (2026-12-13)

`npm test`, on Step 08's own Neon test branches (shared and enterprise): **108 of 108 passed**, in 33 minutes. After that, the vector index (0011) and one more test were added, and the migration, tool and search tests passed again (23 of 23). 13 of the 108 are the new `test/tenancy/search.test.ts`, with a shared-tier company, a dedicated-tier company and a company with no data:

- The same question gets each company its own rule, with its document and line.
- Asking for the other company's exact words finds nothing of it.
- Row-level security still guards a search whose company filter was removed, and the filter still works where row-level security is bypassed.
- A member is refused `add_policy_document` (in `cross-tenant.test.ts`).

The tests use the test embedder. The real model is measured with `npm run eval:retrieval` (see NOTES.md). Step 07's results, with its planted bugs, are in its own TENANCY.md.
