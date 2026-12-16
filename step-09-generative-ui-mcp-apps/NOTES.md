Live `/mcp` URL: not deployed yet (planned: https://learn-mcp-step-09.shurem.workers.dev/mcp)

# Step 09 notes: screens in the chat

Planned 2026-12-16, updated the same day for the bootcamp's move to `cf`. Step 08 was copied in on 2026-12-16; no new code yet.

## What I am building

| Screen | Opened by | What it does |
| --- | --- | --- |
| OrdersTable | `list_orders` | Shows orders, with a "Next page" button that calls `list_orders` again through the host |
| SalesChart | `get_sales_summary` | Bar chart by month, product or customer, with the numbers readable as text too |
| OrderForm | `open_order_form` (new, read-only) | Pick a customer, products and quantities, then Save calls `create_order` through the host |

Why a new tool for the form: if the form were linked to `create_order`, the order
would already be saved before the form appeared. `open_order_form` saves nothing.

## Design decisions

- Only standard `@modelcontextprotocol/ext-apps` APIs. Nothing only for Claude or only for ChatGPT.
- React, bundled with Vite (its own build, apart from the Worker's) into one self-contained HTML file per screen. No CDN, no outside domains.
- The chart is drawn as SVG by hand, so no chart library makes the file heavy.
- The `ui://` files hold no company data. Data arrives only in tool results, so tenant isolation stays on the server.
- Every click goes through the host to a normal tool, where the server checks company and role again.
- Every tool keeps its text answer, for apps that show no screens.
- Customer and product names are shown as text, never as HTML.
- Save is disabled while an order is being sent, so a double click does not make two orders.
- Amounts need the company's currency, which the results don't carry as data yet, so it is added to them.

## To do

Set up (README prompt 1, and "Copying a step" in the bootcamp's December 2026 AGENTS.md)

The bootcamp now uses Cloudflare's `cf` tool instead of Wrangler. Steps 01 to 08 stay on
Wrangler and are graded the same; only this copy is converted.

- [x] Step 08 is final (tagged `step-08-done`), and my fork and this folder have the new bootcamp commits
- [ ] By hand in Neon: branches `step-09`, `step-09-dev`, `step-09-test` in both projects
- [x] Copy step 08 here, renamed to `learn-mcp-step-09`
- [ ] By hand: commit the plain copy (`cf migrate` refuses to run while git shows any change)
- [ ] `cf migrate --dry-run`, then `cf migrate`: `wrangler.jsonc` becomes `cloudflare.config.ts`
- [ ] Move to Cloudflare's Vite plugin (`vite.config.ts`), remove `wrangler`, scripts use `cf`
- [ ] By hand: approve the `cf auth login` sign-in in the browser (it doesn't reuse Wrangler's)
- [ ] New D1 `learn-mcp-step-09-auth` and KV `learn-mcp-step-09-config`
- [ ] By hand: the six connection strings in `.env` (never in the chat)
- [ ] By hand, in my own terminal: the two `cf hyperdrive create` commands and the deployed secret
- [ ] Typecheck and tests pass before any new code

Build (prompts 2 to 6)
- [ ] Widget build: `npm run build:widgets`, which also runs before deploy
- [ ] OrdersTable
- [ ] SalesChart
- [ ] OrderForm and `open_order_form`
- [ ] Clear descriptions, so the model picks the right screen
- [ ] Tests: each tool points to its screen, the text answer is still there, no cross-tenant data
- [ ] Each screen checked with sample data: normal, empty, error, dark mode, keyboard only

Deploy and test (prompt 7)
- [ ] Deploy (only after my yes)
- [ ] Claude: `claude.png`
- [ ] ChatGPT: `chatgpt.png`

Mine to do
- [ ] Practice answers
- [ ] Reflection
- [ ] Commit, tag `step-09-done`, push, update the form

## Practice

Practice:

## Reflection

- What I learned:
- What was hard, and how I got past it:
- What I will learn next on my own:
