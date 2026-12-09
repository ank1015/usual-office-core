//! Consolidated integration test suite for `usual-sheets` (compiled as a single binary).

#[path = "suite/changes.rs"]
mod changes;
#[path = "suite/common.rs"]
mod common;
#[path = "suite/data_links.rs"]
mod data_links;
#[path = "suite/file.rs"]
mod file;
#[path = "suite/formulas.rs"]
mod formulas;
#[path = "suite/history.rs"]
mod history;
#[path = "suite/printing.rs"]
mod printing;
#[path = "suite/protection.rs"]
mod protection;
#[path = "suite/reverse.rs"]
mod reverse;
#[path = "suite/workbook.rs"]
mod workbook;
