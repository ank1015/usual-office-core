# The shape of the open core

The target shape of usual-office-core: what it contains, what it exports and how other
software builds on it. The [roadmap](#roadmap) at the end gives the six phases that take the
core there. Decisions that move it there are recorded in `docs/decisions/` as usual.

The core is a set of office engines plus the parts needed to build an office app on them. It
ships ready-made pieces, but nothing in the core assumes a server, a user account, a router or a
home page.

## Principles

1. **Every layer works without the layers above it.** An engine works without a workbook, a
   workbook without a session, a session without a UI.
2. **Hosts inject; the core never reaches out.** Storage, sync, identity, fonts, navigation and
   presence come in as interfaces. The core keeps no globals, no fixed database names and no
   `window.location`.
3. **One change format everywhere.** The browser, a server, an agent and a test all speak the
   same change envelope (decision 0037).
4. **Contracts are products.** The op schemas, change envelope, file formats, `Backend`
   protocol and extension API are versioned and published, so they can be implemented in any
   language.
5. **The open/closed line stays where it is** (decision 0001). Transform, rooms, accounts and
   agents stay closed, and the core gives them hooks to plug into.

## Repository

```
usual-office-core/
├─ crates/
│  ├─ base         Engine trait, ApplyCtx (author, time, ID & random seeding), assets, errors, binary codec
│  ├─ ooxml        zip + XML primitives
│  ├─ drawingml    shapes, charts, themes shared by docs/sheets/slides
│  ├─ docs         document engine           ┐ each: model, ops, apply → reverse, views,
│  ├─ sheets       spreadsheet engine        │ native JSON, binary checkpoints, link anchors,
│  ├─ canvas       canvas / HTML engine      │ and a `files` feature for Office import/export
│  ├─ slides       presentation engine       ┘
│  ├─ book         the Workbook container: tabs, open change envelope, engine registry, link routing
│  └─ wasm         bindings + a bundle macro to build a wasm with exactly the engines you choose
├─ packages/
│  ├─ core         @usual-office/core     headless SDK (browser, Node, workers)
│  ├─ session      @usual-office/session  open workbook: log, sync, undo, presence, links
│  ├─ editor       @usual-office/editor   React editors, viewers, extension API, theme
│  └─ embed        @usual-office/embed    script tag, web component, iframe bridge
├─ contracts/      JSON Schemas: ops per engine, change envelope, .uoffice, backend protocol, presence
├─ apps/
│  └─ web          the reference app: home list + WorkbookEditor + IndexedDB + offline support
├─ examples/       embed-script, react-app, custom-backend, node-convert, custom-extension, custom-engine
└─ spec/           requirements and acceptance tests
```

The document engine's crate is `usual-docs` and the spreadsheet engine is `Sheets`:
`Workbook` means only the container of tabs (decision 0040).

## Engines and the workbook

The engines do not depend on each other. Each is usable alone. The workbook is the unit of
storage, sync and collaboration: a single file is a one-tab workbook, so the log, the backend
protocol and the change envelope are the same for every file.

Sheets is the exception that stays: all grids of a workbook are one engine, because formulas
need one dependency graph (decision 0034). An engine may back several tabs.

Data crosses engines only through links (decision 0032). Each engine gives the value at an
anchor, and the workbook routes a link to its source. Engines never call each other.

## Layer 1: Rust crates

Every engine implements one trait, in `usual-base` (decision 0040). `usual-book` knows engines
only through it:

```rust
pub trait TabEngine: Engine + ChunkedCheckpoint {    // Engine: apply_raw_json → reverse, asset_ids
    const KIND: &'static str;                        // the part kind: "document", "sheets", "canvas", "slides"
    const SPAN: TabSpan;                             // One, or Shared (sheets: one engine for every grid tab)
    fn create() -> Result<Self>;
    fn open_checkpoint(manifest, chunks, assets: Option<&Assets>) -> Result<Self>;
    fn share_assets(&mut self, store: &mut Assets);  // asset bytes kept once per workbook
    fn link_value(&self, part: Option<&str>, at: &LinkAddress) -> Result<LinkValue, LinkError>;
}
pub trait JsonSnapshot { fn from_json(json, assets) -> Result<Self>; fn to_json(&self) -> Result<String>; }
```

Time, the author, the change's ID (which seeds new IDs and random numbers) and the applying
person's access come in `ApplyCtx`, so every copy applying a change ends the same.

The workbook is generic over its engines, and a change's parts are open:
`{ kind, tab?, ops }`, dispatched by `kind`.

```rust
let mut wb = Workbook::builder()
    .engine::<Docs>()
    .engine::<Sheets>()
    .engine::<MyKanban>()          // third-party engine, compiled in
    .build();
let reverse = wb.apply(change)?;   // { id, author, time, parts: [{ kind, tab?, ops }] }, all or nothing
```

Engines are registered in Rust at compile time. A change stays one atomic pass in Rust, so
engines written in JavaScript are not supported.

The wasm build is something you compose, so a server or an embedder ships only what it needs:

```rust
usual_bundle::bundle![EngineKind::with_json::<Document>(), EngineKind::with_json::<Sheets>()];
```

## Layer 2: `@usual-office/core`, the headless SDK

```
@usual-office/core            load(), CoreError, types shared by everything
@usual-office/core/docs       Document
@usual-office/core/sheets     Sheets
@usual-office/core/canvas     Canvas
@usual-office/core/slides     Deck
@usual-office/core/book       Workbook, Change, ChangeBuilder
@usual-office/core/io         docx / xlsx / pptx / .uoffice import & export
@usual-office/core/links      anchors, LinkValue, resolve within a workbook
@usual-office/core/server     headless runtime: apply, fold, checkpoints (no I/O, no views)
@usual-office/core/testing    fixtures + conformance suites (backend, engine, round-trip)
```

Every engine handle has the same shape:

```ts
interface EngineHandle<Op, View> extends Disposable {
  readonly kind: string;
  apply(ops: Op | Op[], ctx?: ApplyContext): Applied<Op>; // { reverse, changes }
  view(): View; // read-only, structurally shared
  toJson(): string;
  checkpoint(): CheckpointDelta;
  linkValue(anchor: Anchor): LinkValue;
}
```

Headless conversion in Node, or an agent editing a file:

```ts
import { load } from '@usual-office/core';
import { fromXlsx, toXlsx } from '@usual-office/core/io';

await load({ engines: ['book', 'sheets', 'io'] }); // browser: fetch; Node: read from disk; custom: pass bytes
using wb = fromXlsx(bytes);
wb.apply(
  wb
    .change({ author: bot, time: now() })
    .sheets([{ type: 'setCell', sheet: 'Sheet1', row: 0, col: 0, input: '=SUM(B:B)' }]),
);
const { bytes: out } = toXlsx(wb); // and `leftOut`, what the file could not keep
```

Every handle is self-contained: assets are scoped to the instance, not to the page, and nothing
is shared between instances.

## Layer 3: `@usual-office/session`, an open workbook

The runtime between the engines and any UI or sync system: today's `WorkbookCopy` together with
the app's `store/`.

```
@usual-office/session             openWorkbook, Backend, Session types
@usual-office/session/memory      memoryBackend()
@usual-office/session/indexeddb   indexedDbBackend({ name })
@usual-office/session/cache       withLocalCache(remote, local), for offline use over any remote backend
```

```ts
const session = await openWorkbook({
  backend: indexedDbBackend({ name: 'my-app' }),
  id: 'wb_123',
  author: { id: 'u1', name: 'Ada' },
  move, // optional: moves own changes past others' (the closed transform plugs in here)
  presence, // optional: a PresenceChannel the host transports
  links, // optional: a resolver for links outside this workbook
});

session.workbook; // the live Workbook
session.edit(change); // apply locally, commit in order, keep until accepted
session.undo();
session.redo(); // one undo history per author
session.on('change', fn); // local and remote, in order
session.on('status', fn); // saving | saved | offline | behind | refused
session.presence.set({ tab, selection });
await session.close(); // commit, fold, free
```

The interfaces a host implements:

```ts
interface Backend {
  list(): Promise<WorkbookSummary[]>;
  create(init): Promise<WorkbookSummary>;
  delete(id): Promise<void>;
  open(id): WorkbookLog; // snapshot, commit(rev, changes), changesAfter, follow, assets, fold
}
interface PresenceChannel {
  publish(state: Presence): void;
  subscribe(fn: (peers: Presence[]) => void): () => void;
}
interface LinkResolver {
  get(ref);
  watch(ref, fn);
}
```

`@usual-office/core/testing` ships `testBackend(factory)`, so anyone who writes a backend
(the closed repository's room included) can prove it behaves correctly.

## Layer 4: `@usual-office/editor`, React

```
@usual-office/editor              WorkbookEditor, useEditor, defineExtension, types
@usual-office/editor/docs         DocumentEditor, DocumentView
@usual-office/editor/sheets       SheetEditor, SheetView
@usual-office/editor/canvas       CanvasEditor, CanvasView
@usual-office/editor/slides       SlidesEditor, SlidesView, SlideShow
@usual-office/editor/workspace    FileList, NewFileMenu, ImportButton  (optional pieces of a home page)
@usual-office/editor/style.css    scoped styles; everything themed through --uo-* CSS variables
```

```tsx
<WorkbookEditor
  session={session}
  tab={tab}
  onTabChange={setTab}
  mode="edit" // edit | suggest | comment | view
  chrome={{ ribbon: 'full', tabBar: true, fileMenu: false, statusBar: true }}
  theme={{ accent: '#5b2a86' }} // values for the --uo-* tokens
  services={{
    fonts, // font provider (Google Fonts is one implementation, off by default)
    preferences, // where the person's settings and recent items are kept (memory by default)
    openLink, // what clicking a link does
    print,
  }}
  extensions={[crm]}
  ref={editor}
/>;

editor.current.commands.run('format.bold');
editor.current.selection; // typed per engine
editor.current.on('selection', fn);
await editor.current.export('docx');
```

- **Viewers (`*View`)** are lightweight, read-only renderers for previews, thumbnails, email
  digests and print.
- **The per-engine editors** let an app embed "just a spreadsheet": a one-tab workbook with no
  tab bar.
- **Instances are independent.** Two editors on one page share no state, keyboard shortcuts act
  only inside their editor, and page events are listened for per instance.

Extensions are the only way to add to the UI, and the built-in features use the same API:

```ts
export const crm = defineExtension({
  name: 'acme.crm',
  commands: {
    'acme.insertCustomer': (ctx) =>
      ctx.session.edit(ctx.change().document(ctx.tab, insertCustomerOps(ctx.selection))),
  },
  ribbon: [
    { tab: 'insert', group: 'Acme', items: [{ command: 'acme.insertCustomer', label: 'Customer' }] },
  ],
  contextMenu: [{ when: 'docs.text', command: 'acme.insertCustomer' }],
  panels: [{ id: 'acme.crm', title: 'CRM', render: (ctx) => <CrmPanel ctx={ctx} /> }],
});
```

The comments panel, version history, find, and the link dialogs are extensions inside the core,
so a host can replace any of them. Presence is drawn by the core from what the host's
`PresenceChannel` gives: other people's cursors and selections.

## Layer 5: `@usual-office/embed`, no build step, any framework

```html
<script type="module" src="/vendor/usual-office/embed.js"></script>

<usual-office-workbook
  src="/files/q3.xlsx"
  storage="memory"
  ribbon="collapsed"
></usual-office-workbook>

<script type="module">
  const editor = await UsualOffice.mount(document.querySelector('#app'), {
    file: '/q3.docx', // a URL, bytes or a Blob
    storage: 'memory', // or 'indexeddb', or { remote: aRemoteBackend }
    author: { id: 'u1', name: 'Ada' },
    assetsUrl: '/vendor/usual-office/', // self-host wasm, workers and fonts (works under strict CSP)
    onChange: (change) => console.log(change.parts),
  });
  const docx = await editor.export('docx');
</script>
```

- **The web component** uses Shadow DOM, so its styles cannot leak into the host page or be
  broken by it.
- **`UsualOffice.frame(el, options)`** gives the same API across an iframe and `postMessage`, for
  hosts that want full isolation.

## Who builds on it, and how

| Who                            | Uses                                                | Writes                                                                                     |
| ------------------------------ | --------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| A site that wants an editor    | `embed`                                             | One script tag                                                                             |
| A React SaaS app               | `editor` + `session`                                | Their backend (REST/S3), their extensions                                                  |
| A collaboration system (colab) | `editor` + `session`                                | `roomBackend()`, `move`, `PresenceChannel`, and its own app shell for accounts and sharing |
| A server, agent or converter   | `core` (+ `core/server`)                            | Nothing                                                                                    |
| A new file kind                | A Rust crate                                        | One `TabEngine`, plus an editor component registered as an extension                       |
| The reference app (`apps/web`) | `editor` + `editor/workspace` + `session/indexeddb` | Routing and offline support                                                                |

## Public contracts

Kept in `contracts/`, versioned with semver:

1. **Ops** for each engine (JSON Schema).
2. **The change envelope** `{ id, author, time, parts[{ kind, tab?, ops }] }`.
3. **Native files:** engine snapshots and `.uoffice`.
4. **The binary checkpoint format** (`UOCK`).
5. **The backend protocol:** commit, behind, folded, refused, follow, and assets by SHA-256.
6. **The presence state shape.**
7. **The extension API and CSS variables.**
8. **The embed:** its options, its handle, the element and the frame's messages.

All packages share one release version. Format versions move separately, with upgrades tested
from every version shipped.

## What the core does not contain

Servers, accounts, sharing and the storage of permissions; transform and rebase, rooms, the
presence transport, agents and MCP. Each has a hook in the core (`move`, `Backend`,
`PresenceChannel`, `LinkResolver`, `mode` and access), so the closed repository plugs them in
instead of patching the core's build.

## Open question: the licence

The core is AGPL-3.0-only. Embedding by any application, including closed ones, needs a decision
on the licence of `editor` and `embed` (and of what they depend on): for example a dual licence,
or a permissive licence for the SDK packages.

## Roadmap

Six phases, built from the bottom up: no layer is reshaped until the layer under it is final.
The core has no users to keep, so no phase keeps compatibility with the one before. Each phase
ends with the app working and `pnpm check:full` green, adds its rules to `boundaries.json` so
the boundary checks keep it from sliding back, and records its decision in `docs/decisions/`.

### Phase 1: Engines that stand alone ✓

Each engine is a complete, independent unit with one shared contract.

- Rename `crates/core` to `crates/docs`, and the spreadsheet handle `Workbook` to `Sheets`,
  everywhere.
- Add the `TabEngine` trait in `usual-base`: create, mount, apply with reverse, checkpoint,
  `link_value`, tab span.
- Implement it in docs, sheets, canvas and slides. Working out a link's value from its anchor
  moves from `apps/web/src/dataLinks` into each engine (`link_value`).
- Give `ApplyCtx` a generic access slot, so nothing outside sheets names `usual_sheets::Access`.
- Export each engine's op types to JSON Schema in `contracts/ops/`.

**Done when** an engine conformance suite (apply and reverse round-trip, snapshot round-trip,
deterministic IDs and time) passes for all four engines, each built alone with no other engine
crate present.

**Done** (decision 0040):

- `crates/docs` (`usual-docs`) and `Sheets`, in Rust, wasm and TypeScript. Wire names stayed:
  the part kinds `document` and `sheets`, and Excel's own (`PrintScope::Workbook`).
- `TabEngine` and `JsonSnapshot` in `usual-base`, implemented by the four engines in each
  crate's `src/tab.rs`. The engines already worked out link values in Rust; `link_value` makes
  it one method for all of them, and a deck answers `wrongKind`.
- `ApplyCtx::access`, read only by the engine that defines its type; the book runtime passes
  access by part kind.
- `contracts/ops/{docs,sheets,canvas,slides}.op.schema.json`, kept by each crate's
  `tests/schema.rs`.
- The conformance suite is `usual-base`'s `testing` feature, run by each engine's
  `tests/conformance.rs`, and `scripts/check.sh` runs it with each engine built alone. Undo is
  compared without edit metadata (revision counters, last-edited times, the sheets' last
  change), and for canvases without saved versions and removed anchors, which undo keeps by the
  canvas specification.
- It found two engine bugs, both fixed: undoing a deck's first speaker notes kept the notes
  master they created, and a canvas file written without its assets' bytes could not be read
  back by their SHA-256 (it now names it).

### Phase 2: The open workbook and the headless SDK ✓

`usual-book` is a generic container, and `@usual-office/core` has its final exports.

- Make `usual-book` generic over engines: an engine registry, `Part = { kind, tab?, ops }`
  dispatched by `kind`, and link routing between tabs.
- Add `usual_wasm::bundle!(…)` and build the split wasm modules from it. `wasm-worker` becomes
  `core/server`.
- In TypeScript:
  - every handle gets the same `EngineHandle` shape;
  - `Workbook` and `ChangeBuilder` go into `core/book`;
  - `.uoffice` reading and writing moves from `apps/web/src/file/` into `core/io`;
  - add `load({ engines, assetsUrl })`;
  - asset registries become per instance instead of per page.
- Add `core/testing`: fixtures and the engine suite from phase 1.
- Add JSON Schemas for the change envelope, native files and `UOCK` in `contracts/`.

**Done when** `examples/node-convert` and `examples/custom-engine` (a toy engine registered in
a custom bundle) both run.

**Done** (decision 0041):

- `usual-book` depends on no engine. An `EngineRegistry` of `EngineKind`s (any `TabEngine`)
  makes a `WorkbookRuntime`, which dispatches open parts by kind, checks the book against every
  shared engine (`check_parts`, `TabEngine::shared_parts`), puts back each engine's latest
  change on refusal, and routes links to the tab's engine. A book tab's kind is open, and a
  sheet tab's `sheet` is now `part`, in the book, the change log and `.uoffice`.
- The macro is `usual_bundle::bundle![EngineKind…]`, in a crate of its own: wasm-bindgen
  exports a linked crate makes are added to every module it is linked into. `wasm-worker` is
  `wasm-server`, the built-in bundle, and `core/server` takes any bundle's module. The
  browser's per-engine modules stay `usual-wasm` features: each is one engine's own bindings,
  not a workbook.
- `Document`, `Sheets`, `Canvas` and `Deck` are `EngineHandle`s, and each is opened with an
  `AssetStore` (a workbook's; the app keeps one per open workbook). `load()` replaces every
  per-engine loader, in the browser and in Node, and also loads `server`. The handles are the
  `PartEngine`s `applyChange` and `Workbook` apply parts to, with no adapters.
- `core/io` reads and writes `.uoffice` (`makeWorkbookFile`, `readWorkbookFile`,
  `chooseWorkbookTabs`…). The check that a canvas tab's file is valid stays in the app, so
  `core/io` loads no canvas engine.
- `contracts/` has each engine's native file schema (generated, kept by each crate's schema
  test), the change envelope, the book, `.uoffice`, and `checkpoint.md` for `UOCK`.
- `core/testing` exports each engine's conformance fixture, kept by its Rust conformance test
  as JSON, and `checkEngine`, which runs it through any handle; the four handles pass it.
- `examples/custom-engine` (a tally engine in its own bundle, with the conformance suite) and
  `examples/node-convert` (Office files to `.uoffice` and back) run in `pnpm check`.
- Left for later phases: `Canvas`'s page kind is `pageKind`, since `kind` is the part kind, and
  `Canvas.toJson()` and `Deck.toJson()` leave asset bytes out (`toJsonWithAssets()` keeps them).
  The closed repository still imports `core/worker` and must move to `core/server`.

### Phase 3: `@usual-office/session` ✓

Opening, syncing and saving a workbook happens outside the app.

- Move `WorkbookCopy`, `apps/web/src/store/*`, `storage.ts`, undo stacks, kept changes, folding
  and the link resolver into `packages/session`.
- Reshape `Backend`: today's `Upstream` merges into it, and `withLocalCache(remote, local)` is
  added.
- Add `indexedDbBackend({ name })`, with no fixed database name, and `memoryBackend()`.
- `move`, `presence` and `links` become options of `openWorkbook`. `plugins.ts` and
  `globalThis.usualOfficePlugins` are deleted.
- Add `testBackend(factory)` to `core/testing`.
- Point the app at the session API.

**Done when** `apps/web/src/store/` and `plugins.ts` no longer exist, and the boundary checks
forbid the app from touching IndexedDB directly.

**Done** (decision 0042):

- `packages/session` holds `WorkbookCopy`, the app's former store (`OpenWorkbook`, shown
  revisions, added tabs, assets, kept history) and the IndexedDB storage; `apps/web/src/store/`
  and `plugins.ts` are gone.
- `core/backend`: `Backend { list, create, delete, open }` gives a `WorkbookLog`; an `Upstream`
  is a `WorkbookLog` with `snapshot` and `seed`, from a `RemoteBackend`; a `CachingBackend`
  keeps a device's copy, and `withLocalCache(remote, local)` puts the two together.
- `indexedDbBackend({ name })` (the app names `usual-office-documents`) and `memoryBackend()`.
- `openWorkbook({ backend, id, author, move, presence, links })` gives a `Session` with
  `workbook`, `edit`, own `undo`/`redo`, `on('change' | 'status' | 'presence')`, link values,
  presence and `close`; it runs in Node over `memoryBackend`.
- `testBackend(factory)` in `core/testing`; both backends pass it.
- The app starts through `start(root, { backend, move, ready })` and reaches storage only
  through the session; `boundaries.json` forbids `indexedDB` and the IDB types in its sources.
- Left for phase 4: the editors still open through `OpenWorkbook` and keep their own undo
  stacks, and the link resolver worker stays in the app; both move onto `Session` with the
  editors. The closed repository must implement `RemoteBackend` and call `start`.

### Phase 4: The editor as a component ✓

The editors are a package that knows nothing about the app around it.

- Move `doc/`, `sheet/`, `canvas/`, `slides/`, `editor/`, `ui/`, `fonts/` and `proofing/` into
  `packages/editor`.
- Scope everything to one instance: no module singletons (`focusView`, chunk caches), no
  listeners on the whole document, keyboard shortcuts only inside the editor root.
- Replace globals with services the host supplies: `navigate()` becomes `onTabChange` and
  `openLink`, plus `fonts`, `upload` and `print`. Google Fonts becomes one font provider, off by
  default.
- Scope all classes and theme everything through `--uo-*` CSS variables.
- Ship `WorkbookEditor`, the per-engine editors, `mode` (edit, suggest, comment, view), `chrome`
  options, and an imperative handle (`selection`, `export`, `focus`).
- Move the home page's pieces into `editor/workspace`. `apps/web` becomes routing, `FileList`,
  `WorkbookEditor` and offline support.

**Done when** a test mounts two editors for two workbooks on one page and they do not interfere,
`apps/web` is a few hundred lines, and the boundary checks forbid `editor` from importing from
`apps/`.

**Done** (decision 0043):

- `packages/editor` holds the editors, the workspace and their assets; subpaths `/docs`,
  `/sheets`, `/canvas`, `/slides`, `/workspace`, `/vite`, `/style.css`, `/fonts.css`.
  `boundaries.json` forbids it importing from `apps/`.
- `WorkbookEditor` takes `book`, `tab`, `mode`, `chrome`, `services` (`fonts`, `openLink`,
  `print`, `linkTo`), events (`onTabChange` with `replace`, `onOpenWorkbook`, `onClose`) and a
  handle (`focus`, `address`, `selection`, `export`). The editors never touch the page's URL.
- Every editor keeps its own state and listens only inside its root; two editors on one page
  pass `two-editors.spec.ts` and `two-editors-tabs.spec.ts` for every kind of tab.
- `googleFonts()` is the one font provider, off unless a host passes it.
- Styles are `--uo-*` and scoped under `.uo-editor` and `.uo-workspace`.
- `apps/web/src` is under 150 lines: the hash address, the workspace, a `WorkbookEditor`, the
  start.
- Left for later: the editors still open through `OpenWorkbook`, not `Session` (no `session`
  prop yet); no `upload` service or other font providers; commands, `on('selection')`, viewers
  and extensions are phase 5.

### Phase 5: Extensions, viewers and presence ✓

A host can extend the editor, and the built-in features use the same API.

- Add a commands registry: every ribbon button, shortcut and menu item is a command
  (`commands.run('format.bold')`).
- Add `defineExtension`: commands, ribbon items, context menus, panels, and change and selection
  events.
- Rebuild comments, find, version history, the link dialogs and Show Changes as built-in
  extensions a host can replace.
- Add the read-only `*View` renderers, shared with print and PDF.
- Draw other people's cursors and selections from what a `PresenceChannel` gives.

**Done when** `examples/custom-extension` adds a ribbon group and a side panel, and the app runs
with comments replaced by a stub extension.

**Done** (decision 0044):

- `defineExtension`: commands, ribbon groups (on the editor's tabs or new ones), context menu
  items in every kind, panels, and `on.selection` and `on.change` (`own` or not). A host passes
  `extensions` to `WorkbookEditor`; the handle has `commands` (`list`, `has`, `run`) and
  `on('selection' | 'change')`. Every ribbon control is a command, its ID from its tab and label
  (`home.bold`).
- Comments, find, version history, the link dialogs and Show Changes are built-ins by name
  (`usual-office.comments`, …); an extension of the same name replaces one, hiding its controls,
  menu items and panes.
- `DocumentView`, `SheetView`, `SlidesView` and `CanvasView` draw a tab read-only with what
  Print and PDF draw, and follow its saves.
- Each kind publishes its selection (`Selected`); with `presence`, the editor publishes it and
  draws everyone else's on the tab shown, coloured by author.
- `examples/custom-extension` adds an Insert group, a context menu item and a CRM side panel
  (`custom-extension.spec.ts`); the app runs with comments replaced by a stub
  (`embed.spec.ts`).
- Left for later: shortcuts are not read from the commands and cannot be rebound; extensions
  edit only by `insertText` and commands until the editors run on `Session`; the canvas has no
  ribbon; the built-ins are gated behind their names, not rebuilt on `defineExtension`.

### Phase 6: Embed, publish, and the closed repository on top ✓

Anyone can use the core, and the closed repository is one more consumer of it.

- `packages/embed`:
  - `UsualOffice.mount`;
  - a `<usual-office-workbook>` web component in Shadow DOM;
  - `UsualOffice.frame`, the same API over `postMessage`;
  - `assetsUrl` self-hosting that works under a strict Content Security Policy.
- Publish the four packages to npm with one shared version, and document the contracts.
- Finish `examples/` and the API reference.
- The closed repository moves its submodule pointer once. It passes `roomBackend()`, `move` and
  a `PresenceChannel` to `openWorkbook`, and builds its own app shell with
  `@usual-office/editor`. Its build's HTML patching, its inline IndexedDB prefetch and its
  guessed engine types are deleted.

**Done when** a plain HTML page with one script tag edits a `.docx`, the closed repository's
end-to-end suite passes on the new core, and nothing there reads the core's internals.

**Done** (decision 0045):

- `@usual-office/embed`: `UsualOffice.mount`, `<usual-office-workbook>` in Shadow DOM and
  `UsualOffice.frame` over a `MessagePort`, with one asynchronous handle; `embed.js` finds its
  other files beside itself or at `assetsUrl`, and nothing is inline, so it runs under
  `script-src 'self' 'wasm-unsafe-eval'; style-src 'self'`. `examples/embed-script` edits a
  `.docx` with one script tag under that policy (`packages/embed/e2e`).
- The four packages share version `0.1.0` and pack as npm would publish them (`dist/` builds,
  `publishConfig`); `scripts/check-packed.sh` installs the tarballs into a new project, converts
  files in Node and builds `examples/react-app`. They are not published: that waits on the
  licence.
- `contracts/` adds the backend protocol, the presence state, the extension API and CSS
  variables, and the embed; `docs/api.md` maps every entry point.
- `examples/` has `react-app`, `custom-backend` and `embed-script` beside the earlier three.
- The closed repository's branch `phase-6/core-on-top` builds its app shell with
  `@usual-office/editor` over `withLocalCache(roomBackend(), …)` and `move`, imports only the
  packages' entry points, and passes its end-to-end suite; its HTML patching, inline prefetch
  and guessed types are gone. It passes no `PresenceChannel` yet: its room carries none.

### After the roadmap: the editor edits a session ✓

What phases 3 and 4 left (the editors on `OpenWorkbook`, the link worker in IndexedDB) is done
(decision 0046):

- `WorkbookEditor`, the single-tab editors and the viewers take `session`, opened by the host
  with `openWorkbook({ backend, id, author, lazy: true })`; the editor opens tabs' engines from
  it, edits through `edit`/`record`, folds through `fold`, and never closes it. Presence is the
  session's. Extensions edit through `ctx.session`.
- `configure`, `OpenWorkbook`, `acquire`/`release`, the global asset stores and the IndexedDB
  storage path are deleted; `boundaries.json` forbids `@usual-office/session/indexeddb` in the
  editor. Versions, Show Changes history, tab lists, sizes and binary checkpoints are optional
  backend capabilities, hidden when a backend lacks them.
- The app opens a session per route with `pageKeep()`; the embed's `memory` is `memoryBackend()`.

Hosts inject, and the core keeps no globals (decision 0047):

- Each `indexedDbBackend` keeps its own database, connection, upgrade state and channels; the
  page-global `useDatabase` is gone.
- The person's preferences (settings, recent lists, zoom, what Copy holds) go through the
  host's `services.preferences`: `localPreferences()` in `localStorage`, `memoryPreferences()`
  by default. The author's name is the session's (`setAuthorName`, `on('author')`), kept by the
  host if it wants it kept.
- The editor reads neither the page's address nor its history: `linkTo` defaults to the
  workbook link, and the present window takes a `PlayerHistory`. `boundaries.json` forbids
  `localStorage`, `location` and `history` in the editor.
- Per-editor state is in the editor's instance; what stays shared is commented where it is.

The API the vision named (decision 0048):

- Core: one entry per engine (`/docs`, `/links` with `resolveLink`), `EngineHandle.view()`, and
  whole workbooks to and from Office files in `/io` (`fromXlsx`/`toXlsx`, and the same for docx
  and pptx).
- Session: a lean root, and the local cache at `/cache`.
- Editor: `useEditor()`, `theme`, `SlideShow`, `NewFileMenu`/`ImportButton`, any
  `FontProvider` (`fontFiles()` beside `googleFonts()`), shortcuts as commands a `keymap`
  rebinds, extension `keys`, and extension groups on a canvas's menubar. Command IDs stay
  `home.bold`.
- Embed: canvas frames under a strict CSP, `frame` over a page's remote backend, Commenting in
  documents, and tests in Firefox and WebKit.
- Dropped: `upload` (the backend's assets are where pictures go) and a dark theme. The built-ins
  still check their names in the kinds rather than run on `defineExtension`.

### To settle early

- **The licence.** Decide it before phase 6, ideally now. It decides whether publishing makes
  the embed path usable for closed apps, and changing it touches every package's headers and
  metadata.
- **The closed repository between phases.** It stays pinned to today's core until phase 6, so it
  keeps working throughout. The risk is that it drifts in the meantime. It can move once after
  phase 3 as well, since that is where its backend plugs in.
