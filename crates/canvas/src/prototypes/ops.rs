//! Interaction and flow-start operations (CANVAS-PROTO-008, -009), as functions that compute
//! the attributes to write on an element from the attributes it has.

use std::collections::BTreeMap;
use std::fmt;

use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::model::{
    ATTRIBUTES, Action, DEFAULT_DURATION, Interaction, MAX_DELAY, MAX_DURATION, MAX_INTERACTIONS,
    Offset, Overlay, Position, Transition, Trigger, canonical_attributes, is_id, is_web_url,
    offset_of, parse_attributes,
};

/// The kind of refusal (README codes).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Code {
    NotFound,
    InvalidValue,
    Locked,
    TooLarge,
}

/// A refused prototype operation. A refused operation changes nothing.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Error {
    pub code: Code,
    pub message: String,
}

impl Error {
    pub(crate) fn new(code: Code, message: impl Into<String>) -> Self {
        Self {
            code,
            message: message.into(),
        }
    }

    fn invalid(message: impl Into<String>) -> Self {
        Self::new(Code::InvalidValue, message)
    }

    /// `not_found`, `invalid_value`, `locked` or `too_large`.
    pub fn code(&self) -> &'static str {
        match self.code {
            Code::NotFound => "not_found",
            Code::InvalidValue => "invalid_value",
            Code::Locked => "locked",
            Code::TooLarge => "too_large",
        }
    }

    /// What was wrong.
    pub fn message(&self) -> &str {
        &self.message
    }
}

impl fmt::Display for Error {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{}: {}", self.code(), self.message)
    }
}

impl std::error::Error for Error {}

/// An overlay's settings as an operation gives them; a field left out takes its default (or, in
/// `changeInteraction`, stays as it was).
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Canvas"))]
#[serde(rename_all = "camelCase")]
pub struct OverlayInput {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub position: Option<String>,
    /// `{ x, y }`, `[x, y]` or `"x,y"`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(
        feature = "tsify",
        tsify(
            optional,
            type = "{ x: number, y: number } | [number, number] | string"
        )
    )]
    pub offset: Option<Value>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub close_outside: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub backdrop: Option<bool>,
}

/// An interaction as an operation gives it (CANVAS-PROTO-008).
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Canvas"))]
#[serde(rename_all = "camelCase")]
pub struct InteractionInput {
    /// The interaction's id; `null` writes one without an id, as reads give it back.
    #[serde(default)]
    pub id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub trigger: Option<Trigger>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub delay: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub key: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub action: Option<Action>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub target: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub transition: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub duration: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub overlay: Option<OverlayInput>,
}

impl From<&Interaction> for InteractionInput {
    fn from(i: &Interaction) -> Self {
        InteractionInput {
            id: i.id.clone(),
            trigger: Some(i.trigger),
            delay: i.delay.map(f64::from),
            key: i.key.clone(),
            action: Some(i.action),
            target: i.target.clone(),
            transition: Some(i.transition.as_str().into()),
            duration: Some(f64::from(i.duration)),
            overlay: i.overlay.map(|o| OverlayInput {
                position: Some(o.position.as_str().into()),
                offset: Some(serde_json::json!({ "x": o.offset.x, "y": o.offset.y })),
                close_outside: Some(o.close_outside),
                backdrop: Some(o.backdrop),
            }),
        }
    }
}

/// An interaction named by its id or by its index on the element.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Canvas"))]
#[serde(untagged)]
pub enum At {
    Id { id: String },
    Index { index: usize },
}

const NO_AT: &str = "data did not match any variant of untagged enum At";

fn at_of(id: Option<serde_json::Value>, index: Option<serde_json::Value>) -> Option<At> {
    if let Some(serde_json::Value::String(id)) = id {
        return Some(At::Id { id });
    }
    index
        .and_then(|v| serde_json::from_value::<usize>(v).ok())
        .map(|index| At::Index { index })
}

