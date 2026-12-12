// Test helpers: sign a user up and connect them exactly as Claude or ChatGPT
// would (register a client, authorize with PKCE, pick a company, consent,
// swap the code for a token), then call /mcp with that token.
import { exports } from "cloudflare:workers";
import { expect } from "vitest";

export const BASE = "http://localhost:8787";
export const PROTOCOL_VERSION = "2026-07-28";
const REDIRECT = "http://127.0.0.1:9999/callback";

// A tiny browser: keeps cookies between calls and never follows redirects.
export class Browser {
  private cookies = new Map<string, string>();

  async fetch(path: string, init: RequestInit = {}): Promise<Response> {
    const headers = new Headers(init.headers);
    headers.set("origin", BASE);
    if (this.cookies.size) headers.set("cookie", [...this.cookies].map(([k, v]) => `${k}=${v}`).join("; "));
    const response = await exports.default.fetch(new Request(`${BASE}${path}`, { ...init, headers, redirect: "manual" }));
    for (const cookie of response.headers.getSetCookie()) {
      const [pair] = cookie.split(";");
      const at = pair.indexOf("=");
      this.cookies.set(pair.slice(0, at), pair.slice(at + 1));
    }
    return response;
  }

  async post(path: string, body: Record<string, unknown>): Promise<{ status: number; data: any }> {
    const response = await this.fetch(path, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    return { status: response.status, data: await response.json().catch(() => null) };
  }
}

const base64url = (bytes: ArrayBuffer | Uint8Array) =>
  btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

export type Connection = { token: string; userId: string; orgId: string; browser: Browser };

// Signs up (or in), then runs the OAuth flow. `pickCompany` chooses which of
// the user's companies to connect as; by default the first (their personal one).
export async function connect(
  email: string,
  options: { pickCompany?: (companies: { id: string; name: string }[]) => string; resource?: string } = {},
): Promise<Connection> {
  const browser = new Browser();
  const password = "a-long-test-password";
  const signUp = await browser.post("/api/auth/sign-up/email", { name: email.split("@")[0], email, password });
  if (signUp.status !== 200) {
    const signIn = await browser.post("/api/auth/sign-in/email", { email, password });
    expect(signIn.status, JSON.stringify(signIn.data)).toBe(200);
  }

  const client = await browser.post("/api/auth/oauth2/register", {
    client_name: "Test client",
    application_type: "native",
    redirect_uris: [REDIRECT],
    token_endpoint_auth_method: "none",
    grant_types: ["authorization_code", "refresh_token"],
    response_types: ["code"],
  });
  expect(client.status, JSON.stringify(client.data)).toBe(201);
  const clientId: string = client.data.client_id;

  const verifier = base64url(crypto.getRandomValues(new Uint8Array(32)));
  const challenge = base64url(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier)));
  const resource = options.resource ?? `${BASE}/mcp`;
  const query = new URLSearchParams({
    response_type: "code",
    client_id: clientId,
    redirect_uri: REDIRECT,
    scope: "openid profile email offline_access",
    state: "test-state",
    code_challenge: challenge,
    code_challenge_method: "S256",
    resource,
  });
  const authorize = await browser.fetch(`/api/auth/oauth2/authorize?${query}`);
  const authorizeBody = authorize.headers.get("location") ? null : await authorize.json<{ url: string }>();
  const pickerUrl = new URL(authorize.headers.get("location") ?? authorizeBody!.url, BASE);
  expect(pickerUrl.pathname).toBe("/select-company");
  const oauthQuery = pickerUrl.search.slice(1);

  const companies = (await (await browser.fetch("/api/auth/organization/list")).json()) as { id: string; name: string }[];
  const orgId = options.pickCompany ? options.pickCompany(companies) : companies[0].id;
  expect((await browser.post("/api/auth/organization/set-active", { organizationId: orgId, oauth_query: oauthQuery })).status).toBe(200);

  const next = await browser.post("/api/auth/oauth2/continue", { postLogin: true, oauth_query: oauthQuery });
  let url = new URL(next.data.url, BASE);
  if (url.pathname === "/consent") {
    const consent = await browser.post("/api/auth/oauth2/consent", { accept: true, oauth_query: url.search.slice(1) });
    url = new URL(consent.data.url, BASE);
  }
  const code = url.searchParams.get("code");
  expect(code, url.href).toBeTruthy();

  const tokenResponse = await browser.fetch("/api/auth/oauth2/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "authorization_code", code: code!, redirect_uri: REDIRECT, code_verifier: verifier, client_id: clientId, resource }),
  });
  const tokens = await tokenResponse.json<{ access_token: string }>();
  expect(tokenResponse.status, JSON.stringify(tokens)).toBe(200);
  const claims = JSON.parse(atob(tokens.access_token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/")));
  return { token: tokens.access_token, userId: claims.sub, orgId, browser };
}

// One MCP request, the way a 2026-07-28 client sends it, with a bearer token.
export async function mcp(token: string | null, id: number, method: string, params: Record<string, unknown>, name?: string) {
  const headers: Record<string, string> = {
    // A real client always sends Host; the MCP handler checks it against localhost.
    host: "localhost:8787",
    "content-type": "application/json",
    accept: "application/json, text/event-stream",
    "mcp-protocol-version": PROTOCOL_VERSION,
    "mcp-method": method,
  };
  if (name) headers["mcp-name"] = name;
  if (token) headers.authorization = `Bearer ${token}`;
  const response = await exports.default.fetch(`${BASE}/mcp`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      jsonrpc: "2.0",
      id,
      method,
      params: {
        ...params,
        _meta: {
          "io.modelcontextprotocol/protocolVersion": PROTOCOL_VERSION,
          "io.modelcontextprotocol/clientCapabilities": {},
        },
      },
    }),
  });
  const text = await response.text();
  // The server may answer with plain JSON or as a one-event SSE stream; accept both.
  const dataLine = text.split("\n").find((line) => line.startsWith("data:"));
  let body: any = null;
  try {
    body = JSON.parse(dataLine ? dataLine.slice(5) : text);
  } catch {
    body = text;
  }
  return { status: response.status, headers: response.headers, body };
}

// For tests that only care about a successful call's JSON-RPC body.
export async function rpc(token: string, id: number, method: string, params: Record<string, unknown>, name?: string) {
  const reply = await mcp(token, id, method, params, name);
  expect(reply.status, JSON.stringify(reply.body)).toBe(200);
  return reply.body;
}
