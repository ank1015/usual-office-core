# The spec

What the product does, said from outside: what a person (or an agent) sees and does. It says
nothing of how the code does it. People own it; agents implement it.

## What is here

| Folder        | What it is                                                                   |
| ------------- | ---------------------------------------------------------------------------- |
| `sheets/` …   | Requirements, one file per part of the product, each requirement with an ID. |
| `mocks/`      | The UI, as static HTML and CSS that opens in a browser: what it looks like.  |
| `acceptance/` | The executable spec: browser tests, each named by the requirement it proves. |

## A requirement

```markdown
### SHEETS-TABS-002: Adding a sheet

The "Add sheet" button adds a sheet after the last, named `Sheet<N>` with the smallest N no
sheet has, and opens it.
```

- Its ID is `<PART>-<AREA>-<NNN>`, and never changes or is reused.
- It says what can be seen and done, and what happens, in words a test can check.
- What it leaves out is not asked for: an implementation may do as it sees fit there, and says
  what it decided.

## The mock

`mocks/<area>.html`: plain HTML and CSS, no script, opened by itself in a browser. It shows
what the UI looks like and what each control is called: **the roles and names in the mock are
the ones the acceptance tests find things by**, so a button the mock calls "Add sheet" is found
as `getByRole('button', { name: 'Add sheet' })`.

## The acceptance tests

`acceptance/<area>.spec.ts`: Playwright tests of the built app, run by `pnpm check:full` (the
`spec` project in `playwright.config.ts`). Each test's title starts with the ID of the
requirement it proves: `test('[SHEETS-TABS-002] the Add sheet button adds Sheet2 and opens it')`.

They are written with the requirement, before anything implements it, so they fail until it
is done. They find things only by role and name, and wait only for conditions.

What the engine does (formulas, the document model) is tested through the engine itself, which
is faster and exact: `acceptance/<area>.test.ts`, vitest tests of `@usual-office/core` (the
same API the app and agents use), run by `pnpm check`. Their names start with the requirement's
ID in the same way. A requirement about the engine says what its API does, by the names in
`packages/core`, which is the engine's boundary.

## Stored data

A spec change whose requirements cannot be met without changing what is stored (the engine's
file format, or the browser's storage) says so, in its requirements file, on a line of its own:

```markdown
Stored data: storage
```

(or `Stored data: file format`, or both, separated by a comma). Only one piece of work in
flight may change each of these: the factory refuses to start a second (two pieces of work
each making their own next version of the storage is how people's files are lost). A spec
change without the line may not change them at all (`docs/decisions/0008-no-person-reviews.md`).

## Before a spec change is pushed: the checklist

Every one of these has cost a piece of work a stop, a loop or a bug. The factory's spec checker
goes through them again before a coder starts, and fixes the tests and mocks that fail them;
the requirements are only ever changed by whoever wrote them.

1. **Each test proves the requirement it names, and only that.** Read each test against its
   requirement. Where the answer is computed (which name, which group, which number), work it
   out in a comment in the test.
2. **Every behaviour a requirement names is defined.** "Ignoring case", "near its button",
   "quickly": say exactly what it is, or say what is not asked for. A behaviour left undefined
   is argued about in review for ever.
3. **Each new test fails on `main`, for the right reason.** Run it: it must fail because what
   it looks for is not there yet, not by timing out on something that is there, nor by a mistake
   in the test.
4. **Tests wait before they read.** `expect(...)` waits; `allInnerTexts()`, `count()` and
   `evaluate()` do not: wait for what they read to be there first.
5. **Playwright's own habits are allowed for.** It will not click a disabled control (an
   `aria-disabled` one included) without `{ force: true }`; it gives each test a fresh browser
   (no files, no storage); its clock (`page.clock`) makes dates exact.
6. **What is stored is tested the hard ways.** For any requirement about stored data:
   - two tabs, one changing what the other shows;
   - time passing while the page is open (midnight, a day later);
   - a save that fails;
   - data kept by an earlier version, made the way that version made it (on a page of the app's
     origin that is not the app, before the app first runs), then opened by this one.
7. **The mock's roles and names are the tests'.** A test finds a thing by the role and name the
   mock gives it.
8. **The change is small.** One area, a few requirements. Two changes in flight do not need the
   same parts of the code; if they do, they run one after the other.
9. **Every limit says what happens at it and past it.** A new size, count or length (a sheet's
   rows, a name's 31 characters, a freeze of 100): say, for every operation that meets it, what
   it does at the limit and past it: refused (with which error), cut (and what the cut may not
   leave, such as a forbidden last character), or grown. Work an example of each through.

## Changing the spec

A spec change is one branch: the requirements, the mock and the acceptance tests together, in
its first commits. The factory implements it on the same branch, and the two merge together.
**Nothing but a spec change changes `spec/`**: the implementation never does. The factory's
spec checker may fix a test or a mock that is wrong against its requirement, on the same
branch, saying why; it never changes a requirement.
