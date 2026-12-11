// The engine in Node (and so on a server, or in a Worker that can read files): `load` reads the
// same per-engine wasm modules as the browser's from their files beside this package. This entry
// is `@usual-office/core` itself; it stays for those that import it by this name.

export * from './index.ts';
export { Sheets } from './sheets.ts';
