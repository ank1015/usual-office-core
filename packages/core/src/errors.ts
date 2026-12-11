/**
 * Why the engine refused something. `code` is the kind, which stays the same between
 * versions (such as `invalid_doc`); the message is for people.
 */
export class CoreError extends Error {
  readonly code: string;
  /** What more the engine says about some refusals, such as the frames a canvas `conflict` names. */
  readonly details?: unknown;

  constructor(code: string, message: string, details?: unknown) {
    super(message.replace(/^[a-z]/, (letter) => letter.toUpperCase()));
    this.name = 'CoreError';
    this.code = code;
    if (details !== undefined) this.details = details;
  }
}

/**
 * The engine's refusals (canonical JSON wire format `{ code, message, details? }`, with fallback
 * to `[code] message`), surfaced as `CoreError`s.
 */
export function call<T>(fn: () => T): T {
  try {
    return fn();
  } catch (error) {
    if (error instanceof CoreError) throw error;
    const message = error instanceof Error ? error.message : String(error);
    if (message.startsWith('{')) {
      let refusal: { code?: unknown; message?: unknown; details?: unknown } | undefined;
      try {
        refusal = JSON.parse(message) as typeof refusal;
      } catch {
        refusal = undefined;
      }
      if (typeof refusal?.code === 'string' && typeof refusal.message === 'string') {
        throw new CoreError(refusal.code, refusal.message, refusal.details);
      }
    }
    const match = /^\[([a-zA-Z_]+)\] (.*)$/s.exec(message);
    if (match?.[1] !== undefined && match[2] !== undefined) {
      throw new CoreError(match[1], match[2]);
    }
    throw new CoreError('unknown', message);
  }
}