impl<'de> Deserialize<'de> for At {
    fn deserialize<D: serde::Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        struct V;
        impl<'de> serde::de::Visitor<'de> for V {
            type Value = At;
            fn expecting(&self, f: &mut fmt::Formatter) -> fmt::Result {
                f.write_str("{ id } or { index }")
            }
            // As the untagged enum this replaces read them: `{ id }` if its id is a string,
            // else `{ index }`; the array forms too; else one message for any other shape.
            fn visit_map<A: serde::de::MapAccess<'de>>(self, mut map: A) -> Result<At, A::Error> {
                let mut id: Option<serde_json::Value> = None;
                let mut index: Option<serde_json::Value> = None;
                while let Some(k) = map.next_key::<std::borrow::Cow<'de, str>>()? {
                    match k.as_ref() {
                        "id" => id = Some(map.next_value()?),
                        "index" => index = Some(map.next_value()?),
                        _ => {
                            map.next_value::<serde::de::IgnoredAny>()?;
                        }
                    }
                }
                at_of(id, index).ok_or_else(|| serde::de::Error::custom(NO_AT))
            }
            fn visit_seq<A: serde::de::SeqAccess<'de>>(self, mut seq: A) -> Result<At, A::Error> {
                let first: Option<serde_json::Value> = seq.next_element()?;
                while seq.next_element::<serde::de::IgnoredAny>()?.is_some() {}
                at_of(first.clone(), first).ok_or_else(|| serde::de::Error::custom(NO_AT))
            }
        }
        d.deserialize_map(V)
    }
}

/// A prototype operation.
///
/// `restoreInteractionAttributes` is what reverse batches use: it puts an element's interaction
/// attributes back exactly as they were (`null` removes one).
#[derive(Debug, Clone, Serialize)]
#[cfg_attr(test, derive(PartialEq))]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Canvas"))]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum ProtoOp {
    SetInteractions {
        frame: String,
        element: String,
        interactions: Vec<InteractionInput>,
    },
    AddInteraction {
        frame: String,
        element: String,
        interaction: InteractionInput,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "tsify", tsify(optional))]
        index: Option<usize>,
    },
    ChangeInteraction {
        frame: String,
        element: String,
        at: At,
        #[serde(flatten)]
        fields: InteractionInput,
    },
    RemoveInteraction {
        frame: String,
        element: String,
        at: At,
    },
    Connect {
        frame: String,
        element: String,
        target: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "tsify", tsify(optional))]
        id: Option<String>,
    },
    SetFlowStart {
        page: String,
        frame: Option<String>,
    },
    RestoreInteractionAttributes {
        frame: String,
        element: String,
        attributes: BTreeMap<String, Option<String>>,
    },
}

impl ProtoOp {
    pub(crate) fn type_name(&self) -> &'static str {
        match self {
            Self::SetInteractions { .. } => "setInteractions",
            Self::AddInteraction { .. } => "addInteraction",
            Self::ChangeInteraction { .. } => "changeInteraction",
            Self::RemoveInteraction { .. } => "removeInteraction",
            Self::Connect { .. } => "connect",
            Self::SetFlowStart { .. } => "setFlowStart",
            Self::RestoreInteractionAttributes { .. } => "restoreInteractionAttributes",
        }
    }

    pub(crate) fn from_json_kind(
        kind: &str,
        raw: &crate::de::RawObj<'_>,
    ) -> Result<Self, serde_json::Error> {
        use crate::de::de_map;
        match kind {
            "setInteractions" => de_map!(raw, Self, allow, {
                req "frame" => frame: String,
                req "element" => element: String,
                req "interactions" => interactions: Vec<InteractionInput>
            }, Self::SetInteractions { frame, element, interactions }),
            "addInteraction" => de_map!(raw, Self, allow, {
                req "frame" => frame: String,
                req "element" => element: String,
                req "interaction" => interaction: InteractionInput,
                opt "index" => index: usize
            }, Self::AddInteraction { frame, element, interaction, index }),
            "changeInteraction" => {
                let (frame, element, at) = de_map!(raw, (String, String, At), allow, {
                    req "frame" => frame: String,
                    req "element" => element: String,
                    req "at" => at: At
                }, (frame, element, at))?;
                let fields: InteractionInput = serde_json::from_str(raw.raw)?;
                Ok(Self::ChangeInteraction {
                    frame,
                    element,
                    at,
                    fields,
                })
            }
            "removeInteraction" => de_map!(raw, Self, allow, {
                req "frame" => frame: String,
                req "element" => element: String,
                req "at" => at: At
            }, Self::RemoveInteraction { frame, element, at }),
            "connect" => de_map!(raw, Self, allow, {
                req "frame" => frame: String,
                req "element" => element: String,
                req "target" => target: String,
                opt "id" => id: String
            }, Self::Connect { frame, element, target, id }),
            "setFlowStart" => de_map!(raw, Self, allow, {
                req "page" => page: String,
                opt "frame" => frame: String
            }, Self::SetFlowStart { page, frame }),
            "restoreInteractionAttributes" => de_map!(raw, Self, allow, {
                req "frame" => frame: String,
                req "element" => element: String,
                req "attributes" => attributes: BTreeMap<String, Option<String>>
            }, Self::RestoreInteractionAttributes { frame, element, attributes }),
            other => Err(serde::de::Error::unknown_variant(other, &[])),
        }
    }
}

