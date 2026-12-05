# 0007: Deployed to Cloudflare, with a preview per pull request

**Decided.** The app is deployed to Cloudflare as a Worker with only static assets
(`apps/web/wrangler.jsonc`). CI deploys `main` to production when its check passes, and every
pull request from this repository to a preview at an address of its own (`pr-<number>`), which
it posts on the pull request.

**Why.** The app is static, so any static host would do; Cloudflare serves it from near
everyone, has previews per version, and its Workers are where the cloud part (accounts, sync,
live collaboration) can be built next to it. A preview per pull request lets whoever reviews it,
a person or an agent, use the change rather than read it.

**Not chosen.** Cloudflare Pages, which Cloudflare now folds into Workers.

**What it means.** CI needs two secrets, `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`;
without them it checks and deploys nothing.
