//! Flows and the reads over them (CANVAS-PROTO-009 to -011).

use serde::Serialize;

use super::model::{ATTR_ACTION, ATTR_INTERACTIONS, Interaction, Overlay, Transition};

/// A frame as a flow needs it.
#[derive(Debug, Clone, PartialEq)]
pub struct FlowFrame<'a> {
    pub id: &'a str,
    pub name: &'a str,
    pub x: f64,
    pub y: f64,
    pub hidden: bool,
}

/// Where a page's flow starts: `canvas.flowStart(page)`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Canvas"))]
pub struct FlowStart {
    pub frame: String,
    /// Whether it is the page's own `flowStart`.
    pub explicit: bool,
}

/// A page's flow starts on its start frame when that frame is on the page and not hidden, else
/// on its top-left visible frame (smallest `y`, then `x`); `None` when no frame is visible.
pub fn flow_start(frames: &[FlowFrame<'_>], start: Option<&str>) -> Option<FlowStart> {
    let visible = frames.iter().filter(|f| !f.hidden);
    if let Some(start) = start
        && let Some(frame) = visible.clone().find(|f| f.id == start)
    {
        return Some(FlowStart {
            frame: frame.id.to_owned(),
            explicit: true,
        });
    }
    visible
        .min_by(|a, b| a.y.total_cmp(&b.y).then(a.x.total_cmp(&b.x)))
        .map(|f| FlowStart {
            frame: f.id.to_owned(),
            explicit: false,
        })
}

/// A page as `prototype()` takes it.
#[derive(Debug, Clone, PartialEq)]
pub struct FlowPage<'a> {
    pub id: &'a str,
    pub name: &'a str,
    pub flow_start: Option<&'a str>,
    pub frames: Vec<FlowFrame<'a>>,
}

/// An element carrying interactions, as a scan of its frame's source found it.
#[derive(Debug, Clone, PartialEq)]
pub struct ScannedElement<'a> {
    pub frame: &'a str,
    pub element: &'a str,
    /// From [`label`].
    pub label: String,
    pub interactions: Vec<Interaction>,
}

/// One page of `prototype()`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Canvas"))]
pub struct PrototypePage {
    pub id: String,
    pub name: String,
    pub start: Option<String>,
    pub explicit: bool,
}

/// One interaction of `prototype()`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Canvas"))]
#[serde(rename_all = "camelCase")]
pub struct PrototypeLink {
    pub frame: String,
    pub element: String,
    pub label: String,
    pub id: Option<String>,
    /// As `data-uo-on` writes it: `click`, `delay:900`, `key:Escape`.
    pub trigger: String,
    /// As `data-uo-action` writes it: `navigate:f2`, `back`.
    pub action: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub target: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub target_name: Option<String>,
    pub transition: Transition,
    pub duration: u32,
    /// Only the settings that differ from the defaults.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional, type = "Record<string, unknown>"))]
    pub overlay: Option<serde_json::Map<String, serde_json::Value>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub problem: Option<String>,
}

/// `canvas.prototype()`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Canvas"))]
pub struct Prototype {
    pub pages: Vec<PrototypePage>,
    pub interactions: Vec<PrototypeLink>,
}

/// `canvas.prototype()` from the pages (in page order) and the scanned elements (in frame and
/// source order).
pub fn prototype(pages: &[FlowPage<'_>], elements: &[ScannedElement<'_>]) -> Prototype {
    let frame_name = |id: &str| {
        pages
            .iter()
            .flat_map(|p| &p.frames)
            .find(|f| f.id == id)
            .map(|f| f.name.to_owned())
    };
    let pages_out = pages
        .iter()
        .map(|page| {
            let start = flow_start(&page.frames, page.flow_start);
            PrototypePage {
                id: page.id.to_owned(),
                name: page.name.to_owned(),
                explicit: start.as_ref().is_some_and(|s| s.explicit),
                start: start.map(|s| s.frame),
            }
        })
        .collect();
    let mut interactions = Vec::new();
    for element in elements {
        for i in &element.interactions {
            let target_name = i
                .target
                .as_deref()
                .filter(|_| i.action.targets_frame())
                .and_then(frame_name);
            let problem = (i.action.targets_frame() && target_name.is_none()).then(|| {
                format!(
                    "target frame {} does not exist",
                    i.target.as_deref().unwrap_or("")
                )
            });
            interactions.push(PrototypeLink {
                frame: element.frame.to_owned(),
                element: element.element.to_owned(),
                label: element.label.clone(),
                id: i.id.clone(),
                trigger: i.trigger_text(),
                action: i.action_text(),
                target: i.target.clone(),
                target_name,
                transition: i.transition,
                duration: i.duration,
                overlay: overlay_differences(i),
                problem,
            });
        }
    }
    Prototype {
        pages: pages_out,
        interactions,
    }
}

