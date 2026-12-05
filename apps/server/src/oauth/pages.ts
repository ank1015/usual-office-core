// The pages an agent's sign-in shows a person (src/oauth/authorize.ts): signing in with an
// emailed code, as the app's Sign in dialog does, then allowing the agent or not. Excel's
// dialog, as in apps/web/src/account/account.css: a white card, its title in green, Excel's
// fields and buttons. Server-made HTML with no framework: the app (and its service worker) is
// not involved.
//
// Every string that came from the client (its name, its redirect's host) is escaped: a client
// chooses them.

import type { ConsentDescription } from '@cloudflare/workers-oauth-provider';

export function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);
}

const STYLE = `
:root {
  --green: #0f7c41; --green-hover: #0c6a37; --green-pressed: #0a5a2f;
  --text: #242424; --text-3: #616161; --stroke: #d1d1d1; --hover: #f5f5f5; --red: #c50f1f;
  color-scheme: light;
}
* { box-sizing: border-box; }
html, body { margin: 0; min-height: 100%; }
body {
  display: grid; place-items: center; min-height: 100vh; padding: 16px;
  background: #f0f0f0; color: var(--text); font-size: 14px; line-height: 20px;
  font-family: 'Segoe UI', 'Segoe UI Web (West European)', -apple-system, BlinkMacSystemFont,
    Roboto, 'Helvetica Neue', sans-serif;
}
main {
  width: min(440px, 100%); padding: 20px 24px 24px; border-radius: 8px; background: #fff;
  box-shadow: 0 0 8px rgb(0 0 0 / 12%), 0 32px 64px rgb(0 0 0 / 14%);
}
.brand { margin: 0 0 12px; color: var(--text-3); font-size: 12px; font-weight: 600; }
h1 { margin: 0 0 16px; color: var(--green); font-size: 20px; font-weight: 600; line-height: 28px; }
p { margin: 0 0 12px; }
.field { display: grid; gap: 6px; }
.field input {
  min-height: 32px; padding: 0 8px; border: 1px solid var(--stroke);
  border-bottom-color: var(--text-3); border-radius: 4px; background: #fff; color: var(--text);
  font: inherit; outline: none;
}
.field input:focus { border-bottom: 2px solid var(--green); }
.field input[aria-invalid='true'] { border-bottom: 2px solid var(--red); }
.field .code { font-size: 16px; font-variant-numeric: tabular-nums; letter-spacing: 0.3em; }
.error { margin: 6px 0 0; color: var(--red); font-size: 12px; line-height: 16px; }
.error:empty { display: none; }
.warning { padding: 8px 12px; border-radius: 4px; background: #fdf3f4; }
.link {
  margin: 12px 0 0; padding: 0; border: 0; background: none; color: #0f6cbd; font: inherit;
  cursor: pointer;
}
.link:hover:not(:disabled) { text-decoration: underline; }
p .link { margin: 0; }
.buttons { display: flex; justify-content: flex-end; gap: 8px; margin-top: 24px; }
.buttons button {
  min-width: 80px; height: 32px; padding: 0 16px; border: 1px solid var(--stroke);
  border-radius: 4px; background: #fff; color: var(--text); font: inherit; font-weight: 600;
}
.buttons button:hover:not(:disabled) { border-color: #c7c7c7; background: var(--hover); }
.buttons .primary { border-color: transparent; background: var(--green); color: #fff; }
.buttons .primary:hover:not(:disabled) { border-color: transparent; background: var(--green-hover); }
.buttons .primary:active:not(:disabled) { background: var(--green-pressed); }
.buttons .primary:disabled { background: #f0f0f0; color: #bdbdbd; }
[hidden] { display: none !important; }
`;

/** A nonce for the page's own style and script, which its policy allows and nothing else. */
function nonce(): string {
  return btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(16))));
}

