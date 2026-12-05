// Which agents are Claude's and ChatGPT's for sure (decision 0019): an OAuth client whose code,
// for this grant, goes back to claude.ai, or to chatgpt.com (or openai.com). Only that site can
// use the code — the client's PKCE verifier and the callback are its — so a client that names
// itself Claude, but is not on claude.ai, is not Claude here. Its name stays what it says; the
// app shows Claude's and ChatGPT's own marks for these alone.

import type { AgentBrand } from '@usual-office/core/protocol';

/** The sites, and their subdomains, an app's code goes back to. */
const SITES: { brand: AgentBrand; hosts: string[] }[] = [
  { brand: 'claude', hosts: ['claude.ai'] },
  { brand: 'chatgpt', hosts: ['chatgpt.com', 'openai.com'] },
];

/** The brand of a grant whose code goes to `redirectUri`, if it is one of theirs. */
export function brandOf(redirectUri: string): AgentBrand | undefined {
  let url: URL;
  try {
    url = new URL(redirectUri);
  } catch {
    return undefined;
  }
  if (url.protocol !== 'https:' || url.port !== '' || url.username !== '') return undefined;
  const host = url.hostname.toLowerCase();
  return SITES.find(({ hosts }) => hosts.some((h) => host === h || host.endsWith(`.${h}`)))?.brand;
}
