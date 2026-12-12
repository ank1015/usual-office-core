# The embed

`@usual-office/embed` puts the editor on any page in three ways, all with the same options and
the same handle. The types are in `packages/embed/src/options.ts` and `protocol.ts`.
`examples/embed-script` has a page for each way.

| Way                                   | Where the editor runs                                                                | What crosses                                                                          |
| ------------------------------------- | ------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------- |
| `UsualOffice.mount(element, options)` | In the page, under `element`; its styles join the page's.                            | Everything, functions included.                                                       |
| `<usual-office-workbook>`             | In the page, in the element's Shadow DOM: page styles and editor styles do not meet. | Attributes, the `file` and `extensions` properties, and DOM events.                   |
| `UsualOffice.frame(element, options)` | In an iframe of `frame.html`, served from where the embed's files are.               | Values that can be cloned, and a remote backend's calls: no extensions, no callbacks. |

## The script and its files

`embed.js` is the only file a page names. It loads the rest from the folder it was loaded from,
or from `assetsUrl` when one is given: `embed.css`, `frame.html`, the `chunks/` and the
`assets/` (wasm, workers, fonts). The page's origin, or one the page's policy allows, serves
that folder as it is. The folder is the package's `dist/`.

Under a strict Content Security Policy the page needs only what the editor does:

```
script-src 'self' 'wasm-unsafe-eval'; style-src 'self'; worker-src 'self' blob:;
img-src 'self' blob: data:; font-src 'self' data:; connect-src 'self' blob: data:
```

with `'self'` standing for wherever the files are served (`frame-src` too, for `frame`). The
editor uses no inline script and no inline `<style>`; it sets styles through the CSSOM, which
the policy allows. `'wasm-unsafe-eval'` is for the engines, which are WebAssembly; `data:` and
`blob:` pictures are the editor's cursors and backgrounds and a canvas's assets.

A canvas tab's frames are sandboxed iframes (`allow-scripts`, an origin of their own) whose
`srcdoc` takes the page's policy. The scripts they run are files of the embed's
(`assets/canvas-runtime-*.js`, and `canvas-player-*.js` and `canvas-export-*.js` for Present and
exports), loaded with `<script src>`, so `script-src 'self'` runs them. A
canvas tab also needs `'unsafe-inline'` in `style-src`:

```
script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; ...
```

because a design's styles are inline (`<style>` and `style` attributes) and the frame has the
page's policy. Without it the frames run and edit, unstyled. Inline styles run no code, and the
page's scripts stay `'self'` alone. A design's own inline scripts run only where the page's
`script-src` allows inline scripts: under a strict policy they do not, and the design is shown
and edited without them.

## Options

