//! Rendering an instance from a template and its state (CANVAS-COMP-003, -009, -010).
//!
//! Rendering builds a [`Fragment`]. Within one template every walk uses an explicit stack; an
//! instance nested in another is rendered by a call per level, which the 32-level instance
//! limit bounds.

use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::rc::Rc;

use serde::{Deserialize, Serialize};

use super::error::Issue;
use super::markup::{
    Fragment, NodeData, parse_style, serialize_style, set_style, stable_json, string_map,
};
use super::model::{
    Components, MAX_INSTANCE_DEPTH, MAX_NESTING, PropKind, RenderSource, Target, USE_TAG, attr,
    parse_bindings, parse_condition,
};

/// One template element's overrides on one instance (CANVAS-COMP-010). `None` in `attrs` or
/// `style` removes what the template set.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Canvas"))]
pub struct PartOverride {
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub attrs: BTreeMap<String, Option<String>>,
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub style: BTreeMap<String, Option<String>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub tag: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub text: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub html: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub hidden: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub slot: Option<String>,
    #[serde(default, rename = "use", skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub use_: Option<Box<InstanceState>>,
}

impl PartOverride {
    /// Does it override nothing?
    pub fn is_empty(&self) -> bool {
        *self == PartOverride::default()
    }

    /// The part as `data-uo-overrides` keeps it: without slot content and nested state.
    #[must_use]
    pub fn persisted(&self) -> PartOverride {
        PartOverride {
            slot: None,
            use_: None,
            ..self.clone()
        }
    }
}

/// An instance's state: its props and its part overrides.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Canvas"))]
pub struct InstanceState {
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub props: BTreeMap<String, String>,
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub parts: BTreeMap<String, PartOverride>,
}

impl InstanceState {
    /// Drops empty parts.
    #[must_use]
    pub fn clean(mut self) -> Self {
        self.parts.retain(|_, p| !p.is_empty());
        self
    }

    /// The parts as `data-uo-overrides` keeps them, or `None` when there are none.
    pub fn persisted_parts(&self) -> Option<String> {
        let parts: BTreeMap<&String, PartOverride> = self
            .parts
            .iter()
            .map(|(k, p)| (k, p.persisted()))
            .filter(|(_, p)| !p.is_empty())
            .collect();
        (!parts.is_empty()).then(|| stable_json(&parts))
    }
}

/// An instance's marker, read from its root's attributes.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Marker {
    pub component: String,
    pub rev: u32,
    pub state: InstanceState,
}

/// Reads the marker on an element's attributes, or `None` when it is no instance.
pub fn read_marker(attrs: &[(String, String)]) -> Option<Marker> {
    let get = |name: &str| {
        attrs
            .iter()
            .find(|(n, _)| n == name)
            .map(|(_, v)| v.as_str())
    };
    let component = get(attr::INSTANCE)?.to_owned();
    let rev = get(attr::REV)
        .and_then(|r| r.trim().parse().ok())
        .unwrap_or(0);
    let props = get(attr::PROPS).map(string_map).unwrap_or_default();
    let parts = get(attr::OVERRIDES)
        .and_then(|json| serde_json::from_str::<serde_json::Value>(json).ok())
        .and_then(|value| match value {
            serde_json::Value::Object(map) => Some(
                map.into_iter()
                    .filter_map(|(k, v)| {
                        serde_json::from_value::<PartOverride>(v)
                            .ok()
                            .map(|p| (k, p))
                    })
                    .collect::<BTreeMap<_, _>>(),
            ),
            _ => None,
        })
        .unwrap_or_default();
    Some(Marker {
        component,
        rev,
        state: InstanceState { props, parts }.clean(),
    })
}

/// How markup is parsed for the component engine: the canvas's HTML parser, reading `html` as
/// the content of an element named `context` (so a row's cells stay cells).
pub trait ParseHtml {
    fn parse_fragment(&self, html: &str, context: &str) -> Fragment;
}

/// Where a table part stands, for parsing it as markup of its own.
pub fn table_parent(tag: &str) -> Option<&'static str> {
    match tag {
        "td" | "th" => Some("tr"),
        "tr" => Some("tbody"),
        "tbody" | "thead" | "tfoot" | "caption" | "colgroup" => Some("table"),
        "col" => Some("colgroup"),
        _ => None,
    }
}

