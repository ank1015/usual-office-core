//! Interactions: their parts, how frame HTML writes them, and the one parser that reads them
//! (CANVAS-PROTO-001 to -007).

use serde::{Deserialize, Serialize};
use serde_json::Value;

/// An element holds at most this many interactions; entries past it are not read.
pub const MAX_INTERACTIONS: usize = 20;
/// The longest `delay:` in ms.
pub const MAX_DELAY: u32 = 600_000;
/// The default transition duration in ms.
pub const DEFAULT_DURATION: u32 = 300;
/// The longest transition duration in ms.
pub const MAX_DURATION: u32 = 5000;
/// The largest overlay offset either way, in design px.
pub const MAX_OFFSET: i32 = 10_000;

/// `data-uo-on`.
pub const ATTR_ON: &str = "data-uo-on";
/// `data-uo-action`.
pub const ATTR_ACTION: &str = "data-uo-action";
/// `data-uo-transition`.
pub const ATTR_TRANSITION: &str = "data-uo-transition";
/// `data-uo-duration`.
pub const ATTR_DURATION: &str = "data-uo-duration";
/// `data-uo-overlay-position`.
pub const ATTR_POSITION: &str = "data-uo-overlay-position";
/// `data-uo-overlay-offset`.
pub const ATTR_OFFSET: &str = "data-uo-overlay-offset";
/// `data-uo-overlay-close-outside`.
pub const ATTR_CLOSE_OUTSIDE: &str = "data-uo-overlay-close-outside";
/// `data-uo-overlay-backdrop`.
pub const ATTR_BACKDROP: &str = "data-uo-overlay-backdrop";
/// `data-uo-interaction-id`.
pub const ATTR_ID: &str = "data-uo-interaction-id";
/// `data-uo-interactions`.
pub const ATTR_INTERACTIONS: &str = "data-uo-interactions";

/// Every attribute that holds interactions, in the order the canonical form writes them.
pub const ATTRIBUTES: [&str; 10] = [
    ATTR_ON,
    ATTR_ACTION,
    ATTR_TRANSITION,
    ATTR_DURATION,
    ATTR_POSITION,
    ATTR_OFFSET,
    ATTR_CLOSE_OUTSIDE,
    ATTR_BACKDROP,
    ATTR_ID,
    ATTR_INTERACTIONS,
];

/// What fires an interaction (CANVAS-PROTO-002). `delay` and `key` carry their value beside it.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Canvas"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "kebab-case")]
pub enum Trigger {
    Click,
    Hover,
    Press,
    Delay,
    Key,
}

/// What an interaction does (CANVAS-PROTO-003).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Canvas"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "kebab-case")]
pub enum Action {
    Navigate,
    Back,
    Overlay,
    SwapOverlay,
    CloseOverlay,
    ScrollTo,
    Url,
}

impl Action {
    /// Its name as `data-uo-action` writes it.
    pub fn as_str(self) -> &'static str {
        match self {
            Action::Navigate => "navigate",
            Action::Back => "back",
            Action::Overlay => "overlay",
            Action::SwapOverlay => "swap-overlay",
            Action::CloseOverlay => "close-overlay",
            Action::ScrollTo => "scroll-to",
            Action::Url => "url",
        }
    }

    /// Does it open a frame as an overlay?
    pub fn opens_overlay(self) -> bool {
        matches!(self, Action::Overlay | Action::SwapOverlay)
    }

    /// Does its target name a frame?
    pub fn targets_frame(self) -> bool {
        matches!(
            self,
            Action::Navigate | Action::Overlay | Action::SwapOverlay
        )
    }

    /// Does it take a target at all?
    pub fn has_target(self) -> bool {
        !matches!(self, Action::Back | Action::CloseOverlay)
    }
}

/// How the screen changes (CANVAS-PROTO-004).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Canvas"))]
#[serde(rename_all = "kebab-case")]
pub enum Transition {
    #[default]
    Instant,
    Dissolve,
    SlideLeft,
    SlideRight,
    SlideUp,
    SlideDown,
    PushLeft,
    PushRight,
}

impl Transition {
    const ALL: [Transition; 8] = [
        Transition::Instant,
        Transition::Dissolve,
        Transition::SlideLeft,
        Transition::SlideRight,
        Transition::SlideUp,
        Transition::SlideDown,
        Transition::PushLeft,
        Transition::PushRight,
    ];

