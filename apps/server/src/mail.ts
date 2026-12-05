// Sending a sign-in code. Behind this one interface, so that sending can change (another
// provider) without the routes changing, and so that local runs and tests need no email.

import type { Env } from './env.ts';

export type Delivery =
  /** Sent by email. */
  | { kind: 'sent' }
  /** Local runs and tests only: not sent, given back to the caller instead. */
  | { kind: 'returned'; code: string };

export interface CodeSender {
  send(email: string, code: string): Promise<Delivery>;
}

/** How this Worker sends codes, or undefined when it cannot (the API then answers 503). */
export function codeSender(env: Env): CodeSender | undefined {
  const { EMAIL: binding, EMAIL_FROM: from } = env;
  if (binding !== undefined && from !== undefined && from !== '') {
    return {
      async send(email, code) {
        await binding.send({
          from: { email: from, name: 'Usual Office' },
          to: email,
          subject: `Your Usual Office code: ${code}`,
          text: `Your code to sign in to Usual Office is ${code}.\n\nIt works for 10 minutes. If you did not ask for it, you can ignore this email.\n`,
        });
        return { kind: 'sent' };
      },
    };
  }
  // Only when nothing can send: a Worker that has email never hands a code back.
  if (binding === undefined && env.DEV_CODES === 'on') {
    return {
      send: (_email, code) => Promise.resolve({ kind: 'returned', code }),
    };
  }
  return undefined;
}
