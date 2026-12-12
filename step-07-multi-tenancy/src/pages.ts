// The small web pages a person sees: three while connecting the server from
// Claude or ChatGPT, and one for joining a company by invitation. Better Auth runs the OAuth flow; these pages only collect
// the person's answers and hand them to Better Auth's endpoints:
//
//   1. /sign-in         sign in, or create an account (which also creates a
//                       personal company with you as its admin)
//   2. /select-company  choose which company this connection is for
//   3. /consent         allow or deny the AI app's access
//
// Each step carries Better Auth's signed `oauth_query` (the original sign-in
// request, signed so it can't be changed) back to it, and Better Auth replies
// with the URL of the next step. The pages share one script, served from
// /auth-pages.js, so the Content-Security-Policy can forbid inline scripts.

const STYLE = `
  body { font-family: system-ui, sans-serif; max-width: 26rem; margin: 3rem auto; padding: 0 1rem; color: #1f2328; }
  h1 { font-size: 1.4rem; } h2 { font-size: 1.05rem; margin-top: 1.6rem; }
  label { display: block; margin: .6rem 0 .2rem; font-size: .9rem; }
  input { width: 100%; padding: .5rem; box-sizing: border-box; font-size: 1rem; }
  button { margin-top: .9rem; padding: .55rem 1rem; font-size: 1rem; cursor: pointer; }
  .company { display: block; width: 100%; text-align: left; }
  .muted { color: #59636e; font-size: .9rem; } .error { color: #b42318; }
  code { word-break: break-all; }
`;

function page(title: string, pageName: string, body: string): Response {
  const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title} · Stockroom sales</title>
<style>${STYLE}</style>
</head>
<body data-page="${pageName}">
${body}
<p id="error" class="error" role="alert"></p>
<script src="/auth-pages.js"></script>
</body>
</html>`;
  return new Response(html, {
    headers: {
      "content-type": "text/html; charset=utf-8",
      // Only our own script, no inline script, and no framing (clickjacking).
      "content-security-policy": "default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; connect-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
      "cache-control": "no-store",
      "referrer-policy": "no-referrer",
    },
  });
}

const SIGN_IN = () => page(
  "Sign in",
  "sign-in",
  `<section id="sign-in-section">
<h1>Sign in to Stockroom sales</h1>
<p class="muted">An AI app (such as Claude or ChatGPT) wants to use your company's sales data. Sign in to continue.</p>
<form id="sign-in-form">
  <label for="si-email">Email</label><input id="si-email" name="email" type="email" autocomplete="email" required>
  <label for="si-password">Password</label><input id="si-password" name="password" type="password" autocomplete="current-password" required>
  <button type="submit">Sign in</button>
</form>
<p>New here? <a href="#create-account" id="show-sign-up">Create an account</a></p>
</section>
<section id="sign-up-section" hidden>
<h1>Create your Stockroom account</h1>
<p class="muted">Your account comes with a personal company, and you are its admin.</p>
<form id="sign-up-form">
  <label for="su-name">Your name</label><input id="su-name" name="name" autocomplete="name" required maxlength="100">
  <label for="su-email">Email</label><input id="su-email" name="email" type="email" autocomplete="email" required>
  <label for="su-company">Company name (optional)</label><input id="su-company" name="company" autocomplete="organization" maxlength="100" placeholder="Leave empty for “Your name's company”">
  <label for="su-password">Password (10 characters or more)</label><input id="su-password" name="password" type="password" autocomplete="new-password" minlength="10" required>
  <button type="submit">Create account</button>
</form>
<p>Already have an account? <a href="#sign-in" id="show-sign-in">Sign in</a></p>
</section>`,
);

const SELECT_COMPANY = () => page(
  "Choose a company",
  "select-company",
  `<h1>Which company is this connection for?</h1>
<p class="muted">The AI app will only see this company's data. To use another company, connect again and choose it.</p>
<div id="companies"><p class="muted">Loading your companies…</p></div>
<p class="muted">Signed in as <strong id="signed-in-as"></strong>. Not you?</p>
<button id="switch-user" type="button">Sign in as someone else</button>`,
);

const CONSENT = () => page(
  "Allow access",
  "consent",
  `<h1>Allow access?</h1>
