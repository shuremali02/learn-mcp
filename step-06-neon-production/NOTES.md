Live /mcp URL: https://learn-mcp-step-06.shurem.workers.dev/mcp

# Step 06 notes: production data tools on Neon

## What was built

- **Hyperdrive.** The Worker reaches Neon only through the `HYPERDRIVE` binding (`src/db.ts`). It holds no connection string, and the old `DATABASE_URL` secret is gone. Query caching is turned off (`--caching-disabled`), because the cache keys on the query text and not on the company set in the transaction, so it could hand one company another company's result.
- **Branches.** `step-06` is production (the deployed Worker, through Hyperdrive). `step-06-dev` is for `npm run dev` and trying migrations. `step-06-test` is wiped and rebuilt by every test run.
- **Two roles.** The owner (`neondb_owner`) runs migrations and the seed script from my machine. The connector (`stockroom_app`, made in SQL by migration `0006` with `NOBYPASSRLS`) is the only role the Worker uses. It can read and write the business rows, but it can't create or alter anything, can't `TRUNCATE`, and can't run `copy_demo_data`. Its password is set per branch by `npm run neon:connector` and never written to a committed file.
- **Where the secrets live.** `.dev.vars` holds only the Worker's local secrets. `.env` holds the Neon strings for the scripts and tests, plus the local Hyperdrive string. Both files are git-ignored.
- **New tools.**
  - `list_orders`: date, customer and product filters, newest first, 20 per page (50 at most), with a keyset cursor and a "how many match" summary on every page.
  - `get_sales_summary`: totals by month, product or customer, reusing `answer_business_question`'s queries.
  - `create_order`: strict input checks. It saves the order and its lines in one transaction, at today's list price.
- **Row-level security** (migration `0007`): `ENABLE` and `FORCE` on all ten tables that hold a company's rows (five in `public`, five in `staging`), with one policy for all roles: `USING` and `WITH CHECK` on `org_id = current_setting('app.tenant_id', true)`. With no company set, a query sees nothing and can write nothing.
- **`forTenant(identity, work)`** (`src/db.ts`): `BEGIN`, `set_config('app.tenant_id', $1, true)` with the company from the verified token, the tool's queries, then `COMMIT` (or `ROLLBACK`). Every tool goes through it.

## The gaps row-level security doesn't cover (lesson 19.10), and how each is closed

| Gap | How it is closed here | Test |
| --- | --- | --- |
| A role that skips the policies | The Worker connects only as `stockroom_app` (`NOBYPASSRLS`, not a superuser) | `the guard › the connector role can't skip...` |
| "Not found" that gives away another company's row | `create_order` returns the same words for another company's customer as for one that doesn't exist | `the data matrix › says 'not found' the same way...` |
| `SECURITY DEFINER` functions, owner-rights views, materialized views | None that the connector can reach; `copy_demo_data` is revoked from PUBLIC | `the guard › the connector can reach no...` |
| `TRUNCATE` (row-level security doesn't apply to it) | Revoked from both roles on all ten tables | `the guard › neither role may TRUNCATE...` |
| A cache that doesn't know the company | Hyperdrive query caching is off | Checked by hand: `npx wrangler hyperdrive get <id>` |
| Rows in logs and errors | Only an error's message is logged, never rows, parameters or connection strings | Code review of `fromDatabase` |
| The company in every key | Every primary key, unique rule and foreign key starts with `org_id` (step 5) | `sales.test.ts › describe_schema shows...` |

**Note about Neon's owner role.** On Neon, the console's `neondb_owner` has `BYPASSRLS`, so `FORCE` doesn't stop it: the owner still sees every company's rows. That is why the Worker never connects as the owner. It also means the seed script (`copy_demo_data`, which reads the demo company and writes mine) still works as the owner. The tests use the owner on purpose for the query check below.

## Which check catches which bug

| Planted bug | Caught by | Why |
| --- | --- | --- |
| A policy whose `WITH CHECK` is `true` | The data matrix (write probe) | Copying a row to another company is no longer refused with error 42501. (A policy with no `WITH CHECK` at all wouldn't leak, because PostgreSQL then checks new rows with `USING`.) |
| A query run outside `forTenant` | The data matrix (read probe) | No company is set, so row-level security fails closed and the company sees 0 of its own rows. On a pooled connection that still had a company set, it would see another company's rows. |
| A tool query with no `org_id` in its `WHERE` | **Not** the matrix, only the query check | Row-level security still hides the other companies' rows, so every tool looks correct. The query check runs every fixed query as the owner (which bypasses row-level security) for a company with no data. Any row that comes back belongs to someone else. |

All three are planted inside the tests (`test/isolation.test.ts`, "planted bugs the matrix catches" and "the query check"), so every run proves the checks can still fail.

## Hyperdrive check

- `npm run deploy` lists the binding `env.HYPERDRIVE (a3b823bce19a4fac91ee7802c36673f2)`, and the Worker has no `DATABASE_URL` secret, so Hyperdrive is its only way to reach Neon.
- `npx wrangler hyperdrive get a3b823bce19a4fac91ee7802c36673f2` shows `"user": "stockroom_app"` on the step-06 branch's host, and `"caching": { "disabled": true }`.
- The orders I paged through and created in Claude and ChatGPT came back from that branch. The Hyperdrive config's **Metrics** tab in the Cloudflare dashboard shows those queries.

## Tested in Claude and ChatGPT (2026-12-11/12)

- Claude: paged through the orders (page 1, then page 2 with the cursor, 124 orders in total), got summaries by month and by customer (the months add up to PKR 1,665,620), and created `SO-20261211-SNPF35` (PKR 3,680).
- Claude found a bug: the order got the UTC date (Dec 11), although it was already Dec 12 in Karachi. The fix: `create_order` now defaults to today in `Asia/Karachi`.
- ChatGPT: the same account and company saw 125 orders, including Claude's new one, and created `SO-20261212-HAXUAF` (PKR 1,350), dated Dec 12 with the fix.

## Practice

Practice: 1 B, 2 C, 3 D, 4 D, 5 B, 6 A, 7 D, 8 C, 9 C, 10 B, 11 B, 12 D, 13 D, 14 B, 15 A

## Reflection

- What I learned: I learned how Hyperdrive manages database connections, how Neon branches keep development and production separate, and how transactions and Row-Level Security protect business data.
- What was hard and how I got past it: Understanding RLS, especially USING, WITH CHECK, and transaction-level company settings, was challenging. I worked through the scenarios and practice questions to understand how these security rules prevent cross-company data leaks.
- What I will learn next: I want to explore multi-tenant database security in more depth and learn how to build and test secure MCP servers for multiple companies.
