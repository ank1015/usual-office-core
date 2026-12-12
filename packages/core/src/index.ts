// `@usual-office/core`: what every engine shares. Loading the engines' wasm, the errors they
// refuse with, the asset store, checkpoints, and the shape of an engine handle. Each engine is an
// entry of its own (`/docs`, `/sheets`, `/canvas`, `/slides`), and so are the workbook (`/book`),
// file conversion (`/io`) and links (`/links`).

export { AssetStore, namedAssets } from './assets.ts';
export { unpackCheckpoint, type CheckpointDelta, type ChunkSource } from './checkpoint.ts';
export type { AppliedPart, EngineHandle, LinkAddress, OpenOptions, PartContext } from './engine.ts';
export { CoreError } from './errors.ts';
export { ENGINES, isLoaded, load, type EngineName, type LoadOptions } from './load.ts';
