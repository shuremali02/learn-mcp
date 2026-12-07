Live MCP URL: https://learn-mcp-step-01.shurem.workers.dev/mcp

## Submission checklist

- [x] Your fork is synced with the bootcamp repo
- [x] All code for this step is in `step-01-hello-world/` and pushed to your fork
- [x] No secrets are committed (`.dev.vars.example` only)
- [x] The server is deployed to your own Cloudflare account and the `/mcp` URL works
- [x] It works in claude.ai or Claude Desktop
- [x] It works in ChatGPT (custom MCP server)
- [x] Screenshots are committed in this step's folder as `claude.png` and `chatgpt.png`
- [x] NOTES.md starts with this step's live `/mcp` URL
- [x] Reflection: `NOTES.md` ends with three lines in my own words
- [ ] Tagged `step-01-done-v2` and pushed
- [ ] Submitted through the form

# Step 01 Notes: Hello World

Name: Shurem

## What this server does

A minimal remote MCP server on Cloudflare Workers, served at `/mcp` over Streamable HTTP with Cloudflare's stateless `createMcpHandler` and MCP SDK v2 (`@modelcontextprotocol/server`). It has two tools:

- `greet`: takes a required `name` and returns a friendly greeting.
- `get_time`: takes an optional IANA `timezone` (for example `Asia/Karachi`) and returns the current time. An empty or missing timezone means UTC, and an unknown one returns a clear error.

The handler is created once at module level. For every request, it calls the `createServer` factory in `src/index.ts`, which builds a fresh `McpServer`, so no request data is shared between users.

## Where I build

In WSL (Ubuntu 22.04, Node 24 via nvm), on the same folder at `/mnt/e/learn-mcp/step-01-hello-world`. `npm install` was run in WSL, so the commands below must run there too, not in Windows PowerShell.

## Run, test and deploy

```bash
cd /mnt/e/learn-mcp/step-01-hello-world
npm install          # once
npm run typecheck    # wrangler types && tsc
npm test             # Vitest in the Workers runtime: 20 concurrent greet calls, timezone cases
npm run dev          # local server at http://localhost:8787/mcp
npm run deploy       # wrangler deploy
```

To try the tools locally, run `npx @modelcontextprotocol/inspector`. Then add a server with transport **Streamable HTTP** and URL `http://localhost:8787/mcp`, and call `greet` and `get_time`.

## Problems I hit

- Windows Node was v22, which is too old, so I build in WSL, which has Node 24.
- `wrangler login` timed out in WSL. `npx wrangler login --browser=false --callback-host=0.0.0.0`, with the link opened in the Windows browser, fixed it.
- The first deploy needed a workers.dev subdomain, which I registered in the Cloudflare dashboard.
- The Inspector sends `""` for an empty timezone field, so `get_time` now treats `""` as UTC.

## Practice

Practice: 1 B, 2 D, 3 A, 4 C, 5 A, 6 C, 7 A, 8 B, 9 A, 10 C (7/10; missed 7, 8, 9: correct B, D, B)

## Reflection

- **What I learned:**

  I learned how to set up the development environment, install Wrangler and MCP Inspector, run an MCP server locally, and test its tools. I also learned how to deploy an MCP server using Cloudflare Workers, authenticate my Cloudflare account, and connect my deployed MCP server to both Claude and ChatGPT through custom connectors.

- **What was hard and how I got past it:**

I faced a timeout issue while logging in to Cloudflare through Wrangler. I resolved it by using --browser=false --callback-host=0.0.0.0 with the login command. Separately, I encountered a timezone-related issue because MCP Inspector was sending an empty value. I addressed it by removing the empty timezone parameter and testing again.

- **What I will learn next on my own:**

  I want to build an MCP server for the Sales Department product I am developing at my workplace. My goal is to expose useful product features and workflows as MCP tools so AI clients like Claude and ChatGPT can interact with the product directly. I also want to explore real-world MCP use cases and learn how to design secure, practical, and production-ready integrations.