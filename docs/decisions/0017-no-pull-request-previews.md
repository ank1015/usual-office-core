# 0017: No preview per pull request, for now

Changes [0007](0007-deploy.md): CI deploys `main` only.

**Decided.** Pull requests get no preview. CI checks them (`pnpm check:full`) and deploys
nothing; `main` is deployed to production when its check passes, as before.

**Why.** A preview was a version of the Worker uploaded with an alias (`wrangler versions upload
--preview-alias pr-<n>`). Since each file on the server has a room, a Durable Object (decision
0013), Cloudflare gives such a Worker no preview address: every pull request's Deploy job
failed, so a red job meant nothing and hid real failures.

**Not chosen.** A Worker of its own per pull request (`usual-office-pr-<n>`, with its own rooms,
its preview database and KV): it works with Durable Objects, but needs creating and deleting
Workers per pull request, which is for when someone needs to use a change before it is merged.
Keeping the failing step, or letting it fail quietly (`continue-on-error`): a check that always
fails, or never can, checks nothing.

**What it means.** The Deploy job runs only on a push to `main`. The preview database and KV
(`D1_PREVIEW_DATABASE_ID`, `OAUTH_PREVIEW_KV_ID`) are unused until previews come back as a Worker
per pull request.
