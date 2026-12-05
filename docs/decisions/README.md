# Decisions

One file per decision: what was chosen, why, and what was not. Read the ones about what you
are changing before you change it. Something that looks wrong may be one of these.

| #    | Decision                                                                                                                            |
| ---- | ----------------------------------------------------------------------------------------------------------------------------------- |
| 0001 | [A Rust engine in wasm, a React app, one repository](0001-shape.md)                                                                 |
| 0002 | [Documents change only by operations](0002-operations.md)                                                                           |
| 0003 | [What the base must not rule out](0003-what-the-base-must-not-rule-out.md)                                                          |
| 0004 | [Files are the users' data](0004-users-data.md)                                                                                     |
| 0005 | [Offline first](0005-offline-first.md)                                                                                              |
| 0006 | [How work is checked](0006-checks.md)                                                                                               |
| 0007 | [Deployed to Cloudflare, with a preview per pull request](0007-deploy.md)                                                           |
| 0008 | [No person reviews a pull request](0008-no-person-reviews.md)                                                                       |
| 0009 | [Working together: an ordering server, optional accounts, agents for a person](0009-collaboration.md)                               |
| 0010 | [One Worker for the app and its API, accounts in D1, signing in with an emailed code](0010-server.md)                               |
| 0011 | [Moving a change past another made at the same time](0011-moving-a-change-past-another.md)                                          |
| 0012 | [Reverses from what changed; stored changes are the users' data](0012-changes-and-reverses.md)                                      |
| 0013 | [A file's room, and sharing it](0013-rooms-and-sharing.md)                                                                          |
| 0014 | [Agents sign in with OAuth 2.1 on the Worker, or hold an agent link](0014-agents-signing-in.md)                                     |
| 0015 | [Tabs share a file through the one that holds the order; how a device keeps its copy](0015-tabs-and-the-device-copy.md)             |
| 0016 | [A file's history: what each change did, said by the engine, kept by its room](0016-change-history.md)                              |
| 0017 | [No preview per pull request, for now](0017-no-pull-request-previews.md)                                                            |
| 0018 | [Presence: where each one is, passed on by the room, kept by none](0018-presence.md)                                                |
| 0019 | [Claude's and ChatGPT's marks, only for the real ones](0019-agent-brands.md)                                                        |
| 0020 | [A workbook holds tabs of many kinds](0020-a-workbook-of-many-kinds.md)                                                             |
| 0021 | [HTML pages: a tab of HTML, reading the sheets](0021-html-pages.md)                                                                 |
| 0022 | [Editing a page as it is shown](0022-editing-pages-as-shown.md)                                                                     |
| 0023 | [Sites a workbook's pages may reach](0023-allowed-sites.md)                                                                         |
| 0024 | [Pages change cells, show their data, take comments, and are seen by agents](0024-pages-change-cells-take-comments-and-are-seen.md) |
| 0025 | [Agents work by running scripts; a script opens workbooks, changes their tabs and pages](0025-agents-work-by-running-scripts.md)    |
| 0026 | [Pages and components read cells by their address: no bindings, no `data-bind`](0026-pages-read-cells-by-address.md)                |
| 0027 | [The scripts' API: Office.js names, one SDK for scripts and pages, run in QuickJS](0027-the-scripts-api.md)                         |
| 0028 | [An agent sees a page by a preview link it opens, not a picture the server takes](0028-preview-links-not-pictures.md)               |
| 0029 | [Documents: a tab of paragraphs, edited as text, merged by the engine](0029-documents.md)                                           |
| 0030 | [A document's blocks (tables, a table of contents), its other parts and objects in its text](0030-documents-blocks-and-objects.md)  |
| 0031 | [Comments on a document's text, and suggestions to accept or reject](0031-comments-and-suggestions-in-documents.md)                 |
| 0032 | [A person may make an agent token, which acts for them without OAuth](0032-agent-tokens.md)                                         |

A new decision is a new file, `NNNN-short-name.md`, added to this table, with these parts:
**Decided**, **Why**, **Not chosen** (and why not), and **What it means** for the code. A
decision that is changed gets a new file that says which one it replaces; the old one stays.
