# crates/docs

Keep the engine deterministic and independent of the browser. Define operations in `src/op.rs`. Apply them through `Document::apply` and return the operations that restore the exact prior document and comments. Use stable paragraph and object IDs and UTF-16 offsets. Document structures and Word interchange live in `src/doc/`. Run `cargo test -p usual-docs` and workspace Clippy.