#[cfg(test)]
impl<'de> Deserialize<'de> for ProtoOp {
    fn deserialize<D: serde::Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        let v = serde_json::Value::deserialize(d)?;
        let raw = v.to_string();
        let obj = crate::de::scan_object(&raw).map_err(serde::de::Error::custom)?;
        let kind = obj
            .kind()
            .ok_or_else(|| serde::de::Error::missing_field("type"))?;
        Self::from_json_kind(&kind, &obj).map_err(serde::de::Error::custom)
    }
}

/// A change record's kind and id; the canvas adds the time, author and frame.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Change {
    pub kind: &'static str,
    pub id: String,
}

/// What an interaction operation comes to on its element.
#[derive(Debug, Clone)]
#[cfg_attr(test, derive(PartialEq))]
pub struct AttributeWrite {
    pub frame: String,
    pub element: String,
    /// Each attribute to set, or to remove (`None`), in the canonical form's order. Only the
    /// attributes whose value changes are listed; an empty list changes nothing.
    pub set: Vec<(String, Option<String>)>,
    /// The operation that undoes it.
    pub reverse: Vec<ProtoOp>,
    /// One record per interaction created, changed or deleted.
    pub changes: Vec<Change>,
    /// The interactions the element holds afterwards.
    pub interactions: Vec<Interaction>,
}

/// What `setFlowStart` comes to on its page.
#[derive(Debug, Clone)]
#[cfg_attr(test, derive(PartialEq))]
pub struct FlowStartWrite {
    pub page: String,
    pub flow_start: Option<String>,
    /// Empty when it changes nothing.
    pub reverse: Vec<ProtoOp>,
    /// `flow.changed` when it changes something.
    pub changes: Vec<Change>,
}

