//! Component definitions, props, bindings, conditions and revisions (CANVAS-COMP-001, -004 to
//! -007, -012, -025, -033).

use std::collections::{BTreeMap, HashMap, VecDeque};

use serde::{Deserialize, Serialize};

use super::error::{Error, Issue, code};
use super::library::Publication;
use super::markup::{Fragment, uses_in};
use crate::tokens::Stamp;

/// The most active components a tab holds.
pub const MAX_COMPONENTS: usize = 500;
/// The most revisions kept per component.
pub const MAX_REVISIONS: usize = 20;
/// The longest component name.
pub const MAX_NAME: usize = 80;
/// The longest component description.
pub const MAX_DESCRIPTION: usize = 1000;
/// The longest chain of templates inside templates.
pub const MAX_NESTING: usize = 8;
/// The deepest instances nest in a frame, slot content included.
pub const MAX_INSTANCE_DEPTH: usize = 32;
/// The most head tags a component needs.
pub const MAX_HEAD: usize = 20;
/// The short form of an instance.
pub const USE_TAG: &str = "uo-use";

/// The attributes components own (CANVAS-EL-006).
pub mod attr {
    pub const COMPONENT: &str = "data-uo-component";
    pub const COMPONENT_SOURCE: &str = "data-uo-component-source";
    pub const INSTANCE: &str = "data-uo-instance";
    pub const REV: &str = "data-uo-rev";
    pub const PROPS: &str = "data-uo-props";
    pub const OVERRIDES: &str = "data-uo-overrides";
    pub const PART: &str = "data-uo-part";
    pub const PROP: &str = "data-uo-prop";
    pub const IF: &str = "data-uo-if";
    pub const SLOT: &str = "data-uo-slot";
    pub const SLOT_SUGGEST: &str = "data-uo-slot-suggest";
    pub const DETACHED_FROM: &str = "data-uo-detached-from";
    pub const DETACHED_CSS: &str = "data-uo-detached-css";
    pub const ID: &str = "data-uo-id";
}

/// A prop's kind.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Canvas"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase")]
pub enum PropKind {
    Text,
    Image,
    Link,
    Enum,
    Boolean,
}

impl PropKind {
    /// Its name.
    pub fn as_str(self) -> &'static str {
        match self {
            PropKind::Text => "text",
            PropKind::Image => "image",
            PropKind::Link => "link",
            PropKind::Enum => "enum",
            PropKind::Boolean => "boolean",
        }
    }

    /// Text, image and link props default to the template's own content.
    pub fn is_content(self) -> bool {
        matches!(self, PropKind::Text | PropKind::Image | PropKind::Link)
    }
}

/// A prop (CANVAS-COMP-004).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Canvas"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(deny_unknown_fields)]
pub struct Prop {
    pub name: String,
    pub kind: PropKind,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub default: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub options: Option<Vec<String>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub description: Option<String>,
}

/// A slot (CANVAS-COMP-007).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Canvas"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
pub struct Slot {
    pub name: String,
    pub suggested: Vec<String>,
}

/// Where a component lives in code.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Canvas"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(deny_unknown_fields)]
pub struct CodeLink {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub path: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub name: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub snippet: Option<String>,
}

/// Where a component came from: a library link, or a copy from another workbook.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Canvas"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Source {
    Library {
        tab: String,
        component: String,
        version: u32,
    },
    Copy {
        workbook: String,
        tab: String,
        at: f64,
    },
}

