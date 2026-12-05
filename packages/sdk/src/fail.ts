/** Throws an Error whose message is for the agent (or page) that called: what is wrong, and what to do. */
export function fail(message: string): never {
  throw new Error(message);
}
