//! Consolidated integration test suite for `usual-docs` (compiled as a single binary).

#[path = "suite/assets.rs"]
mod assets;
#[path = "suite/data_links.rs"]
mod data_links;
#[path = "suite/docs.rs"]
mod docs;
#[path = "suite/docx.rs"]
mod docx;
#[path = "suite/perf_golden.rs"]
mod perf_golden;
#[path = "suite/random_edits.rs"]
mod random_edits;
#[path = "suite/view_patch.rs"]
mod view_patch;
#[path = "../examples/perf/workloads.rs"]
mod workloads;