/// The first element's tag in markup, past white space and comments.
pub fn leading_tag(markup: &str) -> Option<String> {
    let mut rest = markup.trim_start();
    while let Some(after) = rest.strip_prefix("<!--") {
        rest = after
            .find("-->")
            .map_or("", |e| &after[e + 3..])
            .trim_start();
    }
    let after = rest.strip_prefix('<')?;
    let end = after
        .find(|c: char| !(c.is_ascii_alphanumeric() || c == '-'))
        .unwrap_or(after.len());
    (end > 0).then(|| after[..end].to_ascii_lowercase())
}

/// Element ids to keep across a render: by path of part keys from the instance root.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Ids {
    pub by_path: BTreeMap<String, String>,
    used: BTreeSet<String>,
}

impl Ids {
    /// The ids of an instance's elements as they stand, keyed by path (see [`child_path`]),
    /// read from `data-uo-id` on each element below and including `root`.
    pub fn of(fragment: &Fragment, root: usize) -> Self {
        let mut ids = Ids::default();
        let path = child_path("", fragment, root, 0);
        let mut stack = vec![(root, path)];
        while let Some((el, path)) = stack.pop() {
            if let Some(id) = fragment.attr(el, attr::ID) {
                ids.by_path
                    .entry(path.clone())
                    .or_insert_with(|| id.to_owned());
            }
            for (index, child) in fragment.element_children(el).into_iter().enumerate() {
                stack.push((child, child_path(&path, fragment, child, index)));
            }
        }
        ids
    }

    /// Gives an output element its id: its own `data-uo-id` when it has one no other element
    /// took, else the id its path had, else none.
    pub(crate) fn assign(&mut self, out: &mut Fragment, el: usize, path: &str) {
        if let Some(own) = out.attr(el, attr::ID).map(str::to_owned) {
            if self.used.insert(own) {
                return;
            }
            out.set_attr(el, attr::ID, None);
        }
        if let Some(id) = self.by_path.get(path)
            && self.used.insert(id.clone())
        {
            out.set_attr(el, attr::ID, Some(id));
        }
    }

    /// Marks an id as taken (the instance root's).
    pub fn take(&mut self, id: &str) {
        self.used.insert(id.to_owned());
    }
}

/// A child's path: its parent's, then `/` and its part key, or `/#<index>` among its parent's
/// element children when it has none.
pub fn child_path(parent: &str, fragment: &Fragment, el: usize, index: usize) -> String {
    match fragment.attr(el, attr::PART) {
        Some(key) => format!("{parent}/{key}"),
        None => format!("{parent}/#{index}"),
    }
}

/// How a render treats what the instance holds.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Depth {
    /// Everything rendered.
    Full,
    /// The base of a three-way merge: nested instances stay `<uo-use>` stubs, slots stay
    /// empty, `html` overrides are not expanded (CANVAS-COMP-011 step 2).
    Shallow,
}

/// Renders instances: keeps parsed templates, and collects issues.
pub struct Renderer<'a> {
    pub components: &'a Components,
    pub parser: &'a dyn ParseHtml,
    templates: HashMap<String, Rc<Fragment>>,
    /// Issues found while rendering, in order.
    pub issues: Vec<Issue>,
    /// How many templates were parsed (each once per text).
    pub parses: usize,
    /// How many instances were reconciled (each once per outermost reconcile).
    pub reconciles: usize,
    /// Instances reconciled during the outermost reconcile running now, by fragment, node and
    /// depth: an instance is read and diffed once however many ways reach it.
    pub(crate) reconciled: HashMap<(usize, usize, usize, usize), Option<Marker>>,
    /// How many reconciles are running (the outermost clears the memo when it ends).
    pub(crate) reconciling: usize,
}

impl std::fmt::Debug for Renderer<'_> {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Renderer")
            .field("issues", &self.issues)
            .field("parses", &self.parses)
            .field("reconciles", &self.reconciles)
            .finish_non_exhaustive()
    }
}

/// One element waiting to be filled in: its source and its output node.
struct Item {
    src: Rc<Fragment>,
    node: usize,
    out: usize,
    path: String,
    /// `true` for template markup (bindings, conditions, overrides apply); `false` for
    /// instance data (slot content, `html` overrides), copied as it is.
    template: bool,
}

/// The template being rendered and the instance's state, for one level.
struct Level<'s> {
    source: RenderSource<'s>,
    state: &'s InstanceState,
    stack: Vec<String>,
    depth: usize,
}

impl<'a> Renderer<'a> {
    pub fn new(components: &'a Components, parser: &'a dyn ParseHtml) -> Self {
        Renderer {
            components,
            parser,
            templates: HashMap::new(),
            issues: Vec::new(),
            parses: 0,
            reconciles: 0,
            reconciled: HashMap::new(),
            reconciling: 0,
        }
    }

    /// A template parsed (once per text): its fragment, with the root element at `roots[0]`
    /// when it has one.
    pub fn template(&mut self, template: &str) -> Rc<Fragment> {
        if let Some(kept) = self.templates.get(template) {
            return kept.clone();
        }
        self.parses += 1;
        let context = leading_tag(template)
            .and_then(|tag| table_parent(&tag))
            .unwrap_or("div");
        let parsed = self.parser.parse_fragment(template, context);
        let mut root_only = Fragment::default();
        if let Some(&root) = parsed.root_elements().first() {
            root_only.copy_from(&parsed, root, None);
        }
        let kept = Rc::new(root_only);
        self.templates.insert(template.to_owned(), kept.clone());
        kept
    }

    /// Markup of instance data, parsed as the content of `context`.
    fn content(&mut self, html: &str, context: &str) -> Rc<Fragment> {
        let context = if table_parent(context).is_some() || context == "table" {
            context
        } else {
            "div"
        };
        Rc::new(self.parser.parse_fragment(html, context))
    }

    /// Renders an instance of `source` with `state` into `out` under `parent` (a root when
    /// `None`), its root given `root_id` and marked (CANVAS-COMP-009). Elements whose path of
    /// part keys `ids` knows keep their ids. `None` when nothing renders (with an issue).
    pub fn render(
        &mut self,
        out: &mut Fragment,
        parent: Option<usize>,
        source: RenderSource<'_>,
        state: &InstanceState,
        root_id: Option<&str>,
        ids: &mut Ids,
    ) -> Option<usize> {
        if let Some(id) = root_id {
            ids.take(id);
        }
        let level = Level {
            source,
            state,
            stack: Vec::new(),
            depth: 0,
        };
        let root = self.render_level(out, parent, &level, None, "", ids, Depth::Full)?;
        if let Some(id) = root_id {
            out.set_attr(root, attr::ID, Some(id));
        }
        Some(root)
    }

    /// The shallow render of a revision with a state: the base of a three-way merge.
    pub(crate) fn render_base(
        &mut self,
        source: RenderSource<'_>,
        state: &InstanceState,
    ) -> Option<Fragment> {
        let mut out = Fragment::default();
        let level = Level {
            source,
            state,
            stack: Vec::new(),
            depth: 0,
        };
        let mut ids = Ids::default();
        self.render_level(&mut out, None, &level, None, "", &mut ids, Depth::Shallow)?;
        Some(out)
    }

    #[allow(clippy::too_many_arguments)]
    fn render_level(
        &mut self,
        out: &mut Fragment,
        parent: Option<usize>,
        level: &Level<'_>,
        outer_key: Option<&str>,
        path: &str,
        ids: &mut Ids,
        depth: Depth,
    ) -> Option<usize> {
        let source = level.source;
        if level.stack.iter().any(|s| s == source.id) || level.stack.len() >= MAX_NESTING {
            self.issues.push(
                Issue::new(
                    "nesting_cycle",
                    format!(
                        "component {} cannot contain itself, nor nest more than {MAX_NESTING} \
                         templates deep; that nested copy was skipped",
                        source.name
                    ),
                )
                .about(source.id),
            );
            return None;
        }
        if level.depth >= MAX_INSTANCE_DEPTH {
            self.issues.push(
                Issue::new(
                    "too_deep",
                    format!(
                        "instances nest at most {MAX_INSTANCE_DEPTH} deep; the copy of {} below \
                         that was skipped",
                        source.name
                    ),
                )
                .about(source.id),
            );
            return None;
        }
        let template = self.template(source.template);
        let Some(&root) = template.roots.first() else {
            self.issues.push(
                Issue::new(
                    "empty_template",
                    format!(
                        "component {} has no markup, so its instance rendered nothing; give its \
                         main markup",
                        source.name
                    ),
                )
                .about(source.id),
            );
            return None;
        };
        let mut stack = level.stack.clone();
        stack.push(source.id.to_owned());
        let inner = Level {
            source,
            state: level.state,
            stack,
            depth: level.depth + 1,
        };
        let root_out = out.push(
            parent,
            NodeData::Element {
                tag: String::new(),
                attrs: Vec::new(),
            },
        );
        let key = outer_key
            .map(str::to_owned)
            .or_else(|| template.attr(root, attr::PART).map(str::to_owned));
        let root_path = match &key {
            Some(key) => format!("{path}/{key}"),
            None => format!(
                "{path}/#{}",
                parent.map_or(0, |p| out.element_children(p).len() - 1)
            ),
        };
        let mut work = vec![Item {
            src: template.clone(),
            node: root,
            out: root_out,
            path: root_path,
            template: true,
        }];
        while let Some(item) = work.pop() {
            self.fill(out, item, &inner, ids, depth, &mut work);
        }
        self.mark_root(out, root_out, &inner);
        if let Some(key) = outer_key {
            out.set_attr(root_out, attr::PART, Some(key));
        }
        Some(root_out)
    }

    /// Fills in one output element from its source and queues its element children.
    #[allow(clippy::needless_pass_by_value)] // the item is done with here
    fn fill(
        &mut self,
        out: &mut Fragment,
        item: Item,
        level: &Level<'_>,
        ids: &mut Ids,
        depth: Depth,
        work: &mut Vec<Item>,
    ) {
        let src = &item.src;
        let tag = src.tag(item.node).unwrap_or_default().to_owned();
        let mut attrs = src.attrs(item.node).to_vec();
        let key = src.attr(item.node, attr::PART).map(str::to_owned);
        let part = key.as_deref().and_then(|k| level.state.parts.get(k));
        let mut text_override: Option<String> = None;
        let mut out_tag = tag.clone();
        if item.template {
            apply_bindings(&mut attrs, &tag, &level.state.props, &mut text_override);
            attrs.retain(|(n, _)| n != attr::SLOT_SUGGEST && n != attr::IF);
            if let Some(part) = part {
                if let Some(new) = &part.tag
                    && is_tag_name(new)
                {
                    new.clone_into(&mut out_tag);
                }
                for (name, value) in &part.attrs {
                    set_attr(&mut attrs, name, value.as_deref());
                }
                if !part.style.is_empty() {
                    let mut styles = attrs
                        .iter()
                        .find(|(n, _)| n == "style")
                        .map(|(_, v)| parse_style(v))
                        .unwrap_or_default();
                    for (name, value) in &part.style {
                        set_style(&mut styles, name, value.as_deref());
                    }
                    let style = (!styles.is_empty()).then(|| serialize_style(&styles));
                    set_attr(&mut attrs, "style", style.as_deref());
                }
                if part.text.is_some() {
                    text_override.clone_from(&part.text);
                }
            }
        }
        out.nodes[item.out].data = NodeData::Element {
            tag: out_tag.clone(),
            attrs,
        };
        ids.assign(out, item.out, &item.path);

        if item.template {
            if let Some(html) = part.and_then(|p| p.html.as_deref()) {
                let content = self.content(html, &out_tag);
                self.children(out, &content, None, &item, level, ids, depth, work, false);
                return;
            }
            if src.attr(item.node, attr::SLOT).is_some() {
                if depth == Depth::Shallow {
                    return;
                }
                if let Some(slot) = part.and_then(|p| p.slot.as_deref()) {
                    let content = self.content(slot, &out_tag);
                    self.children(out, &content, None, &item, level, ids, depth, work, false);
                    return;
                }
            } else if let Some(text) = text_override {
                out.set_text(item.out, &text);
                return;
            }
        }
        let source = item.src.clone();
        self.children(
            out,
            &source,
            Some(item.node),
            &item,
            level,
            ids,
            depth,
            work,
            item.template,
        );
    }

    /// Appends the children of `parent` in `src` (its roots when `None`) to the item's output.
    #[allow(clippy::too_many_arguments)]
    fn children(
        &mut self,
        out: &mut Fragment,
        src: &Rc<Fragment>,
        parent: Option<usize>,
        item: &Item,
        level: &Level<'_>,
        ids: &mut Ids,
        depth: Depth,
        work: &mut Vec<Item>,
        template: bool,
    ) {
        let children = match parent {
            Some(p) => src.nodes[p].children.clone(),
            None => src.roots.clone(),
        };
        let mut pending: Vec<Item> = Vec::new();
        for child in children {
            let data = &src.nodes[child].data;
            let NodeData::Element { tag, .. } = data else {
                out.push(Some(item.out), data.clone());
                continue;
            };
            let key = src.attr(child, attr::PART).map(str::to_owned);
            if template {
                if let Some(condition) = src.attr(child, attr::IF).and_then(parse_condition) {
                    let value = level
                        .state
                        .props
                        .get(&condition.prop)
                        .map(String::as_str)
                        .or_else(|| {
                            level
                                .source
                                .props
                                .iter()
                                .find(|p| p.name == condition.prop)
                                .and_then(|p| p.default.as_deref())
                        });
                    if !condition.holds(value) {
                        continue;
                    }
                }
                let part = key.as_deref().and_then(|k| level.state.parts.get(k));
                if part.and_then(|p| p.hidden) == Some(true) {
                    continue;
                }
            }
            let index = out.element_children(item.out).len();
            let path = match &key {
                Some(key) => format!("{}/{key}", item.path),
                None => format!("{}/#{index}", item.path),
            };
            if tag == USE_TAG && depth == Depth::Full {
                let part = if template {
                    key.as_deref().and_then(|k| level.state.parts.get(k))
                } else {
                    None
                };
                // Slot and override content start a template stack of their own.
                let stack = if template {
                    level.stack.clone()
                } else {
                    Vec::new()
                };
                self.render_use(
                    out,
                    item.out,
                    src,
                    child,
                    part,
                    key.as_deref(),
                    &item.path,
                    stack,
                    level.depth,
                    ids,
                );
                continue;
            }
            let node = out.push(
                Some(item.out),
                NodeData::Element {
                    tag: tag.clone(),
                    attrs: Vec::new(),
                },
            );
            if tag == USE_TAG {
                // A shallow base keeps nested uses as they are written.
                out.nodes[node].data = src.nodes[child].data.clone();
                for &grand in &src.nodes[child].children {
                    out.copy_from(src, grand, Some(node));
                }
                continue;
            }
            pending.push(Item {
                src: src.clone(),
                node: child,
                out: node,
                path,
                template,
            });
        }
        // Filled in tree order: the work stack is last in, first out.
        work.extend(pending.into_iter().rev());
    }

    /// Renders a `<uo-use>` at the end of `parent`'s children.
    #[allow(clippy::too_many_arguments)]
    pub(crate) fn render_use(
        &mut self,
        out: &mut Fragment,
        parent: usize,
        src: &Rc<Fragment>,
        use_el: usize,
        part: Option<&PartOverride>,
        key: Option<&str>,
        parent_path: &str,
        stack: Vec<String>,
        depth: usize,
        ids: &mut Ids,
    ) {
        let reference = src.attr(use_el, "component").unwrap_or_default().to_owned();
        let components = self.components;
        let Some(def) = components.find(&reference) else {
            self.issues.push(Issue::new(
                "unknown_component",
                format!("no component {reference:?} on this tab; that use was left out"),
            ));
            return;
        };
        let state = match part.and_then(|p| p.use_.as_deref()) {
            Some(state) => state.clone(),
            None => self.state_from_use(src, use_el, def.current()),
        };
        let level = Level {
            source: def.current(),
            state: &state,
            stack,
            depth,
        };
        self.render_level(
            out,
            Some(parent),
            &level,
            key,
            parent_path,
            ids,
            Depth::Full,
        );
    }

    /// An instance's state from a `<uo-use>`'s attributes and children (CANVAS-COMP-008),
    /// reporting what does not fit.
    #[allow(clippy::too_many_lines)] // one arm per kind of attribute
    pub fn state_from_use(
        &mut self,
        src: &Fragment,
        use_el: usize,
        source: RenderSource<'_>,
    ) -> InstanceState {
        let template = self.template(source.template);
        let root = template.roots.first().copied();
        let root_key = root
            .and_then(|r| template.attr(r, attr::PART))
            .map(str::to_owned);
        let mut state = InstanceState::default();
        let mut root_part = PartOverride::default();
        for (name, value) in src.attrs(use_el) {
            match name.as_str() {
                "component" | attr::PART | attr::ID => {}
                attr::PROP | attr::IF | attr::SLOT | attr::SLOT_SUGGEST => {
                    let instead = match name.as_str() {
                        attr::PROP => {
                            "a component cannot pass its props on to a component inside it; give it fixed values, or make the place a slot"
                        }
                        attr::SLOT_SUGGEST => "it belongs on the element that carries data-uo-slot",
                        _ => "put it on an element wrapped around the <uo-use>",
                    };
                    self.issues.push(
                        Issue::new(
                            "ignored_attribute",
                            format!("{name} on <uo-use component=\"{}\"> does nothing and was dropped: {instead}", source.name),
                        )
                        .about(source.id),
                    );
                }
                "overrides" => {
                    if let Ok(serde_json::Value::Object(map)) = serde_json::from_str(value) {
                        for (k, v) in map {
                            if let Ok(part) = serde_json::from_value::<PartOverride>(v) {
                                state.parts.insert(k, part);
                            }
                        }
                    }
                }
                "style" => {
                    for (n, v) in parse_style(value) {
                        root_part.style.insert(n, Some(v));
                    }
                }
                "class" => {
                    let base = root
                        .and_then(|r| template.attr(r, "class"))
                        .unwrap_or_default();
                    let joined = [base, value.as_str()]
                        .iter()
                        .filter(|s| !s.is_empty())
                        .copied()
                        .collect::<Vec<_>>()
                        .join(" ");
                    root_part.attrs.insert("class".into(), Some(joined));
                }
                _ => {
                    if let Some(prop) = source.props.iter().find(|p| p.name == *name) {
                        let options = prop.options.as_deref().unwrap_or_default();
                        if prop.kind == PropKind::Enum
                            && !options.is_empty()
                            && !options.contains(value)
                        {
                            self.issues.push(
                                Issue::new(
                                    "invalid_prop_value",
                                    format!(
                                        "{}: {value:?} is not a value of {name}; use {}",
                                        source.name,
                                        options.join(" | ")
                                    ),
                                )
                                .about(source.id),
                            );
                        } else {
                            state.props.insert(name.clone(), value.clone());
                        }
                    } else if name.starts_with("data-") || name.starts_with("aria-") {
                        root_part.attrs.insert(name.clone(), Some(value.clone()));
                    } else {
                        let names: Vec<&str> =
                            source.props.iter().map(|p| p.name.as_str()).collect();
                        self.issues.push(
                            Issue::new(
                                "unknown_prop",
                                format!(
                                    "{} has no prop {name:?}; it has {}",
                                    source.name,
                                    if names.is_empty() {
                                        "no props".to_owned()
                                    } else {
                                        names.join(", ")
                                    }
                                ),
                            )
                            .about(source.id),
                        );
                    }
                }
            }
        }
        if let Some(key) = &root_key
            && !root_part.is_empty()
        {
            let existing = state.parts.entry(key.clone()).or_default();
            existing.attrs.extend(root_part.attrs);
            existing.style.extend(root_part.style);
        }
        self.assign_slots(src, use_el, &template, &mut state);
        state.clean()
    }

    /// `<uo-use>` children to their slots: `slot="<name>"` (or a `<template slot>`'s content)
    /// to that slot, the rest and non-blank text to the first slot.
    #[allow(clippy::unused_self)]
    fn assign_slots(
        &self,
        src: &Fragment,
        use_el: usize,
        template: &Fragment,
        state: &mut InstanceState,
    ) {
        let slots: Vec<(String, String)> = template
            .roots
            .first()
            .map(|&r| template.descendants(r))
            .unwrap_or_default()
            .into_iter()
            .filter_map(|el| {
                let name = template.attr(el, attr::SLOT)?;
                let key = template.attr(el, attr::PART)?;
                let name = if name.trim().is_empty() {
                    "default"
                } else {
                    name.trim()
                };
                Some((name.to_owned(), key.to_owned()))
            })
            .collect();
        let Some((_, first)) = slots.first().cloned() else {
            return;
        };
        let mut unnamed = String::new();
        for &child in &src.nodes[use_el].children {
            match &src.nodes[child].data {
                NodeData::Element { tag, .. } => {
                    if let Some(name) = src.attr(child, "slot") {
                        let key = slots
                            .iter()
                            .find(|(n, _)| n == name)
                            .map_or(first.clone(), |(_, k)| k.clone());
                        let content = if tag == "template" {
                            src.inner_html(child)
                        } else {
                            let mut copy = Fragment::default();
                            let c = copy.copy_from(src, child, None);
                            copy.set_attr(c, "slot", None);
                            copy.html()
                        };
                        let part = state.parts.entry(key).or_default();
                        part.slot = Some(part.slot.take().unwrap_or_default() + &content);
                    } else {
                        unnamed.push_str(&src.outer_html(child));
                    }
                }
                NodeData::Text(text) if !text.trim().is_empty() => {
                    let mut f = Fragment::default();
                    f.text(None, text);
                    unnamed.push_str(&f.html());
                }
                _ => {}
            }
        }
        if !unnamed.is_empty() {
            let part = state.parts.entry(first).or_default();
            part.slot = Some(part.slot.take().unwrap_or_default() + &unnamed);
        }
    }

    /// Marks an instance root (CANVAS-COMP-003).
    #[allow(clippy::unused_self)]
    fn mark_root(&self, out: &mut Fragment, root: usize, level: &Level<'_>) {
        let source = level.source;
        out.set_attr(root, attr::INSTANCE, Some(source.id));
        out.set_attr(root, attr::REV, Some(&source.render_rev.to_string()));
        for prop in source.props.iter().filter(|p| p.kind == PropKind::Enum) {
            let value = level
                .state
                .props
                .get(&prop.name)
                .map(String::as_str)
                .or(prop.default.as_deref());
            if let Some(value) = value {
                out.set_attr(root, &format!("data-{}", prop.name), Some(value));
            }
        }
        let props = (!level.state.props.is_empty()).then(|| stable_json(&level.state.props));
        out.set_attr(root, attr::PROPS, props.as_deref());
        let parts = level.state.without_ids().persisted_parts();
        out.set_attr(root, attr::OVERRIDES, parts.as_deref());
    }
}

/// Fills an element's bindings from the props the instance sets (CANVAS-COMP-004).
fn apply_bindings(
    attrs: &mut Vec<(String, String)>,
    tag: &str,
    props: &BTreeMap<String, String>,
    text: &mut Option<String>,
) {
    let Some(at) = attrs.iter().position(|(n, _)| n == attr::PROP) else {
        return;
    };
    let (_, raw) = attrs.remove(at);
    for binding in parse_bindings(&raw, tag) {
        let Some(value) = props.get(&binding.prop) else {
            continue;
        };
        match binding.target {
            Target::Text => *text = Some(value.clone()),
            Target::Attr(name) => set_attr(attrs, &name, Some(value)),
            Target::Style(property) => {
                let mut styles = attrs
                    .iter()
                    .find(|(n, _)| n == "style")
                    .map(|(_, v)| parse_style(v))
                    .unwrap_or_default();
                set_style(&mut styles, &property, Some(value));
                set_attr(attrs, "style", Some(&serialize_style(&styles)));
            }
        }
    }
}

pub(crate) fn set_attr(attrs: &mut Vec<(String, String)>, name: &str, value: Option<&str>) {
    let at = attrs.iter().position(|(n, _)| n == name);
    match (at, value) {
        (Some(at), Some(v)) => v.clone_into(&mut attrs[at].1),
        (Some(at), None) => {
            attrs.remove(at);
        }
        (None, Some(v)) => attrs.push((name.to_owned(), v.to_owned())),
        (None, None) => {}
    }
}

/// `^[a-z][a-z0-9-]*$`.
pub fn is_tag_name(value: &str) -> bool {
    let bytes = value.as_bytes();
    !bytes.is_empty()
        && bytes[0].is_ascii_lowercase()
        && bytes
            .iter()
            .all(|&b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
}
