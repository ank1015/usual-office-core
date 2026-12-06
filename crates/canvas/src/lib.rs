//! The local canvas engine (decision 0035, spec/canvas). A canvas holds pages, pages hold
//! frames, and each frame is an HTML document the engine keeps as an element tree.

pub mod components;
pub mod html;
pub mod prototypes;
pub mod tokens;
