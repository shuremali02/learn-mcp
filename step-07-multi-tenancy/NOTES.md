Live /mcp URL: https://learn-mcp-step-07.shurem.workers.dev/mcp

# Step 07 notes: multi-tenant server

The design and its limits are in [TENANCY.md](TENANCY.md).

## Commands

| Command | What it does |
| --- | --- |
| `npm run neon:migrate` | Migrates **every** tenant database (add `-- prod` for the deployed ones) |
| `npm run neon:connector -- dev` or `prod` | Gives the Worker's role a new password on each database |
| `npm run tenant:enterprise -- <companyId>` | Puts a new, empty company on its own database |
| `npm run neon:seed -- <companyId>` | Loads sample data into the company's own database |
| `npm run auth:verify-email -- <email>` | Marks an address as verified, after checking who owns it |
| `npm run tenant:close -- <companyId>` | Shows what closing would delete. `--yes` does it |

Add `prod` at the end of the last four for the deployed server.

## Tested in Claude and ChatGPT (2026-12-12)

City Distributors is on the shared database and was connected in Claude. Mega Retail is on its own enterprise database and was connected in ChatGPT.

| Test | Result |
| --- | --- |
| Each company records an order | City's orders were saved only in the shared database, and Mega's only in the enterprise one (checked in both databases) |
| City asks for Mega's order, and Mega asks for City's | Not found, in both directions (`claude.png`, `chatgpt.png`) |
| City sets a large-order threshold of PKR 10,000 | Mega still has no threshold |
| Ali, admin of Mega, accepts an invitation to City as a member | Ali belongs to both companies, and the open connection stays on Mega |
| Ali reconnects ChatGPT and chooses City | Connected to City as a member, with City's 126 orders |
| Ali, as a member, tries to change City's threshold | Refused: only admins can change settings |

## Practice

Practice: 1 D, 2 B, 3 A, 4 C, 5 B, 6 D, 7 C, 8 C, 9 B, 10 A, 11 A, 12 B, 13 A, 14 A, 15 D

## Reflection

**What I learned:** I learned how multi-tenant architecture works and how tenant isolation, company context, and user roles help keep each company's data separate. I also learned how different isolation models work and when to use them.

**What was hard and how I got past it:** I wanted to make sure the system actually handled multiple companies correctly, so I tested it myself in both Claude and ChatGPT. I created different companies, checked their data separately, and added myself as a member of an admin's company to verify which company names, roles, and permissions were displayed.

**What I will learn next:** I want to learn more about pgvector, vector databases, and semantic search, and how to use them to help AI agents retrieve relevant business information.