impl<'de> Deserialize<'de> for Source {
    fn deserialize<D: serde::Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        struct V;
        impl<'de> serde::de::Visitor<'de> for V {
            type Value = Source;
            fn expecting(&self, f: &mut std::fmt::Formatter) -> std::fmt::Result {
                f.write_str("a component source")
            }
            fn visit_map<A: serde::de::MapAccess<'de>>(
                self,
                mut map: A,
            ) -> Result<Source, A::Error> {
                fn req<T: serde::de::DeserializeOwned, E: serde::de::Error>(
                    fields: &[(String, serde_json::Value)],
                    name: &'static str,
                ) -> Result<T, E> {
                    let v = fields
                        .iter()
                        .find(|(k, _)| k == name)
                        .map(|(_, v)| v)
                        .ok_or_else(|| E::missing_field(name))?;
                    T::deserialize(v).map_err(E::custom)
                }
                // Every field as JSON first, then only the kind's own are read, as the tagged
                // derive did: another kind's fields are left alone.
                let mut fields: Vec<(String, serde_json::Value)> = Vec::new();
                while let Some(k) = map.next_key::<String>()? {
                    let v: serde_json::Value = map.next_value()?;
                    fields.retain(|(name, _)| *name != k);
                    fields.push((k, v));
                }
                let kind: String = req(&fields, "kind")?;
                match kind.as_str() {
                    "library" => Ok(Source::Library {
                        tab: req(&fields, "tab")?,
                        component: req(&fields, "component")?,
                        version: req(&fields, "version")?,
                    }),
                    "copy" => Ok(Source::Copy {
                        workbook: req(&fields, "workbook")?,
                        tab: req(&fields, "tab")?,
                        at: req(&fields, "at")?,
                    }),
                    other => Err(serde::de::Error::unknown_variant(
                        other,
                        &["library", "copy"],
                    )),
                }
            }
        }
        d.deserialize_map(V)
    }
}

/// Active or soft-deleted.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Canvas"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase")]
pub enum Status {
    #[default]
    Active,
    Deleted,
}

/// A main's place.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Canvas"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
pub struct MainRef {
    pub frame: String,
    pub element: String,
}

/// A kept earlier state of a definition (CANVAS-COMP-012).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Canvas"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase")]
pub struct Revision {
    pub rev: u32,
    pub render_rev: u32,
    pub template: String,
    pub raw_css: String,
    pub head: Vec<String>,
    pub props: Vec<Prop>,
    pub slots: Vec<Slot>,
    pub saved: Stamp,
}

/// A component definition, as the file keeps it (CANVAS-COMP-001, -033).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Canvas"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase")]
pub struct ComponentDef {
    pub id: String,
    pub name: String,
    pub description: String,
    pub template: String,
    pub css: String,
    pub raw_css: String,
    pub head: Vec<String>,
    pub props: Vec<Prop>,
    pub slots: Vec<Slot>,
    pub rev: u32,
    pub render_rev: u32,
    pub main: Option<MainRef>,
    pub code: Option<CodeLink>,
    pub source: Option<Source>,
    pub status: Status,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub deleted: Option<Stamp>,
    pub created: Stamp,
    pub updated: Stamp,
    /// Kept revisions, oldest first.
    #[serde(default)]
    pub revisions: Vec<Revision>,
    /// The part key counter: the next key is `k<nextPart>`.
    pub next_part: u32,
}

/// What an instance is rendered from: a definition or a kept revision.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct RenderSource<'a> {
    pub id: &'a str,
    pub name: &'a str,
    pub template: &'a str,
    pub props: &'a [Prop],
    /// The `renderRev` an instance rendered from it is marked with.
    pub render_rev: u32,
}

impl ComponentDef {
    /// A new definition at revision 1.
    pub fn new(id: &str, name: &str, stamp: &Stamp) -> Self {
        ComponentDef {
            id: id.to_owned(),
            name: name.to_owned(),
            description: String::new(),
            template: String::new(),
            css: String::new(),
            raw_css: String::new(),
            head: Vec::new(),
            props: Vec::new(),
            slots: Vec::new(),
            rev: 1,
            render_rev: 1,
            main: None,
            code: None,
            source: None,
            status: Status::Active,
            deleted: None,
            created: stamp.clone(),
            updated: stamp.clone(),
            revisions: Vec::new(),
            next_part: 1,
        }
    }

    /// Is it soft-deleted?
    pub fn is_deleted(&self) -> bool {
        self.status == Status::Deleted
    }

    /// Is it a linked library definition, changed on its library tab?
    pub fn is_library(&self) -> bool {
        matches!(self.source, Some(Source::Library { .. }))
    }

