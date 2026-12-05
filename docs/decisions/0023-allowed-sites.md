# 0023: Sites a workbook's pages may reach

Pages have run with no network (decisions 0003, 0021): no script, style, font or image from
elsewhere, and no `fetch`. This lets a workbook name the sites its pages may reach.

**Decided.**

- **A workbook keeps a list of allowed sites**: host names (`cdn.jsdelivr.net`,
  `api.coingecko.com`), or every subdomain of one (`*.example.com`). It is changed by operations,
  `allowDomain` and `removeDomain`, as anything in a workbook is: credited, in its history,
  undone, merged, kept in its file (version 18, only when the list has a site). Anyone who may
  change the workbook may change it, agents too.
- **A page may reach those sites, over https, and no other.** Its frame's policy adds them to
  where it may load scripts, styles, fonts, images, media and frames from, and send requests to
  (`fetch`, WebSockets). A page cannot widen it: a policy it adds of its own only narrows it.
  Changing the list starts open pages again, under the new one.
- **Only public sites.** `localhost`, names ending `.local`, `.localhost`, `.internal`, `.lan` or
  `.home.arpa`, and addresses (an IP, v4 or v6) are refused: a page must not reach the devices
  on its viewer's own network. A bare `*` is refused, as is a port or a path; at most 64 sites.
- **It shows.** A page's status bar says which sites it may reach, and opens the list, where
  they are added and taken out (Code's "Allowed Sites"). Nobody is asked to confirm: who can add
  a site can read the whole workbook already.

**Why.** Agents build pages with the libraries and data the web has, and people want pages that
show live prices or a map. What a page with the network could take away, the workbook, is only
what those who may change the list can read already; what it adds is code from elsewhere running
in each viewer's browser, and sites seeing their viewers, which the status bar makes plain.

**Not chosen.**

- Any site, always: any page of a shared workbook could send it anywhere, its viewers not told.
- A list per page: a workbook's pages share their data, and one list is the one place to look.
- Asking each viewer before a page reaches a site: it guards nothing the list's editors could
  not take already, and asks every viewer of every shared page.
- Requests made by the app for the page (a proxy): it would let a page reach sites that refuse
  pages (CORS), and what it fetched would come from Usual Office's own address. For later, if
  pages need it.

**What it means.** A page runs in a frame with no origin of its own, so a site it calls must
allow any origin (`Access-Control-Allow-Origin: *`), as CDNs and most public APIs do; its requests
carry no cookies.