<p><strong id="client-name">An AI app</strong> wants to use Stockroom sales as you<span id="company-line"></span>.</p>
<p class="muted">App ID: <code id="client-id"></code></p>
<p>It asks for: <span id="scopes"></span></p>
<p class="muted">It will be able to read this company's sales data and record orders. If you are an admin, it can also change the company's settings and invite or remove members. You can disconnect it at any time from the app.</p>
<button id="allow">Allow</button> <button id="deny">Deny</button>`,
);

const ACCEPT_INVITATION = () => page(
  "Join a company",
  "accept-invitation",
  `<h1>Join a company</h1>
<p id="invitation" class="muted">Loading your invitation…</p>
<div id="answer" hidden><button id="accept" type="button">Join</button> <button id="decline" type="button">Decline</button></div>
<p class="muted" id="who" hidden>Signed in as <strong id="signed-in-as"></strong>. Not you?</p>
<button id="switch-user" type="button" hidden>Sign in as someone else</button>`,
);

// The browser side of the pages. Kept as plain JavaScript (no build step), and
// it only ever writes text with textContent, never innerHTML, so names chosen
// by users or by AI apps can't inject markup.
const SCRIPT = `"use strict";
// An invitation link isn't part of an AI app's sign-in, so it has no signed
// OAuth request to carry along.
const invitationId = new URLSearchParams(location.search).get("invitation");
const invitationQuery = "?invitation=" + encodeURIComponent(invitationId || "");
const oauthQuery = invitationId ? "" : location.search.slice(1);
const showError = (message) => { document.getElementById("error").textContent = message; };

async function call(path, options) {
  const init = { credentials: "same-origin", headers: {} };
  if (options && options.body) {
    init.method = "POST";
    init.headers["content-type"] = "application/json";
    init.body = JSON.stringify(Object.assign({}, options.body, oauthQuery ? { oauth_query: oauthQuery } : {}));
  }
  const response = await fetch("/api/auth" + path, init);
  const data = await response.json().catch(() => null);
  if (!response.ok) throw new Error((data && (data.message || data.error_description || data.error)) || "Request failed (" + response.status + ")");
  return data;
}

// Better Auth answers a step of the flow with the URL of the next one.
function follow(data) {
  if (invitationId) { location.href = "/accept-invitation" + invitationQuery; return; }
  const url = data && (data.url || data.redirect_uri);
  if (url) { location.href = url; return; }
  showError("Signed in. You can close this tab and go back to the app you were connecting.");
}

function onSubmit(id, handler) {
  document.getElementById(id).addEventListener("submit", async (event) => {
    event.preventDefault();
    showError("");
    const form = new FormData(event.target);
    try { follow(await handler(form)); } catch (error) { showError(error.message); }
  });
}

async function signInPage() {
  // One page, two views: sign in (the default) or create an account. Only one
  // form shows at a time; the links switch between them without losing the
  // signed sign-in request in the address bar.
  const show = (signUp) => {
    document.getElementById("sign-in-section").hidden = signUp;
    document.getElementById("sign-up-section").hidden = !signUp;
    showError("");
  };
  document.getElementById("show-sign-up").addEventListener("click", (e) => { e.preventDefault(); show(true); });
  document.getElementById("show-sign-in").addEventListener("click", (e) => { e.preventDefault(); show(false); });
  onSubmit("sign-in-form", (f) => call("/sign-in/email", { body: { email: f.get("email"), password: f.get("password") } }));
  onSubmit("sign-up-form", async (f) => {
    const result = await call("/sign-up/email", { body: { name: f.get("name"), email: f.get("email"), password: f.get("password") } });
    // Signing up makes a personal company named after you, with you as its
    // admin. If a company name was typed, rename it before moving on.
    const companyName = String(f.get("company") || "").trim();
    if (companyName) {
      const [company] = await call("/organization/list");
      if (company) await call("/organization/update", { body: { organizationId: company.id, data: { name: companyName } } });
    }
    return result;
  });
}

