// Answers in JSON, and reading what was asked.

/** The reasons the API gives for refusing, which the app shows a message for. */
export type ErrorCode =
  | 'not_found'
  | 'method_not_allowed'
  | 'forbidden'
  | 'unsupported_media_type'
  | 'invalid_request'
  | 'invalid_email'
  | 'invalid_code'
  | 'too_many_requests'
  | 'wrong_code'
  | 'expired_code'
  | 'too_many_attempts'
  | 'signed_out'
  | 'unavailable';

export function json(body: unknown, status = 200, headers: HeadersInit = {}): Response {
  const response = new Response(JSON.stringify(body), { status, headers });
  response.headers.set('Content-Type', 'application/json; charset=utf-8');
  // Nothing the API answers may be kept by a browser or a cache in between.
  response.headers.set('Cache-Control', 'no-store');
  return response;
}

export function failure(
  status: number,
  error: ErrorCode,
  more: Record<string, unknown> = {},
  headers: HeadersInit = {},
): Response {
  return json({ error, ...more }, status, headers);
}

/** The largest body a route reads: an email and a code are a few dozen bytes. */
const MAX_BODY = 4096;

/**
 * The JSON object a POST sent, or the response refusing it. Only JSON is read, which a page on
 * another site cannot send without the browser asking first (CORS); and a request from another
 * origin is refused outright.
 */
export async function readBody(request: Request): Promise<Record<string, unknown> | Response> {
  const refused = refuseOtherOrigins(request);
  if (refused !== undefined) return refused;
  const type = request.headers.get('Content-Type') ?? '';
  if (!/^application\/json\s*(;|$)/i.test(type)) {
    return failure(415, 'unsupported_media_type');
  }
  const text = await request.text();
  if (text.length > MAX_BODY) return failure(400, 'invalid_request');
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return failure(400, 'invalid_request');
  }
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    return failure(400, 'invalid_request');
  }
  return body as Record<string, unknown>;
}

/** A request a browser says came from a page of another origin is refused. */
export function refuseOtherOrigins(request: Request): Response | undefined {
  const origin = request.headers.get('Origin');
  if (origin !== null && origin !== new URL(request.url).origin) {
    return failure(403, 'forbidden');
  }
  return undefined;
}

export function cookie(request: Request, name: string): string | undefined {
  const header = request.headers.get('Cookie');
  if (header === null) return undefined;
  for (const part of header.split(';')) {
    const at = part.indexOf('=');
    if (at !== -1 && part.slice(0, at).trim() === name) return part.slice(at + 1).trim();
  }
  return undefined;
}

/** Where the request came from, for rate limits: Cloudflare sets it on every request. */
export function clientAddress(request: Request): string {
  return request.headers.get('CF-Connecting-IP') ?? 'unknown';
}
