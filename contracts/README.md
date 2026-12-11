# Contracts

The public contracts of the engines, versioned with the packages (see
[the vision](../docs/vision.md#public-contracts)).

`ops/` holds a JSON Schema of each engine's operations: `docs`, `sheets`, `canvas` and `slides`.
They are generated from the Rust types, never edited by hand, and each engine's `schema` test
fails when its file no longer matches the types. After changing an operation type, write the
file again and format it:

```sh
UPDATE_SCHEMA=1 cargo test -p usual-docs --test schema   # or usual-sheets, usual-canvas, usual-slides
pnpm fix
```
