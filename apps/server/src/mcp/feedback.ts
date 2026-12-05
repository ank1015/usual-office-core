// What agents tell the people who make Usual Office (`feedback(message)` in a script): kept in
// D1 (`agent_feedback`), with who sent it, to be read there.

import { type Actor, authorOf, deviceOf, personOf } from './actor.ts';

/** The longest message kept, in characters as JavaScript counts them. */
export const MAX_FEEDBACK = 5000;
/** How many times one script may send it. */
export const FEEDBACK_PER_RUN = 5;

/** Keeps the agent's message, or throws (in the script, at its line) saying what is wrong. */
export async function keepFeedback(db: D1Database, actor: Actor, message: unknown): Promise<void> {
  if (typeof message !== 'string' || message.trim() === '') {
    throw new Error('Give feedback as a string: feedback("…").');
  }
  if (message.length > MAX_FEEDBACK) {
    throw new Error(
      `Feedback is at most ${MAX_FEEDBACK.toLocaleString('en')} characters; this is ${message.length.toLocaleString('en')}.`,
    );
  }
  const person = personOf(actor);
  await db
    .prepare(
      `INSERT INTO agent_feedback (id, agent, agent_name, account_id, email, message, created_at)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)`,
    )
    .bind(
      crypto.randomUUID(),
      deviceOf(actor),
      authorOf(actor).name,
      person.id,
      person.email,
      message.trim(),
      Date.now(),
    )
    .run();
}