| Option                    | What it is                                                                                                                                                                                                                                                                                                                   |
| ------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `file`                    | A `.docx`, `.xlsx`, `.pptx` or `.uoffice` to open, as bytes, a `Blob` or a URL to fetch. It becomes a new workbook in `storage`. With neither `file` nor `book`, a blank document.                                                                                                                                           |
| `name`                    | The file's name, for its kind when `file` is bytes.                                                                                                                                                                                                                                                                          |
| `book`                    | A workbook already in `storage`, by ID, to open instead.                                                                                                                                                                                                                                                                     |
| `storage`                 | `'memory'` (the default: kept in the page's memory, gone when it closes), `'indexeddb'` (kept on the device), or `{ remote }`, a `RemoteBackend` (`backend.md`) with a copy on the device. One page keeps one storage: the first editor's. Across `frame` the page keeps `{ remote }` itself and the frame calls it (below). |
| `author`                  | `{ id?, name }`. Without an ID, one is kept on the device.                                                                                                                                                                                                                                                                   |
| `assetsUrl`               | Where the embed's files are served. Default: beside `embed.js`.                                                                                                                                                                                                                                                              |
| `mode`                    | `'edit' \| 'suggest' \| 'comment' \| 'view'`.                                                                                                                                                                                                                                                                                |
| `chrome`                  | Which parts of the editor are shown (`extensions.md`).                                                                                                                                                                                                                                                                       |
| `extensions`              | Extensions (`extensions.md`). Not across `frame`.                                                                                                                                                                                                                                                                            |
| `keymap`                  | Keys for commands, over the editor's own (`extensions.md`, "Keyboard shortcuts"). Plain data: crosses to `frame`.                                                                                                                                                                                                            |
| `onChange`, `onSelection` | Told of changes to the workbook (`{ own, parts }`) and the selection (`presence.schema.json`'s `Selected`).                                                                                                                                                                                                                  |

## The handle

Every call is asynchronous, so the same code drives an editor in the page or in an iframe.

```ts
type EmbedEditor = {
  ready: Promise<{ book: string; tab: string }>; // once its tab is shown and its commands run; or rejects with why it could not open
  export(format: 'uoffice' | 'docx' | 'xlsx'): Promise<Blob>;
  run(command: string): Promise<boolean>; // whether there was a command to run
  commands(): Promise<CommandInfo[]>;
  selection(): Promise<Selected | undefined>;
  focus(): void;
  on(event: 'change' | 'selection', listener): () => void;
  destroy(): void;
};
```

## The element

`<usual-office-workbook>` takes these attributes: `src` (a URL, as `file`), `name`, `book`,
`storage` (`memory` or `indexeddb`), `mode`, `ribbon` (`full`, `collapsed` or `none`), `header`,
`tab-bar`, `file-menu` and `status-bar` (each shown unless `"false"`), `author-id`,
`author-name` and `assets-url`. Its `file` and `extensions` properties take what attributes
cannot, and its `editor` property is the handle. It fires `ready` (the `{ book, tab }` as
`detail`), `error`, `change` and `selection`. Changing an attribute opens the editor again.

## The frame's messages

`frame` makes an iframe of `frame.html`. The page in it posts `{ usualOffice: 'hello' }` to its
parent. The parent, after checking that the message came from that iframe's window and the
expected origin, answers `{ usualOffice: 'open', options }` with a `MessagePort` transferred
beside it. The frame takes `open` only from its parent. Everything after goes over the port, so
no other window can join in.

Over the port, to the frame: `{ id, method, args }`, where `method` is `export`, `run`,
`commands`, `selection` or `focus`. From the frame:

| Message            | When                                   |
| ------------------ | -------------------------------------- |
| `{ opened }`       | The workbook is open: `{ book, tab }`. |
| `{ failed }`       | It could not open: why, as a string.   |
| `{ id, value }`    | A call's answer.                       |
| `{ id, error }`    | A call failed.                         |
| `{ event, value }` | A `change` or `selection`.             |

With `storage: 'memory'` or `'indexeddb'` a frame keeps its workbook in its own origin.

With `storage: { remote }` the page keeps its `RemoteBackend`, and the frame's editor keeps a
copy of each workbook in the frame's origin (`withLocalCache`, as `mount` does) that commits
to and follows the page's backend. `open` then carries `options.storage` as `{ remote: has }`,
the optional members the backend has (`opened`, `watch`, `size`), and a second `MessagePort`
for the backend's calls (`packages/embed/src/remotePort.ts`):

| To the page                                  | What it does                                                                                                                                                                                     |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `{ id, call, args }`                         | A backend's `list`, `create`, `delete`, `opened` or `size`.                                                                                                                                      |
| `{ id, call: 'log', log, args: [workbook] }` | Opens the backend's log of a workbook as `log`, a number the frame chose; answers which of the log's optional members it has (`accepted`, `fold`, `foldCheckpoints`, `versions`, `saveVersion`). |
| `{ id, call, log, args }`                    | That log's `open`, `content`, `commit`, `changesAfter`, `snapshot`, `seed`, `assets.put`, `assets.get`, `assets.has`, or an optional member it has.                                              |
| `{ id, call: 'follow', log, subscription }`  | Follows the log: the page sends `{ subscription, value }` with each call's accepted changes.                                                                                                     |
| `{ id, call: 'watch', subscription }`        | Watches the backend: `{ subscription }` each time its list may have changed.                                                                                                                     |
| `{ call: 'stop', subscription }`             | Stops a subscription. No answer.                                                                                                                                                                 |
| `{ id, call: 'dispose', log }`               | Disposes the log.                                                                                                                                                                                |

Each call is answered `{ id, value }` or `{ id, error: { name, message } }`, an error the frame
throws again. Values are cloned, bytes and checkpoints included. Taking the editor out of the
page (`destroy`) disposes the logs the frame opened and stops what it followed.
