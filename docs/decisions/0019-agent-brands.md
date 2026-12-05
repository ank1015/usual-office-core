# 0019: Claude's and ChatGPT's marks, only for the real ones

**Decided.** An agent is shown as Claude (Claude's mark and colour) or ChatGPT (OpenAI's mark,
ChatGPT's green) only when the server knows it is: an OAuth grant whose code goes back to
claude.ai, or to chatgpt.com or openai.com (or their subdomains, over https, no port or user)
— `apps/server/src/oauth/brand.ts`. The connection keeps it (`agent_connections.brand`,
migration 0101; connections made before, named by a metadata document on those sites, are
marked by it). The server sends it with the agent's presence (`Peer.brand`) and with its
changes in the history (`HistoryEntry.brand`). Every other agent — another app, Claude Code on
this computer, an agent link — shows as what it calls itself, with initials and a people colour,
whatever its name.

**Why.** An app names itself: any app could call itself Claude, and its changes would then look
like Claude's. Where the code goes can't be faked to any end: only the site at the callback gets
the code, and only the app that started the sign-in has its PKCE verifier, so a client that
registers with claude.ai's callback but isn't Claude gets nothing it can use.

**Not chosen.** The client's name (anyone's to choose). Only the client ID's site, for apps named
by a metadata document: it misses apps that register themselves (dynamic client registration),
which the callback covers too. A brand in the credit itself (`Author`): it is in every stored
change and the file format; the server adds it where it is shown instead.

**What it means.** A revoked connection's past changes show its name without the mark, as its row
is gone. The marks are Simple Icons' (CC0) drawings, in `apps/web/src/sheet/history/AuthorBadge.tsx`.
