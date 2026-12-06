/**
 * Why the engine refused something. `code` is the kind, which stays the same between
 * versions (such as `invalid_doc`); the message is for people.
 */
export class CoreError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message.replace(/^[a-z]/, (letter) => letter.toUpperCase()));
    this.name = 'CoreError';
    this.code = code;
  }
}

/** The engine's errors, which start with their code in brackets, as `CoreError`s. */
export function call<T>(fn: () => T): T {
  try {
    return fn();
  } catch (error) {
    if (error instanceof CoreError) throw error;
    const message = error instanceof Error ? error.message : String(error);
    const match = /^\[([a-zA-Z_]+)\] (.*)$/s.exec(message);
    if (match?.[1] !== undefined && match[2] !== undefined) {
      throw new CoreError(match[1], match[2]);
    }
    throw new CoreError('unknown', message);
  }
}
