import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';

import { codeFor, post, type Server, sessionOf, signIn, startServer } from './worker.ts';

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

let server: Server;
beforeAll(async () => {
  server = await startServer();
});
afterAll(() => server.dispose());
beforeEach(() => server.reset());

async function body(response: Response): Promise<Record<string, unknown>> {
  return (await response.json()) as Record<string, unknown>;
}

/** A six-digit code that is not `code`. */
function otherThan(code: string): string {
  return String((Number(code) + 1) % 1_000_000).padStart(6, '0');
}

describe('POST /api/auth/start', () => {
  test('makes a six-digit code, kept only as a hash, that works for ten minutes', async () => {
    const before = Date.now();
    const code = await codeFor(server, 'sam@example.com');
    expect(code).toMatch(/^\d{6}$/);
    const row = await server.db
      .prepare('SELECT * FROM one_time_codes WHERE email = ?1')
      .bind('sam@example.com')
      .first<{ code_hash: string; expires_at: number; attempts: number }>();
    expect(row?.code_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(row?.code_hash).not.toContain(code);
    expect(row?.attempts).toBe(0);
    expect(row?.expires_at).toBeGreaterThanOrEqual(before + 10 * MINUTE);
    expect(row?.expires_at).toBeLessThanOrEqual(Date.now() + 10 * MINUTE);
  });

  test('keeps the address trimmed and lower-cased', async () => {
    const code = await codeFor(server, '  Sam@Example.COM ');
    const response = await post(server, '/api/auth/verify', { email: 'sam@example.com', code });
    expect(response.status).toBe(200);
    expect(await body(response)).toMatchObject({ account: { email: 'sam@example.com' } });
  });

  test.each([[''], ['sam'], ['sam@example'], ['sam @example.com'], [`${'a'.repeat(250)}@b.com`]])(
    'refuses %j, which is not an address',
    async (email) => {
      const response = await post(server, '/api/auth/start', { email });
      expect(response.status).toBe(400);
      expect(await body(response)).toEqual({ error: 'invalid_email' });
    },
  );

  test('refuses an address that is not a string, or none', async () => {
    for (const sent of [{ email: 42 }, {}, { email: ['sam@example.com'] }]) {
      const response = await post(server, '/api/auth/start', sent);
      expect(await body(response)).toEqual({ error: 'invalid_email' });
    }
  });

  test('reads only JSON, and only a JSON object', async () => {
    const form = await server.fetch('/api/auth/start', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: 'email=sam@example.com',
    });
    expect(form.status).toBe(415);
    const broken = await server.fetch('/api/auth/start', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{"email":',
    });
    expect(broken.status).toBe(400);
    expect(await body(broken)).toEqual({ error: 'invalid_request' });
    const list = await post(server, '/api/auth/start', ['sam@example.com']);
    expect(await body(list)).toEqual({ error: 'invalid_request' });
    const large = await post(server, '/api/auth/start', { email: 'a@b.co', pad: 'x'.repeat(5000) });
    expect(await body(large)).toEqual({ error: 'invalid_request' });
  });

  test('refuses a request from a page of another site', async () => {
    const response = await post(
      server,
      '/api/auth/start',
      { email: 'sam@example.com' },
      { Origin: 'https://elsewhere.test' },
    );
    expect(response.status).toBe(403);
    expect(await body(response)).toEqual({ error: 'forbidden' });
  });

  test('a new code replaces the one before', async () => {
    const first = await codeFor(server, 'sam@example.com');
    let second = await codeFor(server, 'sam@example.com');
    while (second === first) second = await codeFor(server, 'sam@example.com');
    const old = await post(server, '/api/auth/verify', { email: 'sam@example.com', code: first });
    expect(await body(old)).toMatchObject({ error: 'wrong_code' });
    const now = await post(server, '/api/auth/verify', { email: 'sam@example.com', code: second });
    expect(now.status).toBe(200);
  });

  test('sends five codes an hour to an address, then says how long to wait', async () => {
    for (let i = 0; i < 5; i++) await codeFor(server, 'sam@example.com');
    const response = await post(server, '/api/auth/start', { email: 'sam@example.com' });
    expect(response.status).toBe(429);
    const wait = Number(response.headers.get('Retry-After'));
    expect(wait).toBeGreaterThan(3500);
    expect(wait).toBeLessThanOrEqual(3600);
    expect(await body(response)).toEqual({ error: 'too_many_requests', retryAfter: wait });
    // Other addresses are not held up by it.
    await codeFor(server, 'kim@example.com');
  });

  test('sends again once the hour has passed', async () => {
    for (let i = 0; i < 5; i++) await codeFor(server, 'sam@example.com');
    await server.db
      .prepare('UPDATE rate_limits SET window_start = window_start - ?1')
      .bind(60 * MINUTE)
      .run();
    await codeFor(server, 'sam@example.com');
  });

  test('sends thirty codes an hour from one address on the internet', async () => {
    for (let i = 0; i < 30; i++) await codeFor(server, `person${i}@example.com`);
    const response = await post(server, '/api/auth/start', { email: 'sam@example.com' });
    expect(response.status).toBe(429);
    const elsewhere = await post(
      server,
      '/api/auth/start',
      { email: 'sam@example.com' },
      { 'CF-Connecting-IP': '198.51.100.7' },
    );
    expect(elsewhere.status).toBe(200);
  });
});