    /// What it renders from now.
    pub fn current(&self) -> RenderSource<'_> {
        RenderSource {
            id: &self.id,
            name: &self.name,
            template: &self.template,
            props: &self.props,
            render_rev: self.render_rev,
        }
    }

    /// What an instance marked `rev` was rendered from: the definition when the mark is in
    /// `renderRev..=rev`, else the kept revision whose span holds it; `None` when none is kept.
    pub fn at_rev(&self, rev: u32) -> Option<RenderSource<'_>> {
        if rev > self.rev {
            return None;
        }
        if rev >= self.render_rev {
            return Some(self.current());
        }
        self.revisions
            .iter()
            .find(|r| r.render_rev <= rev && rev <= r.rev)
            .map(|r| RenderSource {
                id: &self.id,
                name: &self.name,
                template: &r.template,
                props: &r.props,
                render_rev: r.render_rev,
            })
    }

    /// `canvas.componentSignature(id)`: `Button(label: text, tone: primary|ghost = primary)
    /// slots: icon`.
    pub fn signature(&self) -> String {
        let props: Vec<String> = self
            .props
            .iter()
            .map(|p| {
                let kind = if p.kind == PropKind::Enum {
                    p.options.clone().unwrap_or_default().join("|")
                } else {
                    p.kind.as_str().to_owned()
                };
                match &p.default {
                    Some(d) => format!("{}: {kind} = {d}", p.name),
                    None => format!("{}: {kind}", p.name),
                }
            })
            .collect();
        let slots = if self.slots.is_empty() {
            String::new()
        } else {
            let names: Vec<&str> = self.slots.iter().map(|s| s.name.as_str()).collect();
            format!(" slots: {}", names.join(", "))
        };
        format!("{}({}){slots}", self.name, props.join(", "))
    }

    /// Opens a new revision with `change` applied to the markup, rules, head, props and slots:
    /// keeps the present state as a revision (the newest 20 are kept), raises `rev`, and raises
    /// `renderRev` too when the template or props change (`rendersSame`). Nothing happens when
    /// `change` changes none of them.
    pub fn revise(&mut self, change: Revise, stamp: &Stamp) -> bool {
        let template = change.template.unwrap_or_else(|| self.template.clone());
        let css = change.css.unwrap_or_else(|| self.css.clone());
        let raw_css = change.raw_css.unwrap_or_else(|| self.raw_css.clone());
        let head = change.head.unwrap_or_else(|| self.head.clone());
        let props = change.props.unwrap_or_else(|| self.props.clone());
        let slots = change.slots.unwrap_or_else(|| self.slots.clone());
        if template == self.template
            && css == self.css
            && raw_css == self.raw_css
            && head == self.head
            && props == self.props
            && slots == self.slots
        {
            return false;
        }
        self.revisions.push(Revision {
            rev: self.rev,
            render_rev: self.render_rev,
            template: self.template.clone(),
            raw_css: self.raw_css.clone(),
            head: self.head.clone(),
            props: self.props.clone(),
            slots: self.slots.clone(),
            saved: stamp.clone(),
        });
        if self.revisions.len() > MAX_REVISIONS {
            let drop = self.revisions.len() - MAX_REVISIONS;
            self.revisions.drain(..drop);
        }
        let renders_same = template == self.template && props == self.props;
        self.rev += 1;
        if !renders_same {
            self.render_rev = self.rev;
        }
        self.template = template;
        self.css = css;
        self.raw_css = raw_css;
        self.head = head;
        self.props = props;
        self.slots = slots;
        self.updated = stamp.clone();
        true
    }
}

/// What [`ComponentDef::revise`] changes; `None` keeps a field.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Revise {
    pub template: Option<String>,
    pub css: Option<String>,
    pub raw_css: Option<String>,
    pub head: Option<Vec<String>>,
    pub props: Option<Vec<Prop>>,
    pub slots: Option<Vec<Slot>>,
}

const RESERVED: [&str; 6] = ["component", "id", "class", "style", "overrides", "slot"];

