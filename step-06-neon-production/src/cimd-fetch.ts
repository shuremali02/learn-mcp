// How the auth server fetches an AI app's Client ID Metadata Document (CIMD).
//
// With CIMD, an app such as ChatGPT identifies itself with a URL (for example
// https://chatgpt.com/oauth/client.json) and our auth server downloads that
// document to learn the app's name and redirect URIs. Fetching a URL that
// someone else chose is risky (server-side request forgery), so Better Auth's
// CIMD plugin asks every runtime to supply a careful fetcher.
//
// Better Auth ships one for Node (@better-auth/cimd/node) that resolves DNS
// once and pins the address. Workers can't do that, and don't need to in the
// same way: a Worker's fetch leaves through Cloudflare's network to the public
// internet and can't reach private (RFC 1918) addresses or our own internal
// services. So this fetcher keeps the checks a Worker can make:
//   - HTTPS only, with a real host name (no IP literals, no localhost names),
//   - never follow a redirect (301, 302, 303, 307, 308): return it unfollowed,
//     so the plugin rejects it rather than fetching a second, unchecked URL,
//   - let 304 Not Modified through, because the plugin revalidates a cached
//     document with If-None-Match,
//   - give up after a few seconds.
import type { ClientMetadataResourceFetch } from "@better-auth/oauth-provider";

const TIMEOUT_MS = 5_000;
const BLOCKED_HOST_SUFFIXES = [".localhost", ".local", ".internal", ".home.arpa"];

// True for host names we refuse outright: IP literals (v4 or v6) and names
// that only make sense inside a private network.
export function isRefusedHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  if (host === "localhost" || BLOCKED_HOST_SUFFIXES.some((suffix) => host.endsWith(suffix))) return true;
  if (host.startsWith("[") || host.includes(":")) return true; // IPv6 literal
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host)) return true; // IPv4 literal
  return !host.includes("."); // single-label names such as "intranet"
}

export const fetchClientMetadataResource: ClientMetadataResourceFetch = async (input, init) => {
  const url = new URL(input instanceof Request ? input.url : String(input));
  if (url.protocol !== "https:") throw new Error(`Refusing to fetch client metadata over ${url.protocol}`);
  if (url.username || url.password) throw new Error("Refusing a client metadata URL with credentials");
  if (isRefusedHost(url.hostname)) throw new Error(`Refusing to fetch client metadata from ${url.hostname}`);

  const signal = init?.signal ? AbortSignal.any([init.signal, AbortSignal.timeout(TIMEOUT_MS)]) : AbortSignal.timeout(TIMEOUT_MS);
  // redirect: "manual" means a 3xx comes back to us as it is, never followed.
  return fetch(url, { ...init, method: "GET", redirect: "manual", signal });
};