    /// Its name.
    pub fn as_str(self) -> &'static str {
        match self {
            Transition::Instant => "instant",
            Transition::Dissolve => "dissolve",
            Transition::SlideLeft => "slide-left",
            Transition::SlideRight => "slide-right",
            Transition::SlideUp => "slide-up",
            Transition::SlideDown => "slide-down",
            Transition::PushLeft => "push-left",
            Transition::PushRight => "push-right",
        }
    }

    /// The transition with this name.
    pub fn named(name: &str) -> Option<Self> {
        Self::ALL.into_iter().find(|t| t.as_str() == name)
    }
}

/// Where an overlay opens (CANVAS-PROTO-005).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Canvas"))]
#[serde(rename_all = "kebab-case")]
pub enum Position {
    #[default]
    Center,
    TopLeft,
    TopCenter,
    TopRight,
    BottomLeft,
    BottomCenter,
    BottomRight,
    Anchor,
}

impl Position {
    const ALL: [Position; 8] = [
        Position::Center,
        Position::TopLeft,
        Position::TopCenter,
        Position::TopRight,
        Position::BottomLeft,
        Position::BottomCenter,
        Position::BottomRight,
        Position::Anchor,
    ];

    /// Its name.
    pub fn as_str(self) -> &'static str {
        match self {
            Position::Center => "center",
            Position::TopLeft => "top-left",
            Position::TopCenter => "top-center",
            Position::TopRight => "top-right",
            Position::BottomLeft => "bottom-left",
            Position::BottomCenter => "bottom-center",
            Position::BottomRight => "bottom-right",
            Position::Anchor => "anchor",
        }
    }

    /// The position with this name.
    pub fn named(name: &str) -> Option<Self> {
        Self::ALL.into_iter().find(|p| p.as_str() == name)
    }

    /// The backdrop an overlay here has unless it says otherwise: only a centred one has one.
    pub fn default_backdrop(self) -> bool {
        self == Position::Center
    }
}

/// An overlay's offset from its trigger's top-left, in design px.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Canvas"))]
pub struct Offset {
    pub x: i32,
    pub y: i32,
}

/// How an overlay opens, always resolved for `overlay` and `swap-overlay`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Canvas"))]
#[serde(rename_all = "camelCase")]
pub struct Overlay {
    pub position: Position,
    pub offset: Offset,
    pub close_outside: bool,
    pub backdrop: bool,
}

impl Default for Overlay {
    fn default() -> Self {
        Overlay::at(Position::Center)
    }
}

impl Overlay {
    /// The defaults at a position.
    pub fn at(position: Position) -> Self {
        Overlay {
            position,
            offset: Offset::default(),
            close_outside: true,
            backdrop: position.default_backdrop(),
        }
    }
}

/// One interaction as reads return it (CANVAS-PROTO-006).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Canvas"))]
#[serde(rename_all = "camelCase")]
pub struct Interaction {
    /// Its id, or `null` for one written without an id (addressed by its index).
    pub id: Option<String>,
    pub trigger: Trigger,
    /// For `delay`: ms after the screen is shown.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub delay: Option<u32>,
    /// For `key`: the `KeyboardEvent.key` (`" "` for the space bar).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub key: Option<String>,
    pub action: Action,
    /// A frame id, a CSS selector or an http(s) URL, as the action takes.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub target: Option<String>,
    pub transition: Transition,
    pub duration: u32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub overlay: Option<Overlay>,
}

impl Interaction {
    /// The trigger as `data-uo-on` writes it.
    pub fn trigger_text(&self) -> String {
        match self.trigger {
            Trigger::Click => "click".into(),
            Trigger::Hover => "hover".into(),
            Trigger::Press => "press".into(),
            Trigger::Delay => format!("delay:{}", self.delay.unwrap_or(0)),
            Trigger::Key => match self.key.as_deref() {
                Some(" ") => "key:Space".into(),
                key => format!("key:{}", key.unwrap_or("")),
            },
        }
    }

    /// The action as `data-uo-action` writes it.
    pub fn action_text(&self) -> String {
        if self.action.has_target() {
            format!(
                "{}:{}",
                self.action.as_str(),
                self.target.as_deref().unwrap_or("")
            )
        } else {
            self.action.as_str().into()
        }
    }

    /// The overlay settings that differ from the defaults, in attribute form: position, offset
    /// `x,y`, close-outside `false`, backdrop `true`/`false`.
    pub fn overlay_values(&self) -> [Option<String>; 4] {
        let Some(o) = self.overlay.filter(|_| self.action.opens_overlay()) else {
            return [None, None, None, None];
        };
        [
            (o.position != Position::Center).then(|| o.position.as_str().to_owned()),
            (o.position == Position::Anchor && (o.offset.x != 0 || o.offset.y != 0))
                .then(|| format!("{},{}", o.offset.x, o.offset.y)),
            (!o.close_outside).then(|| "false".to_owned()),
            (o.backdrop != o.position.default_backdrop()).then(|| o.backdrop.to_string()),
        ]
    }