/// Is this a prop name: `^[a-z][a-z0-9-]{0,39}$`, not reserved, not starting `data-uo-`?
pub fn is_prop_name(value: &str) -> bool {
    let bytes = value.as_bytes();
    !bytes.is_empty()
        && bytes.len() <= 40
        && bytes[0].is_ascii_lowercase()
        && bytes
            .iter()
            .all(|&b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
        && !RESERVED.contains(&value)
        && !value.starts_with("data-uo-")
}

/// A label as a prop name: lowercased, runs of other characters made `-`, leading non-letters
/// and trailing `-` dropped, cut to 40; `value` when nothing is left (`toPropName`).
pub fn to_prop_name(label: &str) -> String {
    let mut slug = String::new();
    let mut dash = false;
    for ch in label.to_lowercase().chars() {
        if ch.is_ascii_lowercase() || ch.is_ascii_digit() {
            if dash {
                slug.push('-');
                dash = false;
            }
            slug.push(ch);
        } else {
            dash = true;
        }
    }
    if dash {
        slug.push('-');
    }
    let slug = slug.trim_start_matches(|c: char| !c.is_ascii_lowercase());
    let slug: String = slug.chars().take(40).collect();
    let slug = slug.trim_end_matches('-').to_owned();
    if is_prop_name(&slug) {
        slug
    } else {
        "value".into()
    }
}

/// Is this a slot name: a prop name, or `default`?
pub fn is_slot_name(value: &str) -> bool {
    value == "default" || is_prop_name(value)
}

/// Checks a declared prop (CANVAS-COMP-004).
pub fn check_prop(prop: &Prop) -> Result<(), Error> {
    if !is_prop_name(&prop.name) {
        return Err(Error::invalid(format!(
            "{:?} is not a prop name: a-z first, then a-z 0-9 -, at most 40 characters, not \
             component, id, class, style, overrides or slot, and not starting data-uo-",
            prop.name
        )));
    }
    let name = &prop.name;
    if prop
        .description
        .as_ref()
        .is_some_and(|d| d.chars().count() > MAX_DESCRIPTION)
    {
        return Err(Error::invalid(format!(
            "prop {name}: the description is longer than 1000 characters"
        )));
    }
    match prop.kind {
        PropKind::Enum => {
            let options = prop.options.as_deref().unwrap_or_default();
            if options.is_empty() || options.len() > 50 {
                return Err(Error::invalid(format!(
                    "enum prop {name} needs 1 to 50 options"
                )));
            }
            for (i, option) in options.iter().enumerate() {
                if option.is_empty() || option.chars().count() > 100 {
                    return Err(Error::invalid(format!(
                        "enum prop {name}: an option is 1 to 100 characters"
                    )));
                }
                if options[..i].contains(option) {
                    return Err(Error::invalid(format!(
                        "enum prop {name}: the option {option} is given twice"
                    )));
                }
            }
            if let Some(default) = &prop.default
                && !options.contains(default)
            {
                return Err(Error::invalid(format!(
                    "enum prop {name}: the default {default} is not one of {}",
                    options.join(" | ")
                )));
            }
        }
        PropKind::Boolean => {
            if prop.options.is_some() {
                return Err(Error::invalid(format!(
                    "prop {name}: only an enum has options"
                )));
            }
            if prop
                .default
                .as_deref()
                .is_some_and(|d| d != "true" && d != "false")
            {
                return Err(Error::invalid(format!(
                    "boolean prop {name}: the default is 'true' or 'false'"
                )));
            }
        }
        kind => {
            if prop.options.is_some() || prop.default.is_some() {
                return Err(Error::invalid(format!(
                    "{} prop {name} takes no default or options: its default is the template's own \
                     content",
                    kind.as_str()
                )));
            }
        }
    }
    Ok(())
}

/// Checks a prop value an operation sets against the props (CANVAS-COMP-006, -020).
pub fn check_prop_value(def: &ComponentDef, name: &str, value: &str) -> Result<(), Error> {
    let Some(prop) = def.props.iter().find(|p| p.name == name) else {
        let names: Vec<&str> = def.props.iter().map(|p| p.name.as_str()).collect();
        return Err(Error::not_found_msg(format!(
            "{} has no prop {name}; it has {}",
            def.name,
            if names.is_empty() {
                "no props".to_owned()
            } else {
                names.join(", ")
            }
        )));
    };
    if prop.kind == PropKind::Enum
        && !value.is_empty()
        && !prop
            .options
            .as_deref()
            .unwrap_or_default()
            .iter()
            .any(|o| o == value)
    {
        return Err(Error::invalid(format!(
            "{}: {value:?} is not a value of {name}; use {}",
            def.name,
            prop.options.as_deref().unwrap_or_default().join(" | ")
        )));
    }
    Ok(())
}

/// A condition (CANVAS-COMP-005).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Condition {
    pub prop: String,
    pub equals: Option<String>,
    pub negate: bool,
}