/// Validates an operation's interaction and makes it what reads give back.
///
/// spec: "valid as read" is taken as the parser takes it. Values the parser drops (an unknown
/// trigger, action, transition or position, a bad frame id, selector or URL, a bad id) are
/// refused with `invalid_value`; numbers the parser clamps (a delay past 600000, a duration past
/// 5000, an offset past ±10000) are clamped, and an offset is kept for `anchor` only.
#[allow(clippy::too_many_lines)] // one rule after another, as the spec lists them
pub fn interaction_from_input(input: &InteractionInput) -> Result<Interaction, Error> {
    if let Some(id) = &input.id
        && !is_id(id)
    {
        return Err(Error::invalid(format!(
            "interaction id {id:?} is not an id: 1 to 64 characters of A-Z a-z 0-9 _ -"
        )));
    }
    let trigger = input
        .trigger
        .ok_or_else(|| Error::invalid("an interaction needs a trigger"))?;
    let action = input
        .action
        .ok_or_else(|| Error::invalid("an interaction needs an action"))?;
    let whole = |value: f64, what: &str| -> Result<u32, Error> {
        if !value.is_finite() || value < 0.0 || value.fract() != 0.0 || value > 9_999_999.0 {
            return Err(Error::invalid(format!(
                "{what} is whole milliseconds, 0 to 9999999"
            )));
        }
        #[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)]
        Ok(value as u32)
    };
    let mut out = Interaction {
        id: input.id.clone(),
        trigger,
        delay: None,
        key: None,
        action,
        target: None,
        transition: Transition::Instant,
        duration: DEFAULT_DURATION,
        overlay: None,
    };
    match trigger {
        Trigger::Delay => {
            let delay = input
                .delay
                .ok_or_else(|| Error::invalid("a delay trigger needs delay (ms)"))?;
            out.delay = Some(whole(delay, "delay")?.min(MAX_DELAY));
        }
        Trigger::Key => {
            let key = input
                .key
                .as_deref()
                .ok_or_else(|| Error::invalid("a key trigger needs key"))?;
            let count = key.chars().count();
            if count == 0 || count > 32 || key.contains(['\n', '\r']) {
                return Err(Error::invalid(
                    "key is a KeyboardEvent.key of 1 to 32 characters, such as Enter or Space",
                ));
            }
            out.key = Some(if key == "Space" {
                " ".into()
            } else {
                key.into()
            });
        }
        Trigger::Click | Trigger::Hover | Trigger::Press => {}
    }
    let target = input.target.as_deref();
    match action {
        Action::Navigate | Action::Overlay | Action::SwapOverlay => {
            let target = target.unwrap_or("");
            if !is_id(target) {
                return Err(Error::invalid(format!(
                    "{} needs a target frame id, 1 to 64 characters of A-Z a-z 0-9 _ -; got {target:?}",
                    action.as_str()
                )));
            }
            out.target = Some(target.into());
        }
        Action::ScrollTo => {
            let selector = target.unwrap_or("").trim();
            if selector.is_empty()
                || target.unwrap_or("").chars().count() > 300
                || selector.contains(['\n', '\r'])
            {
                return Err(Error::invalid(
                    "scroll-to needs a CSS selector of 1 to 300 characters as its target",
                ));
            }
            out.target = Some(selector.into());
        }
        Action::Url => {
            let url = target.unwrap_or("").trim();
            if !is_web_url(url) {
                return Err(Error::invalid(
                    "url needs an http or https URL of at most 2000 characters as its target",
                ));
            }
            out.target = Some(url.into());
        }
        Action::Back | Action::CloseOverlay => {
            if target.is_some_and(|t| !t.is_empty()) {
                return Err(Error::invalid(format!(
                    "{} takes no target",
                    action.as_str()
                )));
            }
        }
    }
    if let Some(name) = &input.transition {
        out.transition = Transition::named(name).ok_or_else(|| {
            Error::invalid(format!(
                "transition {name:?} is not one of instant, dissolve, slide-left, slide-right, \
                 slide-up, slide-down, push-left, push-right"
            ))
        })?;
    }
    if let Some(duration) = input.duration {
        out.duration = whole(duration, "duration")?.min(MAX_DURATION);
    }
    if action.opens_overlay() {
        let given = input.overlay.clone().unwrap_or_default();
        let position = match &given.position {
            None => Position::Center,
            Some(name) => Position::named(name).ok_or_else(|| {
                Error::invalid(format!(
                    "position {name:?} is not one of center, top-left, top-center, top-right, \
                     bottom-left, bottom-center, bottom-right, anchor"
                ))
            })?,
        };
        let mut overlay = Overlay::at(position);
        if let Some(offset) = &given.offset {
            let read = offset_of(offset)
                .ok_or_else(|| Error::invalid("offset is { x, y } of finite numbers"))?;
            if position == Position::Anchor {
                overlay.offset = read;
            }
        }
        if let Some(close) = given.close_outside {
            overlay.close_outside = close;
        }
        if let Some(backdrop) = given.backdrop {
            overlay.backdrop = backdrop;
        }
        out.overlay = Some(overlay);
    }
    Ok(out)
}

/// Applies an interaction operation to an element whose attributes are `attrs`, or refuses it.
/// `locked` says whether the element or its frame is locked (CANVAS-EL-012).
/// `setFlowStart` is not an element operation: see [`set_flow_start`].
pub fn apply_to_element(
    op: &ProtoOp,
    attrs: &[(String, String)],
    locked: bool,
) -> Result<AttributeWrite, Error> {
    let (frame, element) = match op {
        ProtoOp::SetInteractions { frame, element, .. }
        | ProtoOp::AddInteraction { frame, element, .. }
        | ProtoOp::ChangeInteraction { frame, element, .. }
        | ProtoOp::RemoveInteraction { frame, element, .. }
        | ProtoOp::Connect { frame, element, .. }
        | ProtoOp::RestoreInteractionAttributes { frame, element, .. } => (frame, element),
        ProtoOp::SetFlowStart { .. } => {
            return Err(Error::invalid("setFlowStart is a page operation"));
        }
    };
    if locked {
        return Err(Error::new(
            Code::Locked,
            format!("element {element} is locked"),
        ));
    }
    let old = parse_attributes(attrs);
    let old_value = |name: &str| {
        attrs
            .iter()
            .find(|(n, _)| n == name)
            .map(|(_, v)| v.clone())
    };
    let mut target: Vec<(String, Option<String>)> =
        if let ProtoOp::RestoreInteractionAttributes { attributes, .. } = op {
            for name in attributes.keys() {
                if !ATTRIBUTES.contains(&name.as_str()) {
                    return Err(Error::invalid(format!(
                        "{name} is not an interaction attribute"
                    )));
                }
            }
            attributes
                .iter()
                .map(|(n, v)| (n.clone(), v.clone()))
                .collect()
        } else {
            let list = new_list(op, &old, element)?;
            canonical_attributes(&list)
                .into_iter()
                .map(|(n, v)| (n.to_owned(), v))
                .collect()
        };
    target.retain(|(name, value)| old_value(name) != *value);
    let after: Vec<(String, String)> = {
        let mut after: Vec<(String, String)> = attrs
            .iter()
            .filter(|(n, _)| !target.iter().any(|(t, _)| t == n))
            .cloned()
            .collect();
        after.extend(
            target
                .iter()
                .filter_map(|(n, v)| v.clone().map(|v| (n.clone(), v))),
        );
        after
    };
    let interactions = parse_attributes(&after);
    let reverse = if target.is_empty() {
        Vec::new()
    } else {
        vec![ProtoOp::RestoreInteractionAttributes {
            frame: frame.clone(),
            element: element.clone(),
            attributes: target
                .iter()
                .map(|(n, _)| (n.clone(), old_value(n)))
                .collect(),
        }]
    };
    let changes = if target.is_empty() {
        Vec::new()
    } else {
        diff(&old, &interactions, element)
    };
    Ok(AttributeWrite {
        frame: frame.clone(),
        element: element.clone(),
        set: target,
        reverse,
        changes,
        interactions,
    })
}