fn overlay_differences(i: &Interaction) -> Option<serde_json::Map<String, serde_json::Value>> {
    let overlay = i.overlay.filter(|_| i.action.opens_overlay())?;
    let defaults = Overlay::at(overlay.position);
    let mut map = serde_json::Map::new();
    if overlay.position != Overlay::default().position {
        map.insert("position".into(), overlay.position.as_str().into());
    }
    if overlay.offset != defaults.offset {
        map.insert(
            "offset".into(),
            serde_json::json!({ "x": overlay.offset.x, "y": overlay.offset.y }),
        );
    }
    if overlay.close_outside != defaults.close_outside {
        map.insert("closeOutside".into(), overlay.close_outside.into());
    }
    if overlay.backdrop != defaults.backdrop {
        map.insert("backdrop".into(), overlay.backdrop.into());
    }
    (!map.is_empty()).then_some(map)
}

/// An element's label in `prototype()`: `#<html id>`, else the first 40 characters of its text
/// (spaces collapsed) in quotes, else `.<first class>`, else its tag.
pub fn label(tag: &str, html_id: Option<&str>, text: &str, class: Option<&str>) -> String {
    if let Some(id) = html_id.filter(|id| !id.is_empty()) {
        return format!("#{id}");
    }
    let text: String = text
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .chars()
        .take(40)
        .collect();
    if !text.is_empty() {
        return format!("\"{text}\"");
    }
    if let Some(class) = class.and_then(|c| c.split_whitespace().next()) {
        return format!(".{class}");
    }
    tag.to_owned()
}

/// The ids of the frames an element's interactions name that `exists` says are not there, for
/// the issue `missing_target` (CANVAS-PROTO-010).
pub fn missing_targets(list: &[Interaction], exists: impl Fn(&str) -> bool) -> Vec<String> {
    let mut missing: Vec<String> = Vec::new();
    for i in list {
        if i.misses_target(&exists) {
            let target = i.target.clone().unwrap_or_default();
            if !missing.contains(&target) {
                missing.push(target);
            }
        }
    }
    missing
}

/// Copies point their frame targets at the copies (CANVAS-PROTO-010): for each interaction
/// attribute of an element (`data-uo-action`, `data-uo-interactions`) whose action names a frame
/// in `map` through `navigate:`, `overlay:` or `swap-overlay:`, the attribute's new value.
/// Targets outside the map are kept. Only actions are read: text that merely looks like one
/// (in a `scroll-to:` selector, a URL, another field) is left as it is.
pub fn remap_targets(
    attrs: &[(String, String)],
    map: impl Fn(&str) -> Option<String>,
) -> Vec<(String, String)> {
    attrs
        .iter()
        .filter_map(|(name, value)| {
            let new = match name.as_str() {
                ATTR_ACTION => remap_value(value, &map),
                ATTR_INTERACTIONS => remap_json(value, &map),
                _ => None,
            }?;
            Some((name.clone(), new))
        })
        .collect()
}

/// One action (`navigate:<frame>`, …) with its frame target in `map` rewritten, or `None` when
/// it is no frame action or its target is not in the map. Spaces around it are kept.
pub fn remap_value(value: &str, map: impl Fn(&str) -> Option<String>) -> Option<String> {
    let colon = value.find(':')?;
    let kind = value[..colon].trim();
    if !matches!(kind, "navigate" | "overlay" | "swap-overlay") {
        return None;
    }
    let rest = &value[colon + 1..];
    let target = rest.trim();
    let start = colon + 1 + (rest.len() - rest.trim_start().len());
    let new = map(target)?;
    Some(format!(
        "{}{new}{}",
        &value[..start],
        &value[start + target.len()..]
    ))
}

/// `data-uo-interactions` with the frame target of every entry's `action` in `map` rewritten,
/// the rest of the JSON byte for byte; `None` when nothing changes.
fn remap_json(json: &str, map: impl Fn(&str) -> Option<String>) -> Option<String> {
    let bytes = json.as_bytes();
    let mut out = String::new();
    let mut copied = 0;
    // The last string read, while it may still be a key (until the next `:` or value).
    let mut key: Option<String> = None;
    let mut after_colon = false;
    // Object nesting: only an entry's own `action` (depth 1), not one in a nested object.
    let mut depth = 0usize;
    let mut at = 0;
    while at < bytes.len() {
        match bytes[at] {
            b'"' => {
                let start = at;
                at += 1;
                while at < bytes.len() && bytes[at] != b'"' {
                    at += if bytes[at] == b'\\' { 2 } else { 1 };
                }
                let end = (at + 1).min(bytes.len());
                let literal = &json[start..end];
                at = end;
                if after_colon {
                    if depth == 1
                        && key.as_deref() == Some("action")
                        && let Ok(action) = serde_json::from_str::<String>(literal)
                        && let Some(new) = remap_value(&action, &map)
                        && let Ok(written) = serde_json::to_string(&new)
                    {
                        out.push_str(&json[copied..start]);
                        out.push_str(&written);
                        copied = end;
                    }
                    after_colon = false;
                    key = None;
                } else {
                    key = serde_json::from_str::<String>(literal).ok();
                }
                continue;
            }
            b':' => after_colon = true,
            b'{' => {
                depth += 1;
                after_colon = false;
            }
            b'[' => after_colon = false,
            b'}' => depth = depth.saturating_sub(1),
            b',' => {
                after_colon = false;
                key = None;
            }
            _ => {}
        }
        at += 1;
    }
    if copied == 0 {
        return None;
    }
    out.push_str(&json[copied..]);
    Some(out)
}