    /// Does this interaction name a frame that `exists` says is not there? Such a target is kept
    /// as written; reads flag it and the player does nothing for it (CANVAS-PROTO-010).
    pub fn misses_target(&self, exists: impl Fn(&str) -> bool) -> bool {
        self.action.targets_frame() && self.target.as_deref().is_some_and(|t| !exists(t))
    }
}

/// Is this a caller id: 1–64 characters of `A–Z a–z 0–9 _ -`?
pub fn is_id(value: &str) -> bool {
    (1..=64).contains(&value.len())
        && value
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
}

/// Is this an `http` or `https` URL a prototype may open: at most 2000 characters, a host, no
/// spaces or control characters?
pub fn is_web_url(value: &str) -> bool {
    if value.is_empty() || value.chars().count() > 2000 {
        return false;
    }
    let lower = value.get(..8).unwrap_or(value).to_ascii_lowercase();
    let rest = if lower.starts_with("https://") {
        &value[8..]
    } else if lower.starts_with("http://") {
        &value[7..]
    } else {
        return false;
    };
    let host_end = rest.find(['/', '?', '#']).unwrap_or(rest.len());
    let host = &rest[..host_end];
    let host = host.rsplit_once('@').map_or(host, |(_, h)| h);
    !host.is_empty()
        && !host.starts_with(':')
        && !value
            .chars()
            .any(|c| c.is_whitespace() || c.is_control() || c == '\\')
}

/// A value as the parser reads it: a string trimmed, or a number as its text.
fn text(value: &Value) -> Option<String> {
    match value {
        Value::String(s) => Some(s.trim().to_owned()),
        Value::Number(n) => Some(n.to_string()),
        _ => None,
    }
}

/// A flag: `true`/`false`, the strings `"true"` and `"false"`, or `""` (a bare attribute) as
/// `true`.
fn flag(value: &Value) -> Option<bool> {
    match value {
        Value::Bool(b) => Some(*b),
        _ => match text(value)?.as_str() {
            "" | "true" => Some(true),
            "false" => Some(false),
            _ => None,
        },
    }
}

/// A coordinate: a number, or a string holding one, clamped to ±10000 and rounded as JavaScript
/// rounds.
fn coordinate(value: &Value) -> Option<i32> {
    let n = match value {
        Value::Number(n) => n.as_f64()?,
        Value::String(s) if !s.trim().is_empty() => s.trim().parse::<f64>().ok()?,
        _ => return None,
    };
    if !n.is_finite() {
        return None;
    }
    let clamped = n.clamp(-f64::from(MAX_OFFSET), f64::from(MAX_OFFSET));
    #[allow(clippy::cast_possible_truncation)]
    Some((clamped + 0.5).floor() as i32)
}

/// `"x,y"`, `[x, y]` or `{ "x": 0, "y": 40 }`.
pub(crate) fn offset_of(value: &Value) -> Option<Offset> {
    let pair: Vec<Value> = match value {
        Value::Array(items) => items.clone(),
        Value::Object(map) => vec![
            map.get("x").cloned().unwrap_or(Value::Null),
            map.get("y").cloned().unwrap_or(Value::Null),
        ],
        Value::String(s) => s.split(',').map(|p| Value::String(p.into())).collect(),
        _ => return None,
    };
    if pair.len() != 2 {
        return None;
    }
    Some(Offset {
        x: coordinate(&pair[0])?,
        y: coordinate(&pair[1])?,
    })
}

/// The raw settings of one entry, attribute or JSON form alike.
#[derive(Debug, Default)]
pub(crate) struct Raw {
    pub id: Option<Value>,
    pub on: Option<Value>,
    pub action: Option<Value>,
    pub transition: Option<Value>,
    pub duration: Option<Value>,
    pub position: Option<Value>,
    pub offset: Option<Value>,
    pub close_outside: Option<Value>,
    pub backdrop: Option<Value>,
}

/// Is this a frame id as an action names it: `[A-Za-z0-9_-]{1,64}`?
fn is_frame_ref(value: &str) -> bool {
    is_id(value)
}

