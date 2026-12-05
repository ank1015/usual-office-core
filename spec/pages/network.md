# Pages: the sites they may reach

A workbook names the sites its pages may reach (`docs/decisions/0023-allowed-sites.md`); with
none, a page has no network. `spec/pages/pages.md` is what a page is.

### PAGES-NET-001: Allowed Sites

Code's "Allowed Sites", and the sites a page's status bar says it reaches, open the workbook's
list of sites. A site is added by its name (`cdn.example.com`), by `*.` and a name for every
subdomain of it, or by a link to it (its host is taken); each is taken out by its ✕. The list is
shown by name. Adding or taking out a site is one change, undone as one, and kept with the
workbook.

### PAGES-NET-002: What a page reaches

A page may load scripts, styles, fonts, images, media and frames from the sites allowed, over
https, and send requests to them; anything from any other site is blocked. Changing the list
starts the workbook's open pages again, under the new list.

### PAGES-NET-003: Only public sites

A site on the viewer's own network is refused, saying why, and nothing changes: `localhost`, a name
ending `.local`, `.localhost`, `.internal`, `.lan` or `.home.arpa`, and an address (IPv4 or IPv6).
So are a bare `*`, a name with a port or a path, and a site past the 64th.

### PAGES-NET-004: It shows

A page's status bar says "No network" while no site is allowed, "Reaches cdn.example.com" with
one, and "Reaches cdn.example.com, +2" with more: the first by name, and how many others.

### PAGES-NET-005: Agents

An agent's script reads the sites allowed (`workbook.allowedSites`), and allows and takes out a
site (`allowSite`, `removeSite`), as a person does, its
change credited to it.