fn position_of(list: &[Interaction], at: &At) -> Result<usize, Error> {
    match at {
        At::Id { id } => list
            .iter()
            .position(|i| i.id.as_deref() == Some(id))
            .ok_or_else(|| Error::new(Code::NotFound, format!("no interaction {id}"))),
        At::Index { index } => (*index < list.len()).then_some(*index).ok_or_else(|| {
            Error::new(
                Code::NotFound,
                format!(
                    "no interaction at index {index}; the element has {}",
                    list.len()
                ),
            )
        }),
    }
}

fn new_list(op: &ProtoOp, old: &[Interaction], element: &str) -> Result<Vec<Interaction>, Error> {
    let list = match op {
        ProtoOp::SetInteractions { interactions, .. } => interactions
            .iter()
            .map(interaction_from_input)
            .collect::<Result<Vec<_>, _>>()?,
        ProtoOp::AddInteraction {
            interaction, index, ..
        } => {
            let mut list = old.to_vec();
            let at = index.unwrap_or(list.len()).min(list.len());
            list.insert(at, interaction_from_input(interaction)?);
            list
        }
        ProtoOp::ChangeInteraction { at, fields, .. } => {
            let mut list = old.to_vec();
            let index = position_of(&list, at)?;
            let mut input = InteractionInput::from(&list[index]);
            merge(&mut input, fields);
            list[index] = interaction_from_input(&input)?;
            list
        }
        ProtoOp::RemoveInteraction { at, .. } => {
            let mut list = old.to_vec();
            let index = position_of(&list, at)?;
            list.remove(index);
            list
        }
        ProtoOp::Connect { target, id, .. } => {
            if !is_id(target) {
                return Err(Error::invalid(format!("{target:?} is not a frame id")));
            }
            let mut list = old.to_vec();
            if let Some(found) = list
                .iter_mut()
                .find(|i| i.trigger == Trigger::Click && i.action == Action::Navigate)
            {
                found.target = Some(target.clone());
            } else {
                let Some(id) = id else {
                    return Err(Error::invalid(
                        "connect adds a click interaction, which needs an id",
                    ));
                };
                list.push(interaction_from_input(&InteractionInput {
                    id: Some(id.clone()),
                    trigger: Some(Trigger::Click),
                    action: Some(Action::Navigate),
                    target: Some(target.clone()),
                    ..InteractionInput::default()
                })?);
            }
            list
        }
        ProtoOp::SetFlowStart { .. } | ProtoOp::RestoreInteractionAttributes { .. } => {
            return Ok(old.to_vec());
        }
    };
    if list.len() > MAX_INTERACTIONS {
        return Err(Error::new(
            Code::TooLarge,
            format!("element {element} would hold more than 20 interactions"),
        ));
    }
    let mut ids: Vec<&str> = Vec::new();
    for id in list.iter().filter_map(|i| i.id.as_deref()) {
        if ids.contains(&id) {
            return Err(Error::invalid(format!(
                "two interactions of element {element} have the id {id}"
            )));
        }
        ids.push(id);
    }
    Ok(list)
}