/// Reads one entry, or `None` when it cannot be used (CANVAS-PROTO-006).
#[allow(clippy::too_many_lines, clippy::question_mark)] // one rule after another, as the spec lists them
pub(crate) fn read_one(raw: &Raw) -> Option<Interaction> {
    let trigger = text(raw.on.as_ref()?)?;
    let action = text(raw.action.as_ref()?)?;
    if trigger.is_empty() || action.is_empty() {
        return None;
    }
    let mut out = Interaction {
        id: None,
        trigger: Trigger::Click,
        delay: None,
        key: None,
        action: Action::Back,
        target: None,
        transition: Transition::Instant,
        duration: DEFAULT_DURATION,
        overlay: None,
    };
    match trigger.as_str() {
        "click" => out.trigger = Trigger::Click,
        "hover" => out.trigger = Trigger::Hover,
        "press" => out.trigger = Trigger::Press,
        _ => {
            if let Some(ms) = trigger.strip_prefix("delay:") {
                if ms.is_empty() || ms.len() > 7 || !ms.bytes().all(|b| b.is_ascii_digit()) {
                    return None;
                }
                out.trigger = Trigger::Delay;
                out.delay = Some(ms.parse::<u32>().ok()?.min(MAX_DELAY));
            } else if let Some(key) = trigger.strip_prefix("key:") {
                let count = key.chars().count();
                if count == 0 || count > 32 || key.contains(['\n', '\r']) {
                    return None;
                }
                out.trigger = Trigger::Key;
                out.key = Some(if key == "Space" {
                    " ".into()
                } else {
                    key.into()
                });
            } else {
                return None;
            }
        }
    }
    match action.as_str() {
        "back" => out.action = Action::Back,
        "close-overlay" => out.action = Action::CloseOverlay,
        _ => {
            let (name, target) = action.split_once(':')?;
            match name {
                "navigate" | "overlay" | "swap-overlay" => {
                    if !is_frame_ref(target) {
                        return None;
                    }
                    out.action = match name {
                        "navigate" => Action::Navigate,
                        "overlay" => Action::Overlay,
                        _ => Action::SwapOverlay,
                    };
                    out.target = Some(target.into());
                }
                "scroll-to" => {
                    let count = target.chars().count();
                    let selector = target.trim();
                    if count == 0
                        || count > 300
                        || selector.is_empty()
                        || target.contains(['\n', '\r'])
                    {
                        return None;
                    }
                    out.action = Action::ScrollTo;
                    out.target = Some(selector.into());
                }
                "url" => {
                    // spec: the URL is kept as written (trimmed), not normalized as a browser's
                    // URL parser would; it is checked to be http or https with a host.
                    let url = target.trim();
                    if target.chars().count() > 2000 || !is_web_url(url) {
                        return None;
                    }
                    out.action = Action::Url;
                    out.target = Some(url.into());
                }
                _ => return None,
            }
        }
    }
    if let Some(t) = raw.transition.as_ref().and_then(text)
        && let Some(t) = Transition::named(&t)
    {
        out.transition = t;
    }
    if let Some(d) = raw.duration.as_ref().and_then(text)
        && !d.is_empty()
        && d.len() <= 7
        && d.bytes().all(|b| b.is_ascii_digit())
    {
        out.duration = d
            .parse::<u32>()
            .unwrap_or(DEFAULT_DURATION)
            .min(MAX_DURATION);
    }
    if out.action.opens_overlay() {
        let position = raw
            .position
            .as_ref()
            .and_then(text)
            .and_then(|p| Position::named(&p))
            .unwrap_or_default();
        let mut overlay = Overlay::at(position);
        if position == Position::Anchor
            && let Some(offset) = raw.offset.as_ref().and_then(offset_of)
        {
            overlay.offset = offset;
        }
        if let Some(close) = raw.close_outside.as_ref().and_then(flag) {
            overlay.close_outside = close;
        }
        if let Some(backdrop) = raw.backdrop.as_ref().and_then(flag) {
            overlay.backdrop = backdrop;
        }
        out.overlay = Some(overlay);
    }
    if let Some(id) = raw.id.as_ref().and_then(text)
        && is_id(&id)
    {
        out.id = Some(id);
    }
    Some(out)
}

