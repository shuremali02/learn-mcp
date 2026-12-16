Live `/mcp` URL: not deployed yet (planned: https://learn-mcp-step-09.shurem.workers.dev/mcp)

# Step 09 notes: screens in the chat

Planned 2026-12-16, updated the same day for the bootcamp's move to `cf`. Step 08 was copied in, moved to `cf`, and the three screens were built on 2026-12-16.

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
- The chart is a real HTML table with a bar in each row: no chart library, and a screen reader gets every number.
- If no answer comes back after Save, the form says the order may or may not be saved, so nobody saves it twice by guessing.
- The form shows a customer's email only when two customers share a name.
- The `ui://` files hold no company data. Data arrives only in tool results, so tenant isolation stays on the server.
- Every click goes through the host to a normal tool, where the server checks company and role again.
- Every tool keeps its text answer, for apps that show no screens.
- Customer and product names are shown as text, never as HTML.
- Save is disabled while an order is being sent, so a double click does not make two orders.
- Amounts need the company's currency, so `list_orders` and `get_sales_summary` now return it.

## To do

Set up (README prompt 1, and "Copying a step" in the bootcamp's December 2026 AGENTS.md)

The bootcamp now uses Cloudflare's `cf` tool instead of Wrangler. Steps 01 to 08 stay on
Wrangler and are graded the same; only this copy is converted.

- [x] Step 08 is final (tagged `step-08-done`), and my fork and this folder have the new bootcamp commits
- [x] By hand in Neon: branches `step-09`, `step-09-dev`, `step-09-test` in both projects
- [x] Copy step 08 here, renamed to `learn-mcp-step-09`
- [x] By hand: commit the plain copy (`cf migrate` refuses to run while git shows any change)
- [x] `cf migrate --dry-run`, then `cf migrate`: `wrangler.jsonc` becomes `cloudflare.config.ts`
- [x] Move to Cloudflare's Vite plugin (`vite.config.ts`), remove `wrangler`, scripts use `cf`
- [x] By hand: approve the `cf auth login` sign-in in the browser (it doesn't reuse Wrangler's)
- [x] New D1 `learn-mcp-step-09-auth` and KV `learn-mcp-step-09-config`
- [x] By hand: the six connection strings in `.env` (never in the chat)
- [ ] By hand, in my own terminal: the two `cf hyperdrive create` commands and the deployed secret
- [x] Typecheck passed before any new code (the full tests ran after it, once Neon was ready)

Build (prompts 2 to 6)
- [x] Widget build: `npm run build:widgets`, which also runs before deploy
- [x] OrdersTable
- [x] SalesChart
- [x] OrderForm and `open_order_form`
- [x] Clear descriptions, so the model picks the right screen
- [x] Tests: each tool points to its screen, the text answer is still there, no cross-tenant data
- [x] Each screen checked with sample data: normal, empty, error, dark mode, keyboard only

To see every screen with made-up data on my computer: `npm run preview:widgets`, then open http://localhost:5199/.

### Prompts that should each open a different screen (prompt 6)

| Ask this | Expected |
| --- | --- |
| Show me last month's orders | Table (`list_orders`) |
| What did Hamza General Store buy? | Table |
| How are sales going month by month? | Chart (`get_sales_summary`) |
| Who are our top 5 customers? | Chart |
| I need to enter a new order | Form (`open_order_form`), nothing saved yet |
| New order for Hamza General Store, 2 Basmati Rice 5kg | Form or a direct save: both are right, because every detail is there |

### Test results, 2026-12-16

Full suite on Neon: 117 of 118 passed. The one failure was the isolation test itself: it found the
caller's own search word, which `list_orders` now repeats in `filters`, and took it for another
company's data. The test now checks `filters` is exactly what the caller sent and searches
everything else. After that change I re-ran the isolation, screen and sign-in tests: 37 of 37.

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