/// `changeInteraction`'s given fields over the interaction's own; overlay settings one by one.
fn merge(into: &mut InteractionInput, fields: &InteractionInput) {
    if fields.id.is_some() {
        into.id.clone_from(&fields.id);
    }
    if let Some(trigger) = fields.trigger {
        if trigger != into.trigger.unwrap_or(trigger) {
            into.delay = None;
            into.key = None;
        }
        into.trigger = Some(trigger);
    }
    if fields.delay.is_some() {
        into.delay = fields.delay;
    }
    if fields.key.is_some() {
        into.key.clone_from(&fields.key);
    }
    if let Some(action) = fields.action {
        if action.has_target() != into.action.is_some_and(Action::has_target)
            || (action.targets_frame() != into.action.is_some_and(Action::targets_frame))
        {
            into.target = None;
        }
        into.action = Some(action);
    }
    if fields.target.is_some() {
        into.target.clone_from(&fields.target);
    }
    if fields.transition.is_some() {
        into.transition.clone_from(&fields.transition);
    }
    if fields.duration.is_some() {
        into.duration = fields.duration;
    }
    if let Some(given) = &fields.overlay {
        let overlay = into.overlay.get_or_insert_with(OverlayInput::default);
        // A backdrop still at its position's default follows the new position's default; one
        // set by hand stays (CANVAS-PROTO-020).
        if given.position.is_some() && given.backdrop.is_none() {
            let old = overlay
                .position
                .as_deref()
                .and_then(Position::named)
                .unwrap_or_default();
            if overlay.backdrop.is_none_or(|b| b == old.default_backdrop()) {
                overlay.backdrop = None;
            }
        }
        if given.position.is_some() {
            overlay.position.clone_from(&given.position);
        }
        if given.offset.is_some() {
            overlay.offset.clone_from(&given.offset);
        }
        if given.close_outside.is_some() {
            overlay.close_outside = given.close_outside;
        }
        if given.backdrop.is_some() {
            overlay.backdrop = given.backdrop;
        }
    }
}

/// The records for a list's change: matched by id, and id-less ones by index.
fn diff(old: &[Interaction], new: &[Interaction], element: &str) -> Vec<Change> {
    let key = |list: &[Interaction], at: usize| -> String {
        list[at]
            .id
            .clone()
            .unwrap_or_else(|| format!("{element}#{at}"))
    };
    let find = |list: &[Interaction], wanted: &str| -> Option<usize> {
        (0..list.len()).find(|&at| key(list, at) == wanted)
    };
    let mut changes = Vec::new();
    for at in 0..old.len() {
        let id = key(old, at);
        if find(new, &id).is_none() {
            changes.push(Change {
                kind: "interaction.deleted",
                id,
            });
        }
    }
    for at in 0..new.len() {
        let id = key(new, at);
        match find(old, &id) {
            None => changes.push(Change {
                kind: "interaction.created",
                id,
            }),
            Some(before) if old[before] != new[at] => changes.push(Change {
                kind: "interaction.changed",
                id,
            }),
            Some(_) => {}
        }
    }
    changes
}

/// `setFlowStart` on a page whose flow start is `current` and whose frames are `page_frames`
/// (CANVAS-PROTO-009). The frame must be on the page; `None` clears it.
pub fn set_flow_start(
    op: &ProtoOp,
    current: Option<&str>,
    page_frames: &[&str],
) -> Result<FlowStartWrite, Error> {
    let ProtoOp::SetFlowStart { page, frame } = op else {
        return Err(Error::invalid("not a setFlowStart operation"));
    };
    if let Some(frame) = frame
        && !page_frames.contains(&frame.as_str())
    {
        return Err(Error::invalid(format!(
            "frame {frame} is not on page {page}"
        )));
    }
    let same = frame.as_deref() == current;
    Ok(FlowStartWrite {
        page: page.clone(),
        flow_start: frame.clone(),
        reverse: if same {
            Vec::new()
        } else {
            vec![ProtoOp::SetFlowStart {
                page: page.clone(),
                frame: current.map(str::to_owned),
            }]
        },
        changes: if same {
            Vec::new()
        } else {
            vec![Change {
                kind: "flow.changed",
                id: page.clone(),
            }]
        },
    })
}

impl Interaction {
    /// The offset as a pair, for the anchor preview.
    pub fn offset(&self) -> Offset {
        self.overlay.map(|o| o.offset).unwrap_or_default()
    }
}
