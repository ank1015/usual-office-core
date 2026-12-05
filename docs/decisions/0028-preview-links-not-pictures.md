# 0028: An agent sees a page by a preview link it opens, not a picture the server takes

This replaces `render_page` (0024, kept by 0025 and 0027): the server's own browser (Cloudflare's
Browser Rendering) and the picture it took.

**Decided.**

- **`await page.preview()` gives a link** to that page alone, as people see it, its scripts
  running, read only: `{ url, expires }`. The agent opens it in whatever browser it has.
- **Good for an hour.** Each load shows the workbook as it is then: a link made in a script shows
  that script's changes, which are sent as it ends, and a reload shows later ones.
- **Only while the agent may open the file**: each load checks that whoever made the link still
  may, and is refused like a link past its hour.
- **`render_page` goes**, and Browser Rendering with it. `run` is the MCP's one tool.

**Why.** A picture is all `render_page` gave, and an agent with a browser does more with the page
itself: clicks, types, resizes, reads the console. The page alone, read only, behind a key, was
already what the server's browser opened (0024); only its lifetime and who may open it change.
Browser Rendering was a service to set up, pay for and keep working, for one tool.

**Not chosen.**

- Keeping `render_page` beside the link: two ways to see a page, and the service kept for both.
- A link that lasts until revoked: one left in a log would show the workbook's data long after.
- A link that shows the workbook as it was when made: an agent fixing a page would make one per
  try.

**What it means.** `page.preview()` in `packages/sdk/api.d.ts`, answered by the server (it keeps
the key); render keys good for an hour and checked against who made them (a new migration); the
render view says when a link is past its time; `render_page`, `src/render/browser.ts`,
`capture.ts`, the `BROWSER` binding and `@cloudflare/puppeteer` removed; PAGES-RENDER-001 and 002
removed, replaced by AGENTS-PAGES-002. An agent without a browser checks a page by the cells it
reads.