function page(
  title: string,
  body: string,
  script = '',
  formTargets: string[] = [],
): { html: string; policy: string } {
  const n = nonce();
  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="referrer" content="same-origin">
<title>${escapeHtml(title)} - Usual Office</title>
<style nonce="${n}">${STYLE}</style>
</head>
<body>
<main>
<p class="brand">Usual Office</p>
${body}
</main>
${script === '' ? '' : `<script nonce="${n}">${script}</script>`}
</body>
</html>`;
  const policy = [
    "default-src 'none'",
    `style-src 'nonce-${n}'`,
    `script-src 'nonce-${n}'`,
    "connect-src 'self'",
    // A form may post here, and be sent on to the client (its redirect, after Allow or Deny).
    ["form-action 'self'", ...formTargets].join(' '),
    "frame-ancestors 'none'",
    "base-uri 'none'",
  ].join('; ');
  return { html, policy };
}

/** The page as a response, with its policy, never framed, never kept. */
export function htmlResponse(
  { html, policy }: { html: string; policy: string },
  status = 200,
  headers: Headers = new Headers(),
): Response {
  headers.set('Content-Type', 'text/html; charset=utf-8');
  headers.set('Cache-Control', 'no-store');
  headers.set('Content-Security-Policy', policy);
  headers.set('X-Frame-Options', 'DENY');
  // Not `no-referrer`: a form posted under it says `Origin: null`, and the consent form's must be
  // this site's.
  headers.set('Referrer-Policy', 'same-origin');
  return new Response(html, { status, headers });
}

// The sign-in page's script: the app's own sign-in API (/api/auth/start and verify), which sets
// the session cookie; signed in, the page is loaded again and shows the consent. Its messages are
// the app's (apps/web/src/account/account.ts).
const SIGN_IN_SCRIPT = `
const messages = {
  offline: "You're offline. Connect to the internet to sign in.",
  invalid_email: 'Enter a valid email address.',
  invalid_code: 'Enter the 6-digit code.',
  wrong_code: "That code didn't work. Check the code and try again.",
  expired_code: 'That code has expired. Send a new code.',
  too_many_attempts: "That code didn't work too many times. Send a new code.",
  unavailable: "Signing in isn't available right now. Try again later.",
};
function tooMany(seconds) {
  const minutes = Math.max(1, Math.ceil((seconds ?? 60) / 60));
  return 'Too many tries. Try again in ' + minutes + (minutes === 1 ? ' minute.' : ' minutes.');
}
const $ = (id) => document.getElementById(id);
const emailForm = $('email-step'), codeForm = $('code-step');
const email = $('email'), code = $('code'), title = $('title');
function show(form, field, message) {
  const error = form.querySelector('.error');
  error.textContent = message ?? '';
  if (message) { field.setAttribute('aria-invalid', 'true'); field.focus(); }
  else field.removeAttribute('aria-invalid');
}
async function call(path, body) {
  try {
    const response = await fetch(path, {
      method: 'POST', credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
    const answer = await response.json().catch(() => ({}));
    if (response.ok) return { ok: true, answer };
    const problem = answer.error === 'too_many_requests' ? tooMany(answer.retryAfter)
      : messages[answer.error] ?? messages.unavailable;
    return { ok: false, problem };
  } catch {
    return { ok: false, problem: messages.offline };
  }
}
async function sendCode(form, field) {
  const buttons = document.querySelectorAll('button');
  buttons.forEach((b) => (b.disabled = true));
  const result = await call('/api/auth/start', { email: email.value });
  buttons.forEach((b) => (b.disabled = false));
  if (!result.ok) return show(form, field, result.problem);
  show(form, field);
  emailForm.hidden = true; codeForm.hidden = false; title.textContent = 'Enter code';
  $('code-label').textContent = 'Code sent to ' + email.value.trim();
  code.value = ''; show(codeForm, code); code.focus();
}
emailForm.addEventListener('submit', (event) => {
  event.preventDefault();
  if (email.value.trim() === '') return show(emailForm, email, messages.invalid_email);
  void sendCode(emailForm, email);
});
code.addEventListener('input', () => { code.value = code.value.replace(/\\D/g, '').slice(0, 6); });
codeForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (code.value.length !== 6) return show(codeForm, code, messages.invalid_code);
  const submit = codeForm.querySelector('.primary');
  submit.disabled = true;
  const result = await call('/api/auth/verify', { email: email.value, code: code.value });
  if (!result.ok) { submit.disabled = false; return show(codeForm, code, result.problem); }
  location.reload();
});
$('resend').addEventListener('click', () => void sendCode(codeForm, code));
$('back').addEventListener('click', () => {
  codeForm.hidden = true; emailForm.hidden = false; title.textContent = 'Sign in';
  show(emailForm, email); email.focus();
});
email.focus();
`;

/** Signing in, before an agent can be allowed: the email, then the code sent to it. */
export function signInPage(client: string) {
  return page(
    'Sign in',
    `<h1 id="title">Sign in</h1>
<p>Sign in to let ${escapeHtml(client)} work on your workbooks.</p>
<form id="email-step" novalidate>
  <label class="field"><span>Email</span>
    <input id="email" type="email" autocomplete="email" spellcheck="false" aria-describedby="email-error"></label>
  <p id="email-error" class="error" role="alert"></p>
  <div class="buttons"><button type="submit" class="primary">Next</button></div>
</form>
<form id="code-step" novalidate hidden>
  <label class="field"><span id="code-label">Code</span>
    <input id="code" class="code" inputmode="numeric" autocomplete="one-time-code" spellcheck="false" aria-describedby="code-error"></label>
  <p id="code-error" class="error" role="alert"></p>
  <button type="button" id="resend" class="link">Send a new code</button>
  <div class="buttons"><button type="button" id="back">Back</button><button type="submit" class="primary">Sign in</button></div>
</form>`,
    SIGN_IN_SCRIPT,
  );
}

// Signing out from the consent page, to sign in as someone else: the app's own route, then the
// page again.
const SIGN_OUT_SCRIPT = `
document.getElementById('switch').addEventListener('click', async () => {
  await fetch('/api/auth/sign-out', {
    method: 'POST', credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' }, body: '{}',
  }).catch(() => undefined);
  location.reload();
});
`;

/**
 * Whether to let the client act for the person. What MCP's authorization asks a consent page to
 * show: who the client says it is (and whether that is verified), where its access is sent, and a
 * warning when that is an app on this computer.
 */
export function consentPage(details: ConsentDescription, handle: string, email: string) {
  const name = escapeHtml(details.clientName);
  const origin =
    details.clientDomain === undefined
      ? `<p>${name} named itself: Usual Office can't check that name.</p>`
      : `<p>Published by <strong>${escapeHtml(details.clientDomain)}</strong>.</p>`;
  const local = details.redirectIsLoopback
    ? `<p class="warning">Access goes to an app on your computer. Allow it only if you just started connecting from it.</p>`
    : '';
  return page(
    `Allow ${details.clientName}`,
    `<h1>${name} wants to view and edit your workbooks</h1>
${origin}
<p>Access goes to <strong>${escapeHtml(details.redirectHost)}</strong>.</p>
${local}
<p>It works for you: its changes are shown as ${name} (for ${escapeHtml(email)}), and you can undo them. You can stop it from Connected agents in your account.</p>
<p>Signed in as ${escapeHtml(email)}. <button type="button" id="switch" class="link">Use another account</button></p>
<form method="post">
  <input type="hidden" name="handle" value="${escapeHtml(handle)}">
  <div class="buttons">
    <button type="submit" name="decision" value="deny">Deny</button>
    <button type="submit" name="decision" value="allow" class="primary">Allow</button>
  </div>
</form>`,
    SIGN_OUT_SCRIPT,
    [redirectSource(details.redirectUri)],
  );
}

/** The client's redirect as a policy source: its origin, or a native app's scheme. */
function redirectSource(uri: string): string {
  const url = new URL(uri);
  return url.protocol === 'http:' || url.protocol === 'https:' ? url.origin : url.protocol;
}

/** Something about the request is wrong, and it cannot go back to the client: said here. */
export function problemPage(message: string) {
  return page(
    "Can't connect",
    `<h1>Can't connect</h1>
<p>${escapeHtml(message)}</p>`,
  );
}
