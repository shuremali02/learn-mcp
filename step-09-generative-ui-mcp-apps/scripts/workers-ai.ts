// Calls Workers AI from YOUR machine, over its REST API, for the embed and
// eval scripts. (The deployed Worker uses its AI binding and needs no token.)
//
// The token is called WORKERS_AI_API_TOKEN on purpose: Wrangler picks up a
// CLOUDFLARE_API_TOKEN by itself and would use it for deploys too.
import { REAL_MODEL, chooseEmbedder, type Embedder } from "../src/embeddings.ts";

async function callWorkersAi(texts: string[]): Promise<unknown> {
  const account = process.env.WORKERS_AI_ACCOUNT_ID;
  const token = process.env.WORKERS_AI_API_TOKEN;
  if (!account || !token) throw new Error("Set WORKERS_AI_ACCOUNT_ID and WORKERS_AI_API_TOKEN in .env (see NOTES.md), or use EMBEDDER=test.");
  const response = await fetch(`https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(account)}/ai/run/${REAL_MODEL}`, {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify({ text: texts }),
    signal: AbortSignal.timeout(60_000),
  });
  // Only the status: never print the request, which carries the token.
  if (!response.ok) throw new Error(`Workers AI answered ${response.status}. Check the account ID and that the token may use Workers AI.`);
  return ((await response.json()) as { result?: unknown }).result;
}

export function scriptEmbedder(): Embedder {
  return chooseEmbedder(process.env.EMBEDDER, callWorkersAi);
}
