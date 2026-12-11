//! The headless workbook runtime for servers and workers (a Cloudflare Durable Object, Node),
//! with the four built-in engines: `usual_bundle::bundle!` over them. Zero Office I/O, zero
//! editor views, zero `tsify`, zero `thread_local!` state.
//!
//! With the `json-snapshots` feature each engine also reads and writes its native JSON
//! (`mountJson`, `tabJson`); without it the module holds binary checkpoints and changes only.

#[cfg(feature = "json-snapshots")]
use usual_bundle::EngineKind as K;

#[cfg(feature = "json-snapshots")]
usual_bundle::bundle![
    K::with_json::<usual_docs::Document>(),
    K::with_json::<usual_sheets::Sheets>(),
    K::with_json::<usual_canvas::Canvas>(),
    K::with_json::<usual_slides::Deck>(),
];

#[cfg(not(feature = "json-snapshots"))]
usual_bundle::bundle![
    usual_bundle::EngineKind::of::<usual_docs::Document>(),
    usual_bundle::EngineKind::of::<usual_sheets::Sheets>(),
    usual_bundle::EngineKind::of::<usual_canvas::Canvas>(),
    usual_bundle::EngineKind::of::<usual_slides::Deck>(),
];