async function selectCompanyPage() {
  // A browser that already signed in (say, for Claude) skips the sign-in
  // page. This button signs that person out and restarts at /sign-in with the
  // same signed request, so a second user can connect from the same browser.
  document.getElementById("switch-user").addEventListener("click", async () => {
    await fetch("/api/auth/sign-out", { method: "POST", credentials: "same-origin", headers: { "content-type": "application/json" }, body: "{}" });
    location.href = "/sign-in?" + oauthQuery;
  });
  const session = await call("/get-session");
  if (session && session.user) document.getElementById("signed-in-as").textContent = session.user.email;
  const box = document.getElementById("companies");
  const companies = await call("/organization/list");
  box.textContent = "";
  if (!companies.length) { showError("You don't belong to any company yet."); return; }
  for (const company of companies) {
    const button = document.createElement("button");
    button.className = "company";
    button.textContent = company.name;
    button.addEventListener("click", async () => {
      try {
        await call("/organization/set-active", { body: { organizationId: company.id } });
        follow(await call("/oauth2/continue", { body: { postLogin: true } }));
      } catch (error) { showError(error.message); }
    });
    box.appendChild(button);
  }
}

async function consentPage() {
  const params = new URLSearchParams(location.search);
  const clientId = params.get("client_id") || "";
  document.getElementById("client-id").textContent = clientId;
  document.getElementById("scopes").textContent = (params.get("scope") || "").split(" ").join(", ");
  try {
    const client = await call("/oauth2/public-client?client_id=" + encodeURIComponent(clientId));
    if (client && client.client_name) document.getElementById("client-name").textContent = client.client_name;
    const session = await call("/get-session");
    const companies = await call("/organization/list");
    const active = companies.find((c) => session && session.session && c.id === session.session.activeOrganizationId);
    if (active) document.getElementById("company-line").textContent = ", for the company " + active.name;
  } catch (error) { /* the names are only for display */ }
  const answer = (accept) => async () => {
    try { follow(await call("/oauth2/consent", { body: { accept } })); } catch (error) { showError(error.message); }
  };
  document.getElementById("allow").addEventListener("click", answer(true));
  document.getElementById("deny").addEventListener("click", answer(false));
}

async function acceptInvitationPage() {
  const text = document.getElementById("invitation");
  if (!invitationId) { text.textContent = "This link has no invitation in it. Ask for a new one."; return; }
  const session = await call("/get-session");
  if (!session || !session.user) { location.href = "/sign-in" + invitationQuery; return; }
  document.getElementById("signed-in-as").textContent = session.user.email;
  document.getElementById("who").hidden = false;
  const switchUser = document.getElementById("switch-user");
  switchUser.hidden = false;
  switchUser.addEventListener("click", async () => {
    await call("/sign-out", { body: {} });
    location.href = "/sign-in" + invitationQuery;
  });
  text.textContent = "";
  // Better Auth shows the invitation only to its verified recipient.
  const invitation = await call("/organization/get-invitation?id=" + encodeURIComponent(invitationId));
  text.textContent = "You are invited to join " + invitation.organizationName + " as " + invitation.role + ", by " + invitation.inviterEmail + ".";
  const answer = document.getElementById("answer");
  answer.hidden = false;
  const respond = (path, done) => async () => {
    try {
      await call(path, { body: { invitationId } });
      answer.hidden = true;
      text.textContent = done;
    } catch (error) { showError(error.message); }
  };
  document.getElementById("accept").addEventListener("click", respond("/organization/accept-invitation", "You have joined " + invitation.organizationName + ". To use it, connect Stockroom in your AI app again and choose this company."));
  document.getElementById("decline").addEventListener("click", respond("/organization/reject-invitation", "You declined the invitation."));
}

const pages = { "accept-invitation": acceptInvitationPage, "sign-in": signInPage, "select-company": selectCompanyPage, "consent": consentPage };
pages[document.body.dataset.page]().catch((error) => showError(error.message));
`;

// Returns the page for this path, or null if the path isn't one of ours.
export function authPage(pathname: string): Response | null {
  switch (pathname) {
    case "/sign-in":
      return SIGN_IN();
    case "/select-company":
      return SELECT_COMPANY();
    case "/consent":
      return CONSENT();
    case "/accept-invitation":
      return ACCEPT_INVITATION();
    case "/auth-pages.js":
      return new Response(SCRIPT, {
        headers: { "content-type": "text/javascript; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff" },
      });
    default:
      return null;
  }
}