/// `name`, `!name`, `name=value` or `name!=value`; `None` when unreadable.
pub fn parse_condition(value: &str) -> Option<Condition> {
    let text = value.trim();
    let (bang, rest) = match text.strip_prefix('!') {
        Some(rest) => (true, rest),
        None => (false, text),
    };
    let name_len = rest
        .bytes()
        .position(|b| !(b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-'))
        .unwrap_or(rest.len());
    let prop = &rest[..name_len];
    if prop.is_empty() || !prop.as_bytes()[0].is_ascii_lowercase() {
        return None;
    }
    let tail = &rest[name_len..];
    if tail.is_empty() {
        return Some(Condition {
            prop: prop.into(),
            equals: None,
            negate: bang,
        });
    }
    let (unequal, equals) = match tail.strip_prefix("!=") {
        Some(v) => (true, v),
        None => (false, tail.strip_prefix('=')?),
    };
    // A leading `!` negates the comparison too: `!tone=ghost` is `tone!=ghost`.
    Some(Condition {
        prop: prop.into(),
        equals: Some(equals.trim().into()),
        negate: bang != unequal,
    })
}

impl Condition {
    /// Does it hold for the prop's value? A bare name holds when the value is set and is not
    /// `false`.
    pub fn holds(&self, value: Option<&str>) -> bool {
        let holds = match &self.equals {
            Some(equals) => value == Some(equals.as_str()),
            None => value.is_some_and(|v| v != "false"),
        };
        holds != self.negate
    }
}

/// What a binding fills.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Target {
    /// The element's text.
    Text,
    /// An attribute.
    Attr(String),
    /// One inline style property (`style.color`) or custom property (`--accent`).
    Style(String),
}

/// One binding of `data-uo-prop`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Binding {
    pub target: Target,
    pub prop: String,
}

/// The bindings of a `data-uo-prop` value on an element with this tag (CANVAS-COMP-004).
pub fn parse_bindings(value: &str, tag: &str) -> Vec<Binding> {
    let bare = match tag.to_ascii_lowercase().as_str() {
        "img" | "source" | "video" | "audio" | "iframe" | "embed" => Target::Attr("src".into()),
        "input" => Target::Attr("value".into()),
        _ => Target::Text,
    };
    let mut out = Vec::new();
    for piece in value.split(',') {
        let piece = piece.trim();
        if piece.is_empty() {
            continue;
        }
        let (target, prop) = match piece.rfind(':') {
            Some(at) => (
                Some(piece[..at].trim().to_ascii_lowercase()),
                piece[at + 1..].trim(),
            ),
            None => (None, piece),
        };
        if !is_prop_name(prop) {
            continue;
        }
        let target = match target {
            None => bare.clone(),
            Some(t) if t.starts_with("--") => Target::Style(t),
            Some(t) => match t.strip_prefix("style.") {
                Some(property) => Target::Style(property.to_owned()),
                None => Target::Attr(t),
            },
        };
        out.push(Binding {
            target,
            prop: prop.to_owned(),
        });
    }
    out
}

/// Derives the props and slots a template uses (`derivePropsAndSlots`): in template order, each
/// bound prop (declared kind, else `image` for `src`, `link` for `href`, else `text`), each prop
/// a condition names (declared kind, else `boolean` with default `'true'`), then every declared
/// enum. A declared prop nothing binds any more is dropped with the issue `prop_unbound`.
pub fn derive_props_and_slots(
    template: &Fragment,
    declared: &[Prop],
) -> (Vec<Prop>, Vec<Slot>, Vec<Issue>) {
    let mut props: Vec<Prop> = Vec::new();
    let mut slots: Vec<Slot> = Vec::new();
    let add = |prop: Prop, props: &mut Vec<Prop>| {
        if !props.iter().any(|p| p.name == prop.name) {
            props.push(prop);
        }
    };
    for &root in &template.roots {
        for el in template.descendants(root) {
            let tag = template.tag(el).unwrap_or_default();
            if let Some(value) = template.attr(el, attr::PROP) {
                for binding in parse_bindings(value, tag) {
                    let kind = match &binding.target {
                        Target::Attr(a) if a == "src" => PropKind::Image,
                        Target::Attr(a) if a == "href" => PropKind::Link,
                        _ => PropKind::Text,
                    };
                    let prop = declared
                        .iter()
                        .find(|p| p.name == binding.prop)
                        .cloned()
                        .unwrap_or(Prop {
                            name: binding.prop.clone(),
                            kind,
                            default: None,
                            options: None,
                            description: None,
                        });
                    add(prop, &mut props);
                }
            }
            if let Some(condition) = template.attr(el, attr::IF).and_then(parse_condition) {
                let prop = declared
                    .iter()
                    .find(|p| p.name == condition.prop)
                    .cloned()
                    .unwrap_or(Prop {
                        name: condition.prop.clone(),
                        kind: PropKind::Boolean,
                        default: Some("true".into()),
                        options: None,
                        description: None,
                    });
                add(prop, &mut props);
            }
            if let Some(name) = template.attr(el, attr::SLOT) {
                let name = if name.trim().is_empty() {
                    "default".to_owned()
                } else {
                    name.trim().to_owned()
                };
                if is_slot_name(&name) && !slots.iter().any(|s| s.name == name) {
                    let suggested = template
                        .attr(el, attr::SLOT_SUGGEST)
                        .map(|s| {
                            s.split(',')
                                .map(str::trim)
                                .filter(|s| !s.is_empty())
                                .map(str::to_owned)
                                .collect()
                        })
                        .unwrap_or_default();
                    slots.push(Slot { name, suggested });
                }
            }
        }
    }
    for prop in declared {
        if prop.kind == PropKind::Enum {
            add(prop.clone(), &mut props);
        }
    }
    let issues = declared
        .iter()
        .filter(|p| !props.iter().any(|q| q.name == p.name))
        .map(|p| {
            Issue::new(
                "prop_unbound",
                format!(
                    "the prop {} is bound nowhere in the template any more, so it was dropped; \
                     instances keep their value for it",
                    p.name
                ),
            )
        })
        .collect();
    (props, slots, issues)
}

/// The tokens and themes this part of the crate reads, and the components of one tab.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Canvas"))]
pub struct Components {
    /// Every definition, deleted ones included, in creation order.
    pub components: Vec<ComponentDef>,
    /// This tab's publication as a library, or `None`.
    pub publication: Option<Publication>,
}

impl Components {
    /// A definition by id.
    pub fn get(&self, id: &str) -> Option<&ComponentDef> {
        self.components.iter().find(|c| c.id == id)
    }

    pub(crate) fn get_mut(&mut self, id: &str) -> Option<&mut ComponentDef> {
        self.components.iter_mut().find(|c| c.id == id)
    }

    /// A component by reference: an id (exact, deleted or not), else a name (ignoring case: the
    /// active component with it, else a deleted one).
    pub fn find(&self, reference: &str) -> Option<&ComponentDef> {
        if let Some(def) = self.get(reference) {
            return Some(def);
        }
        let wanted = reference.trim().to_lowercase();
        let wanted = &wanted;
        let named = || {
            self.components
                .iter()
                .filter(move |c| c.name.to_lowercase() == *wanted)
        };
        named().find(|c| !c.is_deleted()).or_else(|| named().next())
    }

    /// The active components.
    pub fn active(&self) -> impl Iterator<Item = &ComponentDef> {
        self.components.iter().filter(|c| !c.is_deleted())
    }

    /// The active component with this name, ignoring case.
    pub fn active_named(&self, name: &str) -> Option<&ComponentDef> {
        let wanted = name.to_lowercase();
        self.active().find(|c| c.name.to_lowercase() == wanted)
    }

    /// A name free among the active components: `name`, else `name<suffix>` with ` 2`, ` 3`…
    /// inside the parentheses: `Card (restored)`, `Card (restored 2)`.
    pub fn free_name(&self, name: &str, label: &str, except: Option<&str>) -> String {
        let taken = |candidate: &str| {
            self.active_named(candidate)
                .is_some_and(|c| Some(c.id.as_str()) != except)
        };
        if !taken(name) {
            return name.to_owned();
        }
        let mut n = 1;
        loop {
            let candidate = if n == 1 {
                format!("{name} ({label})")
            } else {
                format!("{name} ({label} {n})")
            };
            if !taken(&candidate) && candidate.chars().count() <= MAX_NAME {
                return candidate;
            }
            if candidate.chars().count() > MAX_NAME {
                // Keep within the limit by shortening the base name.
                let base: String = name
                    .chars()
                    .take(MAX_NAME.saturating_sub(label.len() + 8))
                    .collect();
                return self.free_name(&base, label, except);
            }
            n += 1;
        }
    }

    /// The components a definition's template is built from, by id.
    pub fn nested_of(def: &ComponentDef) -> Vec<String> {
        let mut out: Vec<String> = Vec::new();
        for reference in uses_in(&def.template) {
            if !out.contains(&reference) {
                out.push(reference);
            }
        }
        out
    }

    /// The closure of what `id` is built from, dependencies first, `id` last.
    pub fn closure(&self, id: &str) -> Vec<String> {
        let mut order: Vec<String> = Vec::new();
        let mut stack: Vec<(String, bool)> = vec![(id.to_owned(), false)];
        let mut seen: Vec<String> = Vec::new();
        while let Some((current, done)) = stack.pop() {
            if done {
                if !order.contains(&current) {
                    order.push(current);
                }
                continue;
            }
            if seen.contains(&current) {
                continue;
            }
            seen.push(current.clone());
            stack.push((current.clone(), true));
            if let Some(def) = self.find(&current) {
                for nested in Self::nested_of(def).into_iter().rev() {
                    let nested = self.find(&nested).map_or(nested, |d| d.id.clone());
                    if !seen.contains(&nested) {
                        stack.push((nested, false));
                    }
                }
            }
        }
        order
    }

    /// Refuses with `nesting` a template for `id` that contains its own component, directly or
    /// through others, or makes a chain of templates more than 8 deep (CANVAS-COMP-025),
    /// counting the components built from `id` above it.
    ///
    /// The canvas calls it on `createComponent` (with the new id, before the definition is
    /// added) and on `updateComponent { html | find }` with the main's markup: `<uo-use>` tags
    /// and instance markers both count, the main's own marker does not.
    pub fn check_nesting(&self, id: &str, template: &str) -> Result<(), Error> {
        let uses = |markup: &str| -> Vec<String> {
            let mut out: Vec<String> = Vec::new();
            for reference in super::write::nested_in(markup) {
                // An unknown component renders nothing, so it nests nothing.
                let resolved = match self.find(&reference) {
                    Some(d) => d.id.clone(),
                    None if reference == id => reference,
                    None => continue,
                };
                if !out.contains(&resolved) {
                    out.push(resolved);
                }
            }
            out
        };
        let mut below: HashMap<String, Vec<String>> = HashMap::new();
        for def in &self.components {
            if def.id != id {
                below.insert(def.id.clone(), uses(&def.template));
            }
        }
        below.insert(id.to_owned(), uses(template));
        let mut above: HashMap<String, Vec<String>> = HashMap::new();
        for (user, used) in &below {
            for target in used {
                above.entry(target.clone()).or_default().push(user.clone());
            }
        }
        let name = |c: &str| self.get(c).map_or(c.to_owned(), |d| d.name.clone());
        // A way from `id` back to itself, breadth first.
        let mut from: HashMap<&str, &str> = HashMap::new();
        let mut queue: VecDeque<&str> = VecDeque::from([id]);
        while let Some(current) = queue.pop_front() {
            for next in below.get(current).into_iter().flatten() {
                if next == id {
                    // id > … > current > id
                    let mut back = vec![name(id)];
                    let mut at = current;
                    while at != id {
                        back.push(name(at));
                        at = from.get(at).copied().unwrap_or(id);
                    }
                    back.push(name(id));
                    back.reverse();
                    let chain = back;
                    return Err(Error::new(
                        code::NESTING,
                        format!("a component cannot contain itself: {}", chain.join(" > ")),
                    ));
                }
                if next != id && !from.contains_key(next.as_str()) {
                    from.insert(next, current);
                    queue.push_back(next);
                }
            }
        }
        let depth = levels(&below, id) + levels(&above, id) + 1;
        if depth > MAX_NESTING {
            return Err(Error::new(
                code::NESTING,
                format!(
                    "templates would nest {depth} deep through {}; at most {MAX_NESTING}",
                    name(id)
                ),
            ));
        }
        Ok(())
    }

    /// Checks a whole state read from a file.
    pub fn check(&self) -> Result<(), Error> {
        let mut ids: Vec<&str> = Vec::new();
        for def in &self.components {
            if !crate::tokens::is_id(&def.id) {
                return Err(Error::invalid(format!(
                    "component id {:?} is not an id",
                    def.id
                )));
            }
            if ids.contains(&def.id.as_str()) {
                return Err(Error::new(
                    code::DUPLICATE_ID,
                    format!("two components have the id {}", def.id),
                ));
            }
            ids.push(&def.id);
            check_name(&def.name)?;
            if !def.is_deleted()
                && self
                    .active()
                    .filter(|c| c.name.to_lowercase() == def.name.to_lowercase())
                    .count()
                    > 1
            {
                return Err(Error::invalid(format!(
                    "two active components are named {}",
                    def.name
                )));
            }
            if def.render_rev == 0 || def.render_rev > def.rev {
                return Err(Error::invalid(format!(
                    "component {}: renderRev is not between 1 and rev",
                    def.id
                )));
            }
            if def.revisions.len() > MAX_REVISIONS {
                return Err(Error::invalid(format!(
                    "component {}: more than 20 revisions",
                    def.id
                )));
            }
            for prop in &def.props {
                check_prop(prop)?;
            }
        }
        if self.active().count() > MAX_COMPONENTS {
            return Err(Error::new(
                code::TOO_LARGE,
                "more than 500 active components",
            ));
        }
        Ok(())
    }
}

/// Checks a component name: 1–80 characters once trimmed.
pub fn check_name(name: &str) -> Result<(), Error> {
    let count = name.trim().chars().count();
    if count == 0 || count > MAX_NAME || name.trim() != name {
        return Err(Error::invalid(format!(
            "{name:?} is not a component name: 1 to 80 characters, trimmed"
        )));
    }
    Ok(())
}

/// Checks a code link: path ≤ 500, name ≤ 200, snippet ≤ 4000 characters.
pub fn check_code(code: &CodeLink) -> Result<(), Error> {
    let long = |v: &Option<String>, max: usize| v.as_ref().is_some_and(|v| v.chars().count() > max);
    if long(&code.path, 500) || long(&code.name, 200) || long(&code.snippet, 4000) {
        return Err(Error::invalid(
            "code is { path?, name?, snippet? } of at most 500, 200 and 4000 characters",
        ));
    }
    Ok(())
}

/// The props an instance's marker holds, as a sorted map.
pub type PropValues = BTreeMap<String, String>;

/// How many levels a graph goes on from `start`, up to one past the nesting limit.
fn levels(graph: &HashMap<String, Vec<String>>, start: &str) -> usize {
    let mut frontier: Vec<&str> = vec![start];
    let mut n = 0;
    while n <= MAX_NESTING {
        let mut next: Vec<&str> = Vec::new();
        for at in &frontier {
            for to in graph.get(*at).into_iter().flatten() {
                if !next.contains(&to.as_str()) {
                    next.push(to);
                }
            }
        }
        if next.is_empty() {
            break;
        }
        n += 1;
        frontier = next;
    }
    n
}
