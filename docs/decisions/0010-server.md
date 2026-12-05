# 0010: One Worker for the app and its API, accounts in D1, signing in with an emailed code

This changes 0007's "a Worker with only static assets": the same Worker now has code, for
`/api`. The rest of 0007 (Cloudflare, production from `main`, a preview per pull request)
stands. It builds the accounts of 0009.

**Decided.**

- **One Worker** (`apps/server`) serves both. Cloudflare serves the built app (`apps/web/dist`)
  as static files, as before; only requests under `/api` run the Worker's code
  (`run_worker_first`). Its config is `apps/server/wrangler.jsonc`.
- **Accounts, sessions, codes and (later) files, access and links are in D1**, Cloudflare's
  SQLite, created by the migrations in `apps/server/migrations/`, which CI applies before it
  deploys the code. The live documents of Phase 3 go in Durable Objects, not here.
- **Signing in is an email and a one-time code.** Six digits, kept only as a hash, working for
  ten minutes and five tries; asking for codes is limited per address and per IP, in D1. A right
  code makes the account if it is new, and a session: a random token in an HttpOnly, Secure,
  SameSite=Lax cookie (`__Host-session`), kept as its hash, lasting 30 days since last used.
  There are no passwords.
- **Email goes through Cloudflare's Email Service** (the `send_email` binding), behind one
  interface (`src/mail.ts`). Local runs and tests send nothing: with `DEV_CODES=on` and no
  email binding, the code is returned by `/api/auth/start`.
- **The service worker never answers for `/api`**, and never keeps what it answers: offline,
  the API fails as the network does, and the app is unchanged.
- **Deployed before it is set up, it still works:** without a database (`D1_DATABASE_ID`) the
  Worker is deployed with no API (it answers 503), and the app is as before.

**Why.**

- One Worker, one origin: the session cookie is the site's own (no CORS, no third-party
  cookies), previews get an API of their own address, and the Durable Objects of Phase 3 bind
  to the same Worker.
- D1 is SQL next to the Worker, with migrations wrangler applies; accounts, access and links
  are relations, queried across files, which per-file Durable Objects are not good at.
- A code by email needs no password to keep, reset or leak, and is what MCP's sign-in (Phase 4)
  can show a person too.

**Not chosen.**

- **A separate API Worker or host:** two origins, CORS, and cookies across them, for nothing.
- **Passwords, or sign-in with Google or another provider:** something to keep safe, or a
  dependency on another company's accounts; either can be added beside codes later.
- **A third-party auth service:** the accounts would be theirs, and the app's sign-in theirs too.
- **KV for sessions or rate limits:** eventually consistent, so limits leak and a signed-out
  session lingers; D1 is already there.
- **Magic links instead of codes:** a link opens in whatever browser the mail app picks, not the
  one signing in, and in the installed app not at all.

**What it means.**

- The API's routes, rules and setup are in `apps/server/AGENTS.md` and `docs/server.md`.
- A migration, once on `main`, is never edited: a change is a new one. It must work with the
  code already deployed, which runs until the new code is (CI migrates first).
- Signing in or out never touches files in the browser.
