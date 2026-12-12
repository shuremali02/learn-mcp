// Better Auth: the OAuth server that signs people in for this MCP server.
//
// This file only builds the auth instance from the options it is given. It
// doesn't import the Worker's env, so Better Auth's CLI (npx auth generate,
// see auth.config.ts) can load the same config to write the D1 schema.
import { betterAuth } from "better-auth";
import { jwt, organization } from "better-auth/plugins";
import { mcp } from "@better-auth/mcp";
import { cimd } from "@better-auth/cimd";
import { fetchClientMetadataResource } from "./cimd-fetch";

// Pages this Worker serves (see pages.ts). Better Auth redirects the browser
// to them during the sign-in flow.
export const PAGES = { signIn: "/sign-in", selectCompany: "/select-company", consent: "/consent", acceptInvitation: "/accept-invitation" } as const;

export type AuthConfig = {
  // D1 in the Worker; an in-memory SQLite database when the CLI writes the schema.
  database: Parameters<typeof betterAuth>[0]["database"];
  // The Worker's public address, e.g. https://learn-mcp-step-04.<you>.workers.dev
  baseURL: string;
  // Signs sessions and the OAuth query. At least 32 random characters, kept as a secret.
  secret: string;
};

// The MCP endpoint is the "resource" the tokens are for. A token issued for
// any other resource (another server, even one of ours) is refused (lesson 18.6).
export const mcpResource = (baseURL: string) => `${baseURL.replace(/\/$/, "")}/mcp`;

export function buildAuth({ database, baseURL, secret }: AuthConfig) {
  return betterAuth({
    database,
    baseURL,
    secret,
    // Sign-in with email and password, so the step needs no other provider.
    // (A client company can later bring its own identity provider with SSO.)
    emailAndPassword: { enabled: true, minPasswordLength: 10 },
    // jwt()'s own /token endpoint hands out session JWTs; MCP clients must use
    // the OAuth token endpoint instead, so this one is switched off.
    disabledPaths: ["/token"],
    databaseHooks: {
      user: {
        create: {
          // Every user belongs to a company. A first sign-up creates a
          // personal company with the new user as its admin, written in the
          // same database as the user.
          after: async (user, ctx) => {
            if (!ctx) return;
            const adapter = ctx.context.adapter;
            const now = new Date();
            const company = await adapter.create<{ id: string }>({
              model: "organization",
              data: {
                name: `${user.name || user.email}'s company`,
                slug: `personal-${user.id.toLowerCase()}`,
                createdAt: now,
              },
            });
            await adapter.create({
              model: "member",
              data: { organizationId: company.id, userId: user.id, role: "admin", createdAt: now },
            });
          },
        },
      },
    },
    plugins: [
      // Signs access tokens as JWTs, so the MCP endpoint can check them
      // without a database call. The header option stops it adding a session
      // JWT to every response, which MCP doesn't use.
      jwt({ disableSettingJwtHeader: true }),
      // Companies (tenants), members and roles. A company's creator gets
      // "admin"; people added later get "member" unless an admin says otherwise.
      // An invitation can be accepted only by someone signed in with the invited
      // address AND with that address verified. Without the second rule, anyone
      // who signs up with another person's email could take their invitation.
      // This server sends no email; TENANCY.md says how an address is verified.
      organization({ creatorRole: "admin", requireEmailVerificationOnInvitation: true }),
      // mcp() IS the OAuth 2.1 server (it is built on oauthProvider(), so don't
      // add that as well). It serves the discovery metadata clients look for
      // after a 401, and binds every token to our /mcp resource.
      mcp({
        resource: mcpResource(baseURL),
        loginPage: PAGES.signIn,
        consentPage: PAGES.consent,
        // OpenID scopes for who the user is, plus offline_access so Claude and
        // ChatGPT get a refresh token and the user doesn't sign in every hour.
        scopes: ["openid", "profile", "email", "offline_access"],
        // After sign-in, the user picks which company this connection is for.
        // The choice becomes the consent's reference ID, and from there the
        // org_id claim in the token (below). The tools never take a company ID.
        postLogin: {
          page: PAGES.selectCompany,
          // Show the picker on every new connection; continue only once the
          // user has come back from it with a company set on the session
          // (organization/set-active checks they are a member).
          shouldRedirect: ({ session, isContinuation }) => !(isContinuation && session.activeOrganizationId),
          consentReferenceId: ({ session }) => {
            const orgId = session.activeOrganizationId;
            if (typeof orgId !== "string" || !orgId) throw new Error("Choose a company before connecting.");
            return orgId;
          },
        },
        // The company chosen at connect time travels in the token as org_id.
        // The role is NOT put in the token: it is looked up on every request,
        // so a removal or demotion takes effect on the next call.
        customAccessTokenClaims: ({ referenceId }) => (referenceId ? { org_id: referenceId } : {}),
        // Dynamic Client Registration: deprecated in the 2026-07-28 spec but
        // still allowed, kept only as a fallback for clients without CIMD.
        // MCP clients register without credentials, so it has to be open.
        allowDynamicClientRegistration: true,
        allowUnauthenticatedClientRegistration: true,
        // Workers build this instance once per isolate; remember the resource
        // seed for the isolate's life instead of reading it on every request.
        resourceSeedScope: "process",
      }),
      // Client ID Metadata Documents: the preferred way for an AI app to
      // identify itself (its client ID is a URL to its own description).
      cimd({ fetchClientMetadataResource, metadataProfile: "mcp-2026-07-28" }),
    ],
  });
}

export type Auth = ReturnType<typeof buildAuth>;