describe('POST /api/auth/verify', () => {
  test('signs a new address in: makes its account and a session, in an HttpOnly cookie', async () => {
    const code = await codeFor(server, 'sam@example.com');
    const response = await post(server, '/api/auth/verify', { email: 'sam@example.com', code });
    expect(response.status).toBe(200);
    const { account } = (await body(response)) as { account: { id: string; email: string } };
    expect(account.email).toBe('sam@example.com');
    expect(account.id).toMatch(/^[0-9a-f-]{36}$/);

    const set = response.headers.get('Set-Cookie') ?? '';
    expect(set).toMatch(/^__Host-session=[\w-]{43};/);
    for (const part of ['Path=/', 'HttpOnly', 'Secure', 'SameSite=Lax', `Max-Age=${30 * 86400}`]) {
      expect(set.split('; ')).toContain(part);
    }
    const token = sessionOf(response).split('=')[1] ?? '';
    const session = await server.db
      .prepare('SELECT * FROM sessions')
      .first<{ token_hash: string; account_id: string; expires_at: number }>();
    expect(session?.account_id).toBe(account.id);
    expect(session?.token_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(session?.token_hash).not.toBe(token);
    expect(session?.expires_at).toBeGreaterThan(Date.now() + 29 * DAY);
  });

  test('signs an address in to the same account each time', async () => {
    const first = await post(server, '/api/auth/verify', {
      email: 'sam@example.com',
      code: await codeFor(server, 'sam@example.com'),
    });
    const second = await post(server, '/api/auth/verify', {
      email: 'sam@example.com',
      code: await codeFor(server, 'sam@example.com'),
    });
    expect((await body(second))['account']).toEqual((await body(first))['account']);
    const accounts = await server.db.prepare('SELECT COUNT(*) AS n FROM accounts').first('n');
    expect(accounts).toBe(1);
    const sessions = await server.db.prepare('SELECT COUNT(*) AS n FROM sessions').first('n');
    expect(sessions).toBe(2);
  });

  test('a code signs in once', async () => {
    const code = await codeFor(server, 'sam@example.com');
    await post(server, '/api/auth/verify', { email: 'sam@example.com', code });
    const again = await post(server, '/api/auth/verify', { email: 'sam@example.com', code });
    expect(again.status).toBe(401);
    expect(await body(again)).toEqual({ error: 'expired_code' });
  });

  test('takes a code with spaces in it', async () => {
    const code = await codeFor(server, 'sam@example.com');
    const spaced = `${code.slice(0, 3)} ${code.slice(3)}`;
    const response = await post(server, '/api/auth/verify', {
      email: 'sam@example.com',
      code: spaced,
    });
    expect(response.status).toBe(200);
  });

  test('a wrong code says how many tries are left', async () => {
    const code = await codeFor(server, 'sam@example.com');
    const response = await post(server, '/api/auth/verify', {
      email: 'sam@example.com',
      code: otherThan(code),
    });
    expect(response.status).toBe(401);
    expect(response.headers.get('Set-Cookie')).toBeNull();
    expect(await body(response)).toEqual({ error: 'wrong_code', attemptsLeft: 4 });
  });

  test('after four wrong tries the right code still works', async () => {
    const code = await codeFor(server, 'sam@example.com');
    for (let i = 0; i < 4; i++) {
      await post(server, '/api/auth/verify', { email: 'sam@example.com', code: otherThan(code) });
    }
    const response = await post(server, '/api/auth/verify', { email: 'sam@example.com', code });
    expect(response.status).toBe(200);
  });

  test('the fifth wrong try uses the code up', async () => {
    const code = await codeFor(server, 'sam@example.com');
    const answers = [];
    for (let i = 0; i < 5; i++) {
      const response = await post(server, '/api/auth/verify', {
        email: 'sam@example.com',
        code: otherThan(code),
      });
      answers.push(await body(response));
    }
    expect(answers.map((answer) => answer['attemptsLeft'])).toEqual([4, 3, 2, 1, undefined]);
    expect(answers[4]).toEqual({ error: 'too_many_attempts' });
    const right = await post(server, '/api/auth/verify', { email: 'sam@example.com', code });
    expect(await body(right)).toEqual({ error: 'expired_code' });
    expect(await server.db.prepare('SELECT COUNT(*) AS n FROM one_time_codes').first('n')).toBe(0);
  });

  test('a code older than ten minutes does not work, and is removed', async () => {
    const code = await codeFor(server, 'sam@example.com');
    await server.db
      .prepare('UPDATE one_time_codes SET expires_at = ?1')
      .bind(Date.now() - 1)
      .run();
    const response = await post(server, '/api/auth/verify', { email: 'sam@example.com', code });
    expect(response.status).toBe(401);
    expect(await body(response)).toEqual({ error: 'expired_code' });
    expect(await server.db.prepare('SELECT COUNT(*) AS n FROM one_time_codes').first('n')).toBe(0);
  });

  test('with no code asked for, says the code has expired', async () => {
    const response = await post(server, '/api/auth/verify', {
      email: 'sam@example.com',
      code: '123456',
    });
    expect(await body(response)).toEqual({ error: 'expired_code' });
  });

  test('a code for one address does not sign in another', async () => {
    const code = await codeFor(server, 'sam@example.com');
    const response = await post(server, '/api/auth/verify', { email: 'kim@example.com', code });
    expect(await body(response)).toEqual({ error: 'expired_code' });
  });

  test.each([['12345'], ['1234567'], ['abcdef'], [123456], [null]])(
    'refuses %j, which is not a code',
    async (code) => {
      const response = await post(server, '/api/auth/verify', { email: 'sam@example.com', code });
      expect(response.status).toBe(400);
      expect(await body(response)).toEqual({ error: 'invalid_code' });
    },
  );

  test('refuses a bad address before looking at the code', async () => {
    const response = await post(server, '/api/auth/verify', { email: 'sam', code: '123456' });
    expect(await body(response)).toEqual({ error: 'invalid_email' });
  });

  test('takes sixty tries an hour from one address on the internet', async () => {
    for (let i = 0; i < 60; i++) {
      const response = await post(server, '/api/auth/verify', {
        email: `person${i}@example.com`,
        code: '123456',
      });
      expect(response.status).toBe(401);
    }
    const response = await post(server, '/api/auth/verify', {
      email: 'sam@example.com',
      code: '123456',
    });
    expect(response.status).toBe(429);
    expect(Number(response.headers.get('Retry-After'))).toBeGreaterThan(0);
  });

  test('refuses a request from a page of another site', async () => {
    const code = await codeFor(server, 'sam@example.com');
    const response = await post(
      server,
      '/api/auth/verify',
      { email: 'sam@example.com', code },
      { Origin: 'https://elsewhere.test' },
    );
    expect(response.status).toBe(403);
  });
});

describe('GET /api/me', () => {
  test('says who is signed in, and is never cached', async () => {
    const session = await signIn(server, 'sam@example.com');
    const response = await server.fetch('/api/me', { headers: { Cookie: session } });
    expect(response.status).toBe(200);
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    expect(await body(response)).toMatchObject({ account: { email: 'sam@example.com' } });
    // A session just made is not moved on again.
    expect(response.headers.get('Set-Cookie')).toBeNull();
  });

  test('signed out: no cookie, or one that is no session', async () => {
    const none = await server.fetch('/api/me');
    expect(none.status).toBe(401);
    expect(await body(none)).toEqual({ error: 'signed_out' });
    const unknown = await server.fetch('/api/me', {
      headers: { Cookie: '__Host-session=not-a-session' },
    });
    expect(await body(unknown)).toEqual({ error: 'signed_out' });
  });

  test('a session not used for 30 days has ended', async () => {
    const session = await signIn(server, 'sam@example.com');
    await server.db
      .prepare('UPDATE sessions SET expires_at = ?1')
      .bind(Date.now() - 1)
      .run();
    const response = await server.fetch('/api/me', { headers: { Cookie: session } });
    expect(response.status).toBe(401);
    expect(response.headers.get('Set-Cookie')).toContain('Max-Age=0');
    expect(await server.db.prepare('SELECT COUNT(*) AS n FROM sessions').first('n')).toBe(0);
  });

  test('using a session moves it on to 30 days from now', async () => {
    const session = await signIn(server, 'sam@example.com');
    await server.db
      .prepare('UPDATE sessions SET expires_at = ?1')
      .bind(Date.now() + 10 * DAY)
      .run();
    const response = await server.fetch('/api/me', { headers: { Cookie: session } });
    expect(response.status).toBe(200);
    expect(response.headers.get('Set-Cookie')).toContain(`Max-Age=${30 * 86400}`);
    expect(sessionOf(response)).toBe(session);
    const expires = await server.db.prepare('SELECT expires_at FROM sessions').first('expires_at');
    expect(expires).toBeGreaterThan(Date.now() + 29 * DAY);
  });

  test('reads its cookie among others', async () => {
    const session = await signIn(server, 'sam@example.com');
    const response = await server.fetch('/api/me', {
      headers: { Cookie: `theme=dark; ${session}; other=1` },
    });
    expect(response.status).toBe(200);
  });
});

describe('POST /api/auth/sign-out', () => {
  test('ends the session and clears its cookie', async () => {
    const session = await signIn(server, 'sam@example.com');
    const other = await signIn(server, 'sam@example.com');
    const response = await server.fetch('/api/auth/sign-out', {
      method: 'POST',
      headers: { Cookie: session },
    });
    expect(response.status).toBe(200);
    expect(response.headers.get('Set-Cookie')).toMatch(/^__Host-session=; .*Max-Age=0/);
    const after = await server.fetch('/api/me', { headers: { Cookie: session } });
    expect(after.status).toBe(401);
    // Only this browser's session: another stays signed in.
    const elsewhere = await server.fetch('/api/me', { headers: { Cookie: other } });
    expect(elsewhere.status).toBe(200);
  });

  test('signed out already, it still answers', async () => {
    const response = await server.fetch('/api/auth/sign-out', { method: 'POST' });
    expect(response.status).toBe(200);
  });

  test('refuses a request from a page of another site', async () => {
    const session = await signIn(server, 'sam@example.com');
    const response = await server.fetch('/api/auth/sign-out', {
      method: 'POST',
      headers: { Cookie: session, Origin: 'https://elsewhere.test' },
    });
    expect(response.status).toBe(403);
    const after = await server.fetch('/api/me', { headers: { Cookie: session } });
    expect(after.status).toBe(200);
  });
});

describe('the API', () => {
  test('an address it does not have is not found', async () => {
    const response = await server.fetch('/api/nothing');
    expect(response.status).toBe(404);
    expect(await body(response)).toEqual({ error: 'not_found' });
  });

  test('a route asked the wrong way says which way it takes', async () => {
    const get = await server.fetch('/api/auth/start');
    expect(get.status).toBe(405);
    expect(get.headers.get('Allow')).toBe('POST');
    const postMe = await post(server, '/api/me', {});
    expect(postMe.status).toBe(405);
    expect(postMe.headers.get('Allow')).toBe('GET');
  });

  test('every other address is the app', async () => {
    const response = await server.fetch('/sheet/abc');
    expect(await response.text()).toContain('<title>Usual Office</title>');
  });
});