/// An element's interactions, read from its attributes (`get` gives an attribute's value):
/// the attribute form first, then the entries of `data-uo-interactions`, at most 20. Entries it
/// cannot use are dropped, never repaired. An id that is not an id, or that an earlier entry
/// already has, reads as `null`.
pub fn parse_interactions<'a>(get: impl Fn(&str) -> Option<&'a str>) -> Vec<Interaction> {
    let string = |name: &str| get(name).map(|v| Value::String(v.to_owned()));
    let mut list = Vec::new();
    if get(ATTR_ON).is_some() || get(ATTR_ACTION).is_some() {
        let raw = Raw {
            id: string(ATTR_ID),
            on: string(ATTR_ON),
            action: string(ATTR_ACTION),
            transition: string(ATTR_TRANSITION),
            duration: string(ATTR_DURATION),
            position: string(ATTR_POSITION),
            offset: string(ATTR_OFFSET),
            close_outside: string(ATTR_CLOSE_OUTSIDE),
            backdrop: string(ATTR_BACKDROP),
        };
        list.extend(read_one(&raw));
    }
    if let Some(json) = get(ATTR_INTERACTIONS) {
        let entries = match serde_json::from_str::<Value>(json) {
            Ok(Value::Array(items)) => items,
            Ok(item @ Value::Object(_)) => vec![item],
            _ => Vec::new(),
        };
        for entry in entries {
            if list.len() >= MAX_INTERACTIONS {
                break;
            }
            let Value::Object(map) = entry else { continue };
            let field = |name: &str| map.get(name).cloned();
            let raw = Raw {
                id: field("id"),
                on: field("on"),
                action: field("action"),
                transition: field("transition"),
                duration: field("duration"),
                position: field("position"),
                offset: field("offset"),
                close_outside: field("closeOutside"),
                backdrop: field("backdrop"),
            };
            list.extend(read_one(&raw));
        }
    }
    let mut seen: Vec<String> = Vec::new();
    for interaction in &mut list {
        if let Some(id) = &interaction.id {
            if seen.contains(id) {
                interaction.id = None;
            } else {
                seen.push(id.clone());
            }
        }
    }
    list
}

/// [`parse_interactions`] over a list of `(name, value)` attributes.
pub fn parse_attributes(attrs: &[(String, String)]) -> Vec<Interaction> {
    parse_interactions(|name| {
        attrs
            .iter()
            .find(|(n, _)| n == name)
            .map(|(_, v)| v.as_str())
    })
}

/// The canonical form of a list (CANVAS-PROTO-007): every interaction attribute with the value
/// to write, `None` for one to remove. One interaction is written in attribute form, defaults
/// left out; two or more as `data-uo-interactions`; none removes them all.
pub fn canonical_attributes(list: &[Interaction]) -> Vec<(&'static str, Option<String>)> {
    let mut out: Vec<(&'static str, Option<String>)> =
        ATTRIBUTES.iter().map(|&name| (name, None)).collect();
    let mut set = |name: &str, value: Option<String>| {
        if let Some(slot) = out.iter_mut().find(|(n, _)| *n == name) {
            slot.1 = value;
        }
    };
    match list {
        [] => {}
        [only] => {
            let [position, offset, close, backdrop] = only.overlay_values();
            set(ATTR_ON, Some(only.trigger_text()));
            set(ATTR_ACTION, Some(only.action_text()));
            set(
                ATTR_TRANSITION,
                (only.transition != Transition::Instant).then(|| only.transition.as_str().into()),
            );
            set(
                ATTR_DURATION,
                (only.duration != DEFAULT_DURATION).then(|| only.duration.to_string()),
            );
            set(ATTR_POSITION, position);
            set(ATTR_OFFSET, offset);
            set(ATTR_CLOSE_OUTSIDE, close);
            set(ATTR_BACKDROP, backdrop);
            set(ATTR_ID, only.id.clone());
        }
        _ => set(ATTR_INTERACTIONS, Some(interactions_json(list))),
    }
    out
}

/// The JSON form of a list, keys in the spec's order, defaults left out.
pub fn interactions_json(list: &[Interaction]) -> String {
    let quote = |s: &str| serde_json::to_string(s).unwrap_or_default();
    let entries: Vec<String> = list
        .iter()
        .map(|i| {
            let mut fields: Vec<String> = Vec::new();
            if let Some(id) = &i.id {
                fields.push(format!("\"id\":{}", quote(id)));
            }
            fields.push(format!("\"on\":{}", quote(&i.trigger_text())));
            fields.push(format!("\"action\":{}", quote(&i.action_text())));
            if i.transition != Transition::Instant {
                fields.push(format!("\"transition\":\"{}\"", i.transition.as_str()));
            }
            if i.duration != DEFAULT_DURATION {
                fields.push(format!("\"duration\":{}", i.duration));
            }
            let [position, offset, close, backdrop] = i.overlay_values();
            if let Some(p) = position {
                fields.push(format!("\"position\":\"{p}\""));
            }
            if let Some(o) = offset {
                fields.push(format!("\"offset\":\"{o}\""));
            }
            if close.is_some() {
                fields.push("\"closeOutside\":false".into());
            }
            if let Some(b) = backdrop {
                fields.push(format!("\"backdrop\":{b}"));
            }
            format!("{{{}}}", fields.join(","))
        })
        .collect();
    format!("[{}]", entries.join(","))
}
