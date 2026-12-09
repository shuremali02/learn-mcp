Live /mcp URL: https://learn-mcp-step-04.shurem.workers.dev/mcp

Project defence video: https://drive.google.com/file/d/1zvaiUqi69WSVsNUu8DYWxumZtRrzbaa0/view?usp=sharing

# Step 04 notes: sign-in with Better Auth and D1

## What was built

- Copied from step 03 (source and config only), renamed to `learn-mcp-step-04`, with its own KV namespace `learn-mcp-step-04-notes` and its own D1 database `learn-mcp-step-04-auth`, so step 03 keeps working while it is graded.
- **Better Auth is the OAuth server** (`src/auth.ts`), under `/api/auth`, storing users, sessions, OAuth clients, companies and members in D1:
  - `mcp()` from `@better-auth/mcp`: the OAuth 2.1 server, bound to our `/mcp` resource. It serves the discovery documents (`/.well-known/oauth-protected-resource/mcp` and `/.well-known/oauth-authorization-server/api/auth`).
  - `cimd()` from `@better-auth/cimd`: Client ID Metadata Documents, the preferred way for an AI app to identify itself. Workers can't use Better Auth's Node fetcher, so `src/cimd-fetch.ts` is our own: HTTPS only, no IP addresses or private host names, redirects never followed, 304 let through.
  - `jwt()`: signs access tokens, so `/mcp` can check them without a database call.
  - `organization()`: companies (tenants) and roles. Signing up creates a personal company with you as its `admin`.
  - Dynamic Client Registration is on, only as the fallback the 2026-07-28 spec still allows.
