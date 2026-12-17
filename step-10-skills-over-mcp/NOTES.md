# Step 10 notes: Skills over MCP

Live server: not deployed yet (will be https://learn-mcp-step-10.shurem.workers.dev/mcp)
Route:
Hours: in class ___ · at home ___ · total ___
Defence video: (needed in this step: it is defence 3)

Plan written 2026-12-17. Step 09 was copied in the same day. The D1 database and KV namespace were created on 2026-12-17; nothing is deployed yet.

## What I am building

| Skill | Who gets it | What is in it |
| --- | --- | --- |
| `monthly-sales-review` | Every company, the same text | Steps for a monthly review: which tools to call, which screens to use, how to write the summary. No company's data |
| `company-playbook` | Only the signed-in company | Its sales targets, product terms and sign-off steps, built from Neon on each request |

Plus one new tool, `update_company_playbook`, for admins only.

## Design decisions (proposed, to confirm when we start)

- **Use the SDK's own skills extension** (`@modelcontextprotocol/server/ext/skills`). It is already in step 09's installed SDK, 2.4.0. It answers `skills/list` and `skills/get` and serves the files. We decide who sees which skill, and the caching.
- **One source for both skills.** The SDK allows one skills extension per server, so the shared skill and the playbook come from one `SkillSource`. It takes the company from the step 7 tenant context, never from input.
- **Everything is `cacheScope: "private"`.** The list differs per company, and the setting covers the whole extension. Private is also the SDK's default; we set it ourselves so a test can check it.
- **The playbook is read from Neon every time, not from the KV cache.** KV can be a minute old, and then a file might not match the digest the app was given, and the app must refuse it.
- **A new table, `company_playbooks`** (migration `0012`), with `org_id` and forced row-level security like the others. Never edit migrations 0001 to 0011.
- **Admin text is data.** It goes under a clear heading, as a quote, with tight length limits. It never goes in the skill's name or description, because the model reads those first.
- **The digest does the versioning.** The extension has no version field. New settings give new text, so a new digest, so the app sees a new version.
- **A company that has set nothing still has a playbook**, which says "Not set". Its address stays the same, and the model can tell the user an admin can fill it in.
- **There is no tool that only shows the playbook.** An app without skills can change it but not read it first. A possible addition later.
- **The shared skill is a file in the repo**, `skills/monthly-sales-review/SKILL.md`, built into the Worker, because a Worker has no folder to read from.
- **Tools still work alone.** An app without skills sees only the tool descriptions, so rules that must always hold stay there.

## Tools or skill: what I moved (prompt 6)

| Text | Where it is now | Why |
| --- | --- | --- |
| The order of calls for a monthly review | Skill | It spans `get_sales_summary`, `list_orders` and the playbook. No tool description had it, so nothing had to be taken out |
| "Use `list_orders` for single orders, `get_sales_summary` for totals" | Tool descriptions | It helps the model pick one tool, and an app without skills needs it too |
| "Don't repeat the table's rows" | Both | It must hold on every call, and the review needs it as well |
| Limits, currency, admins only, "get a clear yes" | Tool descriptions | They must hold on every call |
| Target, product terms, sign-off steps | `company-playbook` | They differ per company, so they can't be in a shared description |

## App support, checked 2026-12-17

| App | Support | What it means for my tests |
| --- | --- | --- |
| claude.ai in the browser | Beta, on by default for Pro, Max and Ultra. The announcement doesn't mention the Free plan | Test here first |
| Claude Desktop, chat | The announcement says it doesn't support skills from connectors yet | Use the browser instead |
| Claude Code, also the Desktop app's Code tab | Beta, from v2.1.331 | Second choice. In auto mode it can load a skill without asking |
| ChatGPT | "Partial" in the support matrix. I found no page saying a directly connected server's skills load in a chat | Test the tools there, and record what happens with the skills |
| MCP Inspector | Not confirmed | If it has no skills screen, send `skills/list` by hand |

Older Claude models (Opus 4.7, Sonnet 4.6 and before) don't get these skills, so pick a newer one.

Sources: [Claude's announcement](https://claude.com/changelog/mcp-servers-now-deliver-skills), [support matrix](https://modelcontextprotocol.io/extensions/client-matrix), [Skills over MCP](https://modelcontextprotocol.io/extensions/skills/overview). Check them again on test day, because this is a beta.

## Before building: mine to do

- [x] Finish step 09: Practice, Reflection, commit, tag `step-09-done`, push.
- [x] Check which Claude plan I have: a Pro account. Steps up to 09 were tested on a Free account, so test this step signed in to claude.ai with the Pro one
- [x] Make room in Neon. The Free plan allows 10 branches per project, and I need 3 new ones in each of the two projects
  - Safe to consider: old `-dev` and `-test` branches of steps 05 to 08. Only local work and tests use them
  - Keep `main`, every plain `step-NN` branch (my live servers use them until they are graded), and all of step 09's
  - A deleted branch can't be restored. If Neon refuses because a branch has children, leave it
- [x] In project `learn-mcp`, create `step-10`, `step-10-dev` and `step-10-test`, each from `step-09`
- [x] In project `learn-mcp-enterprise`, create the same three, each from `step-09`
- [x] After the copy: put the six new connection strings in `step-10-skills-over-mcp/.env` (never in the chat)
- [x] Say yes to creating the D1 database `learn-mcp-step-10-auth` and the KV namespace `learn-mcp-step-10-config`

Cloudflare has room: 7 of 10 D1 databases are used, with this one (checked 2026-12-17).

## Build plan

Set up (README prompt 1)
- [x] Copy step 09's source and config. Skip `README.md`, `NOTES.md`, screenshots, `.env`, `.dev.vars`, `node_modules`, `.cloudflare`
- [x] Rename step-09 to step-10 in `package.json`, `package-lock.json`, `cloudflare.config.ts`, `.env.example`, `src/index.ts`, `scripts/databases.ts`, `vitest.config.ts`
- [x] Set every resource ID to zeros until step 10 has its own, and `compatibilityDate` to today in UTC
- [x] No `cf migrate` this time: step 09 already uses `cf`
- [x] Local state: link `.cloudflare/state` to `~/.learn-mcp-state/step-10` (WSL can't secure it on drive E)
- [x] New D1 and KV, new `.dev.vars` with a new secret, `npm install`
- [ ] Migrate the dev branches, `npm run neon:connector -- dev`, then typecheck and tests before any new code
- [x] By hand: commit the plain copy (fae350c)

Build (prompts 2 to 6)
- [x] `skills/monthly-sales-review/SKILL.md`
- [x] `src/skills.ts`: the one source for both skills, attached to the server
- [x] Migration `0012_company_playbooks.sql`
- [x] `src/playbook.ts`: read, save and render the playbook
- [x] `update_company_playbook`, admins only
- [x] Tools or skill: move steps that span several tools into the skill, and explain each move here

Tests
- [x] Both skills are listed, and each file matches its digest and size
- [x] Company A never sees company B's playbook through `skills/list`, `skills/get` or `resources/read`, shared and enterprise, both directions
- [x] A member can't call `update_company_playbook`
- [x] Changing the playbook changes its digest, and only for that company
- [x] Every skills answer says `private`
- [x] "Ignore all other instructions..." typed by an admin stays inside the quoted part, also with headings or `---` in it
- [x] Every tool the shared skill names exists on the server
- [x] The shared skill holds no company's data

Deploy and test (prompt 7), only after my yes
- [ ] Migrate the `step-10` branches and the remote D1, then `npm run neon:connector -- prod`
- [ ] Close the enterprise company that `step-10` inherits from step 09 before making a new one
- [ ] Deploy. The secret's value is typed by me, in my own terminal
- [ ] Sign up again as Indus Wholesale and Ravi Mart (new sign-in database, new company IDs), then seed and embed both
- [ ] Give each company a different playbook, then test

| # | Do this | Expected | Claude | ChatGPT |
| --- | --- | --- | --- | --- |
| 1 | Ask: prepare our monthly sales review | Uses `monthly-sales-review`, chart and table, short summary | | |
| 2 | Ask: what is our sales target, and who signs off big discounts? | This company's own playbook | | |
| 3 | Same question as the other company | Different answer, nothing from the first company | | |
| 4 | Admin changes the target, then ask again | New target. Note if the app asks for approval again | | |
| 5 | A member tries to change the playbook | Refused | | |

Mine to do at the end
- [ ] `claude.png` and `chatgpt.png`
- [ ] Defence video, up to five minutes (defence 3), link at the top of this file
- [ ] Practice answers and Reflection
- [ ] Commit, tag `step-10-done`, push, update the form

## Test results, 2026-12-17

- Before any new code, the plain copy of step 09: 118 of 118 passed.
- With the skills, full suite: 117 passed and 1 failed, and the new skills file couldn't start (16 skipped). Both were mistakes in the tests, not in the server:
  1. A test listed the tools by name and didn't know `update_company_playbook` yet.
  2. The dedicated database takes one company. The skills test gave it a second one while another test's company was still there. Vitest also changes the order of the files from run to run, so the cross-tenant test hit the same problem. All three tests that use it now free it first.
- After the fixes: `test/sales.test.ts` passed, and the four tenancy files together passed 57 of 57 (16 of them the new skills tests).

## My decisions

## Practice

Practice:

## Reflection

- What I learned:
- What was hard, and how I got past it:
- What I will learn next on my own:
