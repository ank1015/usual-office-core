// The account this browser is signed in to, if any, and signing in and out through the server's
// API (apps/server). Signed out, nothing here is needed: the app works as it always has, with no
// network. Kept outside React (like `ribbon/hosts.tsx`), so that every part shows the same.
//
// The session is an HttpOnly cookie, which scripts cannot read: the account last seen is kept in
// localStorage too, so that it still shows offline, and in other tabs.

import { useEffect, useSyncExternalStore } from 'react';

export type Account = { id: string; email: string };

const KEY = 'usual-office.account';

function isAccount(value: unknown): value is Account {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as Account).id === 'string' &&
    typeof (value as Account).email === 'string'
  );
}

function stored(): Account | undefined {
  const text = localStorage.getItem(KEY);
  if (text === null) return undefined;
  try {
    const value: unknown = JSON.parse(text);
    return isAccount(value) ? value : undefined;
  } catch {
    // Not written by this app: as if signed out.
    return undefined;
  }
}

let account: Account | undefined = stored();
export const currentAccount = () => account;
const listeners = new Set<() => void>();

function set(next: Account | undefined) {
  if (next?.id === account?.id && next?.email === account?.email) return;
  account = next;
  if (next === undefined) localStorage.removeItem(KEY);
  else localStorage.setItem(KEY, JSON.stringify(next));
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

// Signing in or out in another tab shows here too.
globalThis.addEventListener?.('storage', (event) => {
  if (event.key !== KEY) return;
  account = stored();
  for (const listener of listeners) listener();
});

/** Why signing in or out did not work, as the app says it. */
export type Problem =
  | 'offline'
  | 'invalid_email'
  | 'invalid_code'
  | 'wrong_code'
  | 'expired_code'
  | 'too_many_attempts'
  | 'too_many_requests'
  | 'unavailable';

export type Result = { ok: true } | { ok: false; problem: Problem; retryAfter?: number };

const PROBLEMS = new Set<string>([
  'invalid_email',
  'invalid_code',
  'wrong_code',
  'expired_code',
  'too_many_attempts',
  'too_many_requests',
]);

/** What an answer from the API was, or undefined when it was not the API's (no server). */
async function answer(response: Response): Promise<Record<string, unknown> | undefined> {
  if (!(response.headers.get('Content-Type') ?? '').startsWith('application/json')) {
    return undefined;
  }
  const body: unknown = await response.json();
  return typeof body === 'object' && body !== null ? (body as Record<string, unknown>) : undefined;
}

async function call(
  path: string,
  body?: unknown,
): Promise<{ response: Response; body: Record<string, unknown> | undefined } | 'offline'> {
  if (!navigator.onLine) return 'offline';
  let response: Response;
  try {
    response = await fetch(path, {
      method: body === undefined ? 'GET' : 'POST',
      credentials: 'same-origin',
      headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
      body: body === undefined ? null : JSON.stringify(body),
    });
  } catch {
    // fetch fails only when the network does.
    return 'offline';
  }
  return { response, body: await answer(response) };
}

function failed(result: Awaited<ReturnType<typeof call>>): Result {
  if (result === 'offline') return { ok: false, problem: 'offline' };
  const error = result.body?.['error'];
  const problem =
    typeof error === 'string' && PROBLEMS.has(error) ? (error as Problem) : 'unavailable';
  const retryAfter = result.body?.['retryAfter'];
  return typeof retryAfter === 'number'
    ? { ok: false, problem, retryAfter }
    : { ok: false, problem };
}

/** Asks the server who is signed in. Offline, or with no server, what was known stays. */
export async function refreshAccount(): Promise<void> {
  const result = await call('/api/me');
  if (result === 'offline') return;
  if (result.response.status === 401 && result.body !== undefined) set(undefined);
  else if (result.response.ok && isAccount(result.body?.['account'])) set(result.body['account']);
}

/** Sends a code to `email`. */
export async function startSignIn(email: string): Promise<Result> {
  const result = await call('/api/auth/start', { email });
  return result !== 'offline' && result.response.ok ? { ok: true } : failed(result);
}

/** Signs in with the code sent to `email`. */
export async function finishSignIn(email: string, code: string): Promise<Result> {
  const result = await call('/api/auth/verify', { email, code });
  if (result === 'offline' || !result.response.ok) return failed(result);
  const signedIn = result.body?.['account'];
  if (!isAccount(signedIn)) return { ok: false, problem: 'unavailable' };
  set(signedIn);
  return { ok: true };
}

export async function signOut(): Promise<Result> {
  const result = await call('/api/auth/sign-out', {});
  if (result === 'offline') return failed(result);
  // Signed out on the server, or never signed in there: signed out here too.
  if (result.response.ok || result.response.status === 401) {
    set(undefined);
    return { ok: true };
  }
  return failed(result);
}

/** The account signed in to, kept up to date: checked once when first shown, and when online. */
export function useAccount(): Account | undefined {
  useEffect(() => {
    void refreshAccount();
    const online = () => void refreshAccount();
    addEventListener('online', online);
    return () => removeEventListener('online', online);
  }, []);
  return useSyncExternalStore(subscribe, () => account);
}

/** What the sign-in dialog says for a problem. */
export function messageOf(problem: Problem, retryAfter?: number): string {
  switch (problem) {
    case 'offline':
      return "You're offline. Connect to the internet to sign in.";
    case 'invalid_email':
      return 'Enter a valid email address.';
    case 'invalid_code':
      return 'Enter the 6-digit code.';
    case 'wrong_code':
      return "That code didn't work. Check the code and try again.";
    case 'expired_code':
      return 'That code has expired. Send a new code.';
    case 'too_many_attempts':
      return "That code didn't work too many times. Send a new code.";
    case 'too_many_requests': {
      const minutes = Math.max(1, Math.ceil((retryAfter ?? 60) / 60));
      return `Too many tries. Try again in ${minutes} ${minutes === 1 ? 'minute' : 'minutes'}.`;
    }
    case 'unavailable':
      return "Signing in isn't available right now. Try again later.";
  }
}

/**
 * An agent the account connected, which acts for it: with OAuth (decision 0014), or an agent
 * token it made (0032).
 */
export type ConnectedAgent = {
  id: string;
  name: string;
  kind: 'oauth' | 'token';
  connectedAt: number;
};

/** An agent token just made: the token is given only now, once. */
export type MadeToken = { agent: ConnectedAgent; token: string; endpoint: string };

/** Makes an agent token, which any MCP client sends as its bearer token to act for the account. */
export async function createAgentToken(
  name: string,
): Promise<({ ok: true } & MadeToken) | { ok: false; problem: Problem }> {
  const result = await call('/api/agents/tokens/create', { name });
  if (result === 'offline') return { ok: false, problem: 'offline' };
  const { agent, token, endpoint } = result.body ?? {};
  if (!result.response.ok || typeof token !== 'string' || typeof endpoint !== 'string') {
    return { ok: false, problem: 'unavailable' };
  }
  return { ok: true, agent: agent as ConnectedAgent, token, endpoint };
}

/** The account's connected agents, newest first. */
export async function connectedAgents(): Promise<
  { ok: true; agents: ConnectedAgent[] } | { ok: false; problem: Problem }
> {
  const result = await call('/api/agents');
  if (result === 'offline') return { ok: false, problem: 'offline' };
  const agents = result.body?.['agents'];
  if (!result.response.ok || !Array.isArray(agents)) return { ok: false, problem: 'unavailable' };
  return { ok: true, agents: agents as ConnectedAgent[] };
}

/** Stops a connected agent: it can do nothing more for the account. */
export async function revokeAgent(id: string): Promise<Result> {
  const result = await call('/api/agents/revoke', { id });
  // Already gone is as good as revoked.
  if (result !== 'offline' && (result.response.ok || result.response.status === 404)) {
    return { ok: true };
  }
  return failed(result);
}