- **Three small pages** (`src/pages.ts`): `/sign-in` (sign in or create an account), `/select-company` (which company this connection is for) and `/consent` (allow or deny the app). One shared script, a strict Content-Security-Policy, and text written with `textContent` only.
- **`/mcp` needs a token.** `requireMcpAuth` checks the signature, issuer, expiry and audience (the token must be for this server's `/mcp`). With no token the reply is a 401 whose `WWW-Authenticate` header points to the resource metadata, which starts the sign-in in Claude and ChatGPT.
- **Who is calling** (`src/tenant.ts`): the user is the token's `sub`, the company is the `org_id` claim chosen at connect time, and the role is read from the `member` table on **every request**. No tool takes a user or company ID as input.
- **Notes are per user**: every KV key is `org:<orgId>:user:<userId>:note:<noteId>`, and listing uses that prefix.
- New tools: `who_am_i` (which user, company and role this connection is) and `list_company_members` (admins only; members get a clear "Forbidden (403)" tool error).
- Tests: 31 pass (`npm test`). They connect users through the real OAuth flow (register, authorize with PKCE, pick a company, consent, token), then check: the 401 and discovery documents, a forged token is refused, one user can't read, list, read as a resource or delete another user's note, keys use the company and user prefix, an admin can list members and a member can't, a person's notes in two companies stay apart, a promotion, demotion and removal work on the very next call, and the CIMD fetcher refuses redirects (301, 302, 303, 307, 308), lets 304 through and refuses HTTP, IP addresses and private names.

## How the sign-in flow works

1. Claude or ChatGPT calls `/mcp` with no token and gets a **401** pointing to `/.well-known/oauth-protected-resource/mcp`.
2. That document names our auth server, `/api/auth`, and its metadata lists the authorize and token endpoints and says CIMD is supported.
3. The app identifies itself (ChatGPT with its CIMD URL `https://chatgpt.com/oauth/client.json`; an app without CIMD registers with DCR) and opens `/api/auth/oauth2/authorize` in the browser with PKCE and `resource=<our /mcp>`.
4. Better Auth sends the person to **/sign-in**, then **/select-company**, then **/consent**.
5. The app gets a code, swaps it for an access token (a JWT with `sub`, `org_id`, `aud` = our `/mcp`) and a refresh token, and sends `Authorization: Bearer <token>` on every MCP call.

## Commands

```bash
npm run db:migrate:local    # Better Auth's tables in the local D1 (once)
npm run dev                 # needs .dev.vars (copy .dev.vars.example)
npm test
npx wrangler secret put BETTER_AUTH_SECRET   # once, before the first deploy
npm run db:migrate:remote   # Better Auth's tables in the real D1 (once)
npm run deploy
```

`npm run auth:generate` rewrites `migrations/0001_better_auth.sql` from the plugins in `src/auth.ts` (through `auth.config.ts`). If the plugins change later, generate into a new numbered file instead, because 0001 is already applied.

## Problems met and how they were fixed

- **`ZodLazy is not a constructor` at startup**: Better Auth imports `zod/v4` and our code imports `zod`, so the bundle had two copies. Fixed with `"alias": { "zod/v4": "zod" }` in `wrangler.jsonc` (the README's first option; it needs no new build tool).
- **"could not seed resources at startup"**: building Better Auth writes the `/mcp` resource to D1, and a Worker may not do I/O outside a request. Fixed by building it on the first request (`getAuth()` in `src/index.ts`).
- **Tests got "Missing Host header"**: the MCP handler checks the Host header on localhost; test requests now send one, as every real client does.

## Security review (prompt 8)

- **Token validation**: signature against our own JWKS (read in-process), issuer, expiry, audience bound to `/mcp` (a token for another server is refused), and the `azp` claim required. A forged payload is refused (tested).
- **Company and role**: the company comes only from the signed token; the role is re-read from D1 on each request, and a removed member gets 403 on the next call (tested).
- **Redirect URIs**: Better Auth checks the `redirect_uri` exactly against the client's registered list, PKCE (S256) is required, and plain-HTTP redirects are only allowed to loopback addresses for native apps.
- **Secrets**: `BETTER_AUTH_SECRET` is a Wrangler secret in production and in the git-ignored `.dev.vars` locally; only `.dev.vars.example` is committed. No connection strings or tokens in the code.
- **CORS**: `/mcp` uses bearer tokens, not cookies, so a cross-origin page can't act as a user without the token; the MCP handler also checks the Origin header against localhost and our workers.dev name. Better Auth's cookie endpoints only accept our own origin.
- **CIMD fetcher**: our own (Workers can't run Better Auth's Node one). It refuses redirects but lets 304 through; tests cover each redirect code and 304.
- **Known gaps, for step 16 (hardening)**: emails aren't verified (anyone can sign up with any address, though they only reach their own new company); DCR is open to anyone, as MCP clients need it, so a DCR client's name on the consent page is only what it claims (its ID is shown too); Better Auth's sign-in rate limit is kept per Worker instance, not globally.

## Which registration Claude and ChatGPT use

- **ChatGPT**: CIMD, with the client ID `https://chatgpt.com/oauth/client.json` (the step README's tip). Test it on the deployed server: from `npm run dev` that fetch can get a bot-check page.
- **Claude**: to be checked after deploy, from the `oauthClient` table (`clientDiscoveryId` is `cimd` for a CIMD client, and the client ID is a URL).

## Testing in Claude and ChatGPT

Tested on 9 December 2026 against the live server.

- **Claude** (`claude.png`): connected with automatic registration, signed up, chose the personal company and allowed access. Then asked which account and company I am using (who_am_i), saved a note ("called Ali at Karachi Foods, he wants a price list on Friday"), listed my notes and listed my company's members (I am the admin, so it worked).
- **ChatGPT** (`chatgpt.png`): connected as a second user with a different email. who_am_i showed the second user's name, email and company, and "Show my notes" found no notes, so the Claude user's note is not visible to another user.
- The first ChatGPT try skipped the sign-in form: the browser was still signed in from the Claude test, so ChatGPT connected as the same user. Fixed by testing in an incognito window, and by adding a "Sign in as someone else" button on the company page.

## Changes after the first deploy

- `who_am_i` now shows the name, email and company name, with the IDs kept only for troubleshooting, and `list_notes` tells the model not to show note IDs unless asked.
- The company page shows who is signed in, with a "Sign in as someone else" button (signs out and restarts the same sign-in).
- The sign-in page shows one form at a time: "Sign in" by default, with a "Create an account" link that switches to the sign-up form (and back).
- Sign-up has an optional "Company name" field, so the personal company can get a real name instead of "<name>'s company".

## Practice

Practice: 1 B, 2 C, 3 D, 4 A, 5 B, 6 C, 7 A, 8 A, 9 C, 10 A

## Reflection

* What I learned:
I learned how to use Cloudflare D1, which was my first time working with a SQLite database. I also learned how authentication can be added to an MCP server so multiple companies can use it while keeping their data separate. For example, an admin from one company should not be able to access another company's notes. I implemented and tested this company-level data isolation.
* Extra changes I chose to make (beyond the step README):
When I tested the server myself, a few things felt odd, so I changed them. My company was named after me automatically, so I added a field where you can type your own company name. who_am_i only showed long IDs, so now it shows my name, email and company. In Claude it signed me in as the same user again, so I added a "Sign in as someone else" button. And the Sign in and Create account forms were on one page, which was confusing, so now you see one at a time.
* What was hard, and how I got past it:
I had some difficulty understanding the advanced authentication settings, such as DRC and other configuration options. I discussed them in my Claude thread, explored what the different options meant, and then decided on the final configuration.
* What I will learn next on my own:
I want to explore authentication and access control further by applying them to the Sales CRM product I'm developing at my workplace. I plan to build an MCP server for the product where the owner and sales reps can connect through authorized accounts. Access to tools and data, such as sales reports and pipeline values, should depend on each user's role and permissions. My goal is to make sure that unauthorized users cannot access any internal product information.
