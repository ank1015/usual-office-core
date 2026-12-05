# Agents: scripts

How an agent works in workbooks (decisions 0025 and 0027): it runs a script. What a script can
do is `packages/sdk/api.d.ts`; this says what the tools do with it.

## The tools

### AGENTS-RUN-001: One tool

The MCP endpoint (`/mcp`) has one tool, `run`, which runs a script. The tools of decision 0014
(`list_files` … `apply_operations`) and `render_page` (decision 0028) are not there.

### AGENTS-RUN-002: run

`run {script}` runs `script` as the body of an async function (so it may `await` and `return`),
with the globals `workbooks`, `help`, `feedback` and `console`, and nothing else: no network, no timers.
`run`'s description is `packages/sdk/guides/run.md`.

### AGENTS-RUN-003: What run gives back

One JSON text: `result`, what the script returned (left out when nothing); `logs`, what it
logged; and `workbooks`, for each workbook it made or changed, or left errors in (one it only read is
left out, and `workbooks` too when none is left): its name and link, its change
(`{ placed: true, version }`, or `{ refused }` saying why), and `errorsAdded`, the formulas
showing an error that did not before the script. A script that throws gives `isError`, the
error's message and the script's line, and its logs.

### AGENTS-RUN-004: All or nothing

Each workbook a script opened and changed is sent its changes as one change when the script
ends: one step to undo, one entry in the history, credited to the agent, seen at once by those
with the file open. A script that throws, or stops at a limit, sends nothing.

### AGENTS-RUN-005: Limits

A script runs for at most 30 seconds, in at most 128 MB, with at most 5 workbooks opened and 200 KB
of text. Its result is cut short past 20 000 characters, its logs past 10 000, each saying so.
Stopping at a limit says which, and what to do.

## Files

### AGENTS-FILES-001: What an agent may open

`workbooks.list` gives the files the agent may open (as `list_files` did, decision 0014): each
one's ID, name, link, when it last changed, its tabs, and whether the agent may edit it or only
view it. `open` takes an ID or a link; a file the agent may not open is refused as one that is
not there. A change to a file the agent may only view is refused, saying so.

### AGENTS-FILES-002: Agent links

An agent connected by an agent link reaches its one file: `list` gives that file, and `create`
and `duplicate` are refused.

## Knowledge

### AGENTS-HELP-001: help

In a script, `help()` lists the topics; `help("Range")` gives that interface of `api.d.ts`;
`help("Range.setFormat")` one member and the types it names; `help("api")` all of it; a guide by
its name (`design`, `pages`, every file of `packages/sdk/guides/`); `help("functions")` the
functions formulas have; `help("ops")` the engine's operations, and `help("op:addChart")` one's
fields. An unknown topic is answered with the nearest ones.

### AGENTS-HELP-002: Saying what there is

A method or property a handle does not have throws naming what it has nearest
(`Range has no getValues. Did you mean values (a property)?`); a tab, table or name that is not
there throws naming those that are.

## Feedback

### AGENTS-FEEDBACK-001: Telling us

In a script, `await feedback(message)` keeps `message` (a string, at most 5000 characters) for
the people who make Usual Office, with the agent that sent it (as its changes are credited) and
the person it acts for, and when. It is kept at once, even if the script then throws. A script
may send it at most 5 times; an empty message, one too long, or a sixth throws, saying why.
`run`'s description, and the server's instructions, invite it: Usual Office is new, and an agent
that finds something wrong, harder than it should be, or missing may say so. It is not asked
for.

## Pages

### AGENTS-PAGES-001: The same API in a page

A page's scripts have `workbook`, the `PageWorkbook` part of the same API (PAGES-TAB-006,
PAGES-DATA-001), served by the same code as a script's.

### AGENTS-PAGES-002: A preview link

In a script, `await page.preview()` gives `{ url, expires }`: a link to that page alone, as
people see it, its scripts running, read only (a change it makes is refused), good for an hour
(`expires`, ISO 8601). Each load shows the workbook as it is then. A link past its hour, or made
by an agent that may no longer open the file, shows "This preview link has expired or isn't
valid." and nothing of the file (decision 0028).
