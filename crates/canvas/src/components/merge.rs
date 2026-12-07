//! Reading an instance back from its markup, and the three-way merge that reconciles an edited
//! instance (CANVAS-COMP-011).

use std::collections::BTreeMap;
use std::fmt::Write as _;
use std::rc::Rc;

use super::markup::{Fragment, collapse, escape_attribute, parse_style, stable_json};
use super::model::{PropKind, RenderSource, Target, USE_TAG, attr, parse_bindings};
use super::render::{InstanceState, Marker, PartOverride, Renderer, is_tag_name, read_marker};

/// A template element's key and the bindings it carries.
#[derive(Debug, Clone, Default)]
pub(crate) struct PartInfo {
    pub node: usize,
    pub text_prop: Option<String>,
    pub attr_props: BTreeMap<String, String>,
    pub style_props: BTreeMap<String, String>,
    pub is_slot: bool,
    pub is_use: bool,
}

pub(crate) fn parts_of(template: &Fragment) -> BTreeMap<String, PartInfo> {
    let mut parts = BTreeMap::new();
    let Some(&root) = template.roots.first() else {
        return parts;
    };
    for el in template.descendants(root) {
        let Some(key) = template.attr(el, attr::PART) else {
            continue;
        };
        let tag = template.tag(el).unwrap_or_default();
        let mut info = PartInfo {
            node: el,
            is_slot: template.attr(el, attr::SLOT).is_some(),
            is_use: tag == USE_TAG,
            ..PartInfo::default()
        };
        for binding in parse_bindings(template.attr(el, attr::PROP).unwrap_or_default(), tag) {
            match binding.target {
                Target::Text => info.text_prop = Some(binding.prop),
                Target::Attr(name) => {
                    info.attr_props.insert(name, binding.prop);
                }
                Target::Style(name) => {
                    info.style_props.insert(name, binding.prop);
                }
            }
        }
        parts.entry(key.to_owned()).or_insert(info);
    }
    parts
}

/// Attributes the merge does not compare.
fn tracked(name: &str) -> bool {
    !matches!(
        name,
        attr::INSTANCE | attr::REV | attr::PROPS | attr::OVERRIDES | attr::PART | attr::ID
    )
}

impl Renderer<'_> {
    /// The markup of an element's children with nested instances collapsed to `<uo-use>`.
    /// `with_ids` keeps `data-uo-id` (for state held only while rendering), else it is left out
    /// (for state stored in markup).
    pub(crate) fn compact_children(
        &mut self,
        fragment: &Fragment,
        el: usize,
        with_ids: bool,
        depth: usize,
    ) -> String {
        let skip: &[&str] = if with_ids { &[] } else { &[attr::ID] };
        let mut hook = |node: usize| -> Option<String> {
            fragment.attr(node, attr::INSTANCE)?;
            Some(self.use_markup(fragment, node, depth + 1))
        };
        fragment.inner_html_with(el, &mut hook, skip)
    }

    /// The `<uo-use>` that stands for an instance in stored markup: by id, with its part key,
    /// props, part overrides and slot content (CANVAS-COMP-027's short form).
    pub(crate) fn use_markup(&mut self, fragment: &Fragment, root: usize, depth: usize) -> String {
        let Some(marker) = read_marker(fragment.attrs(root)) else {
            return fragment.outer_html(root);
        };
        let state = if depth > super::model::MAX_INSTANCE_DEPTH {
            marker.state.clone()
        } else {
            self.reconcile_at(fragment, root, depth)
                .map_or(marker.state.clone(), |m| m.state)
        };
        let mut tag = format!(
            "<{USE_TAG} component=\"{}\"",
            escape_attribute(&marker.component)
        );
        if let Some(key) = fragment.attr(root, attr::PART) {
            let _ = write!(tag, " {}=\"{}\"", attr::PART, escape_attribute(key));
        }
        for (name, value) in &state.props {
            let _ = write!(tag, " {name}=\"{}\"", escape_attribute(value));
        }
        if let Some(parts) = state.persisted_parts() {
            let _ = write!(tag, " overrides=\"{}\"", escape_attribute(&parts));
        }
        tag.push('>');
        let slot_names: BTreeMap<String, String> = self
            .components
            .get(&marker.component)
            .map(|def| {
                let template = self.template(&def.template);
                parts_of(&template)
                    .into_iter()
                    .filter(|(_, info)| info.is_slot)
                    .map(|(key, info)| {
                        let name = template
                            .attr(info.node, attr::SLOT)
                            .unwrap_or_default()
                            .trim();
                        (
                            key,
                            if name.is_empty() {
                                "default".to_owned()
                            } else {
                                name.to_owned()
                            },
                        )
                    })
                    .collect()
            })
            .unwrap_or_default();
        for (key, part) in &state.parts {
            if let Some(slot) = &part.slot {
                let name = slot_names.get(key).cloned().unwrap_or_else(|| key.clone());
                let _ = write!(
                    tag,
                    "<template slot=\"{}\">{slot}</template>",
                    escape_attribute(&name)
                );
            }
        }
        let _ = write!(tag, "</{USE_TAG}>");
        tag
    }

    /// An instance's whole state from its markup: the marker's props and overrides, plus slot
    /// content and nested instances found in place. A nested instance whose state is what the
    /// template's own `<uo-use>` gives is no override.
    pub fn read_instance(&mut self, fragment: &Fragment, root: usize) -> Option<Marker> {
        self.read_at(fragment, root, 0)
    }

    fn read_at(&mut self, fragment: &Fragment, root: usize, depth: usize) -> Option<Marker> {
        let mut marker = read_marker(fragment.attrs(root))?;
        let components = self.components;
        let Some(def) = components.get(&marker.component) else {
            return Some(marker);
        };
        let source = def.at_rev(marker.rev).unwrap_or_else(|| def.current());
        let template = self.template(source.template);
        let parts = parts_of(&template);
        let root_key = template
            .roots
            .first()
            .and_then(|&r| template.attr(r, attr::PART))
            .map(str::to_owned);
        if let Some(key) = &root_key
            && parts.get(key).is_some_and(|i| i.is_slot)
        {
            let content = self.compact_children(fragment, root, true, depth);
            marker.state.parts.entry(key.clone()).or_default().slot = Some(content);
            return Some(marker);
        }
        let mut stack: Vec<usize> = fragment.element_children(root);
        while let Some(child) = stack.pop() {
            let key = fragment.attr(child, attr::PART).map(str::to_owned);
            let info = key.as_ref().and_then(|k| parts.get(k));
            if let (Some(key), Some(info)) = (&key, info)
                && info.is_use
                && fragment.attr(child, attr::INSTANCE).is_some()
            {
                if depth < super::model::MAX_INSTANCE_DEPTH
                    && let Some(nested) = self.reconcile_at(fragment, child, depth + 1)
                {
                    let same = self.is_template_use(&template, info.node, &nested);
                    let part = marker.state.parts.entry(key.clone()).or_default();
                    part.use_ = if same {
                        None
                    } else {
                        Some(Box::new(nested.state))
                    };
                }
                continue;
            }
            if fragment.attr(child, attr::INSTANCE).is_some() {
                continue;
            }
            if let (Some(key), Some(info)) = (&key, info)
                && info.is_slot
            {
                let content = self.compact_children(fragment, child, true, depth);
                marker.state.parts.entry(key.clone()).or_default().slot = Some(content);
                continue;
            }
            stack.extend(fragment.element_children(child));
        }
        marker.state = marker.state.clean();
        Some(marker)
    }

    /// Is a nested instance's state what the template's own `<uo-use>` gives?
    fn is_template_use(&mut self, template: &Rc<Fragment>, use_el: usize, nested: &Marker) -> bool {
        let components = self.components;
        let Some(def) = components.get(&nested.component) else {
            return false;
        };
        let issues = self.issues.len();
        let defaults = self.state_from_use(template, use_el, def.current());
        self.issues.truncate(issues);
        comparable(&defaults) == comparable(&nested.state)
    }

    /// The state that explains an instance's markup: its marker, plus whatever was edited
    /// relative to what its own revision would have rendered (CANVAS-COMP-011 steps 1–5).
    /// `None` when the element is no instance. A marker naming a component the tab does not
    /// have comes back as it is.
    pub fn reconcile(&mut self, fragment: &Fragment, root: usize) -> Option<Marker> {
        self.reconcile_at(fragment, root, 0)
    }

    pub(crate) fn reconcile_at(
        &mut self,
        fragment: &Fragment,
        root: usize,
        depth: usize,
    ) -> Option<Marker> {
        // An instance is reached from its parent's read, its parent's diff, and slot markup:
        // reconciled once per outermost call, so nesting costs linear work, not 2^depth.
        let key = (
            fragment.nodes.as_ptr() as usize,
            fragment.nodes.len(),
            root,
            depth,
        );
        if let Some(done) = self.reconciled.get(&key) {
            return done.clone();
        }
        self.reconciling += 1;
        self.reconciles += 1;
        let done = self.reconcile_once(fragment, root, depth);
        self.reconciling -= 1;
        if self.reconciling == 0 {
            self.reconciled.clear();
        } else {
            self.reconciled.insert(key, done.clone());
        }
        done
    }

    fn reconcile_once(&mut self, fragment: &Fragment, root: usize, depth: usize) -> Option<Marker> {
        let marker = read_marker(fragment.attrs(root))?;
        let components = self.components;
        let Some(def) = components.get(&marker.component) else {
            return Some(marker);
        };
        let read = self
            .read_at(fragment, root, depth)
            .unwrap_or_else(|| marker.clone());
        let Some(revision) = def.at_rev(marker.rev) else {
            return Some(read);
        };
        let issues = self.issues.len();
        let base = self.render_base(revision, &marker.state);
        self.issues.truncate(issues);
        let Some(base) = base else {
            return Some(read);
        };
        let template = self.template(revision.template);
        let parts = parts_of(&template);
        let Some(&template_root) = template.roots.first() else {
            return Some(read);
        };
        let Some(key) = template.attr(template_root, attr::PART).map(str::to_owned) else {
            return Some(read);
        };
        let mut state = read.state.clone();
        let base_root = base.roots[0];
        let mut work = vec![(base_root, root, key, true)];
        while let Some((b, e, key, is_root)) = work.pop() {
            self.diff_part(
                &base, b, fragment, e, &key, &parts, revision, is_root, &mut state, depth,
                &mut work,
            );
        }
        let state = prune(state, &parts, &template, revision);
        Some(Marker {
            component: marker.component,
            rev: marker.rev,
            state,
        })
    }

    #[allow(
        clippy::too_many_arguments,
        clippy::too_many_lines,
        clippy::similar_names
    )]
    fn diff_part(
        &mut self,
        base: &Fragment,
        b: usize,
        edited: &Fragment,
        e: usize,
        key: &str,
        parts: &BTreeMap<String, PartInfo>,
        revision: RenderSource<'_>,
        is_root: bool,
        state: &mut InstanceState,
        depth: usize,
        work: &mut Vec<(usize, usize, String, bool)>,
    ) {
        let info = parts.get(key);
        let mut into = PartOverride::default();
        let base_tag = base.tag(b).unwrap_or_default();
        let edited_tag = edited.tag(e).unwrap_or_default();
        if base_tag != edited_tag && is_tag_name(edited_tag) {
            into.tag = Some(edited_tag.to_owned());
        }
        // Attributes.
        let mut names: Vec<&str> = Vec::new();
        for (name, _) in base.attrs(b).iter().chain(edited.attrs(e)) {
            if !names.contains(&name.as_str()) {
                names.push(name);
            }
        }
        for name in names {
            if !tracked(name) || name == "style" {
                continue;
            }
            let before = base.attr(b, name);
            let after = edited.attr(e, name);
            if before == after {
                continue;
            }
            let enum_prop = is_root
                .then(|| {
                    revision
                        .props
                        .iter()
                        .find(|p| p.kind == PropKind::Enum && format!("data-{}", p.name) == name)
                })
                .flatten();
            match (enum_prop, info.and_then(|i| i.attr_props.get(name)), after) {
                (Some(prop), _, Some(after)) => {
                    state.props.insert(prop.name.clone(), after.to_owned());
                }
                (None, Some(prop), Some(after)) => {
                    state.props.insert(prop.clone(), after.to_owned());
                }
                _ => {
                    into.attrs.insert(name.to_owned(), after.map(str::to_owned));
                }
            }
        }
        // Style properties one by one.
        let before = parse_style(base.attr(b, "style").unwrap_or_default());
        let after = parse_style(edited.attr(e, "style").unwrap_or_default());
        let mut properties: Vec<&str> = Vec::new();
        for (name, _) in before.iter().chain(&after) {
            if !properties.contains(&name.as_str()) {
                properties.push(name);
            }
        }
        for name in properties {
            let old = before.iter().find(|(n, _)| n == name).map(|(_, v)| v);
            let new = after.iter().find(|(n, _)| n == name).map(|(_, v)| v);
            if old == new {
                continue;
            }
            match (info.and_then(|i| i.style_props.get(name)), new) {
                (Some(prop), Some(new)) => {
                    state.props.insert(prop.clone(), new.clone());
                }
                _ => {
                    into.style.insert(name.to_owned(), new.cloned());
                }
            }
        }
        let existing_html = state.parts.get(key).and_then(|p| p.html.clone());
        if info.is_some_and(|i| i.is_slot) && existing_html.is_none() {
            let inner = self.compact_children(edited, e, true, depth);
            let template = self.template(revision.template);
            let default =
                self.compact_children(&template, info.map_or(0, |i| i.node), false, depth);
            let same = collapse(&strip_ids(&inner)) == collapse(&default);
            merge_into(
                state,
                key,
                into,
                Some(if same { None } else { Some(inner) }),
                None,
            );
            return;
        }
        if let Some(existing) = existing_html {
            let base_inner = canonical_inner(base, b);
            let edited_inner = canonical_inner(edited, e);
            if base_inner != edited_inner {
                let inner = self.compact_children(edited, e, true, depth);
                if collapse(&strip_ids(&inner)) != collapse(&existing) {
                    into.html = Some(inner);
                }
            }
            merge_into(state, key, into, None, None);
            return;
        }
        let base_kids = base.element_children(b);
        let edited_kids = edited.element_children(e);
        if base_kids.is_empty() && edited_kids.is_empty() {
            let before = base.direct_text(b);
            let after = edited.direct_text(e);
            if before != after {
                match info.and_then(|i| i.text_prop.clone()) {
                    Some(prop) => {
                        state.props.insert(prop, after);
                    }
                    None => into.text = Some(after),
                }
            }
            merge_into(state, key, into, None, None);
            return;
        }
        let base_keys: Vec<Option<&str>> = base_kids
            .iter()
            .map(|&k| base.attr(k, attr::PART))
            .collect();
        let edited_keys: Vec<Option<&str>> = edited_kids
            .iter()
            .map(|&k| edited.attr(k, attr::PART))
            .collect();
        let known = edited_keys
            .iter()
            .all(|k| k.is_some() && base_keys.contains(k));
        let mut from = 0;
        let in_order =
            edited_keys
                .iter()
                .all(|k| match base_keys[from..].iter().position(|b| b == k) {
                    Some(at) => {
                        from += at + 1;
                        true
                    }
                    None => false,
                });
        if !known || !in_order || base.direct_text(b) != edited.direct_text(e) {
            into.html = Some(self.compact_children(edited, e, true, depth));
            merge_into(state, key, into, None, None);
            return;
        }
        merge_into(state, key, into, None, None);
        for (i, &kid) in base_kids.iter().enumerate() {
            let Some(kid_key) = base_keys[i] else {
                continue;
            };
            let Some(at) = edited_keys.iter().position(|k| *k == Some(kid_key)) else {
                merge_into(
                    state,
                    kid_key,
                    PartOverride {
                        hidden: Some(true),
                        ..PartOverride::default()
                    },
                    None,
                    None,
                );
                continue;
            };
            let matched = edited_kids[at];
            if base.tag(kid) == Some(USE_TAG) {
                if depth < super::model::MAX_INSTANCE_DEPTH
                    && let Some(nested) = self.reconcile_at(edited, matched, depth + 1)
                {
                    let template = self.template(revision.template);
                    let same = parts
                        .get(kid_key)
                        .is_some_and(|info| self.is_template_use(&template, info.node, &nested));
                    let value = if same {
                        None
                    } else {
                        Some(Box::new(nested.state))
                    };
                    merge_into(state, kid_key, PartOverride::default(), None, Some(value));
                }
                continue;
            }
            work.push((kid, matched, kid_key.to_owned(), false));
        }
    }
}

/// Merges a part's diff into the state (`slot` and `use` set or cleared when given).
#[allow(clippy::option_option)] // `None` keeps, `Some(None)` clears
fn merge_into(
    state: &mut InstanceState,
    key: &str,
    part: PartOverride,
    slot: Option<Option<String>>,
    use_: Option<Option<Box<InstanceState>>>,
) {
    let merged = state.parts.entry(key.to_owned()).or_default();
    merged.attrs.extend(part.attrs);
    merged.style.extend(part.style);
    if part.tag.is_some() {
        merged.tag = part.tag;
    }
    if part.text.is_some() {
        merged.text = part.text;
    }
    if part.html.is_some() {
        merged.html = part.html;
        merged.text = None;
    }
    if part.hidden.is_some() {
        merged.hidden = part.hidden;
    }
    if let Some(slot) = slot {
        merged.slot = slot;
    }
    if let Some(value) = use_ {
        merged.use_ = value;
    }
    if merged.is_empty() {
        state.parts.remove(key);
    }
}

/// An override set back to the template's own value is no override (CANVAS-COMP-011 step 5).
fn prune(
    state: InstanceState,
    parts: &BTreeMap<String, PartInfo>,
    template: &Fragment,
    revision: RenderSource<'_>,
) -> InstanceState {
    let mut out = InstanceState::default();
    for (name, value) in state.props {
        let prop = revision.props.iter().find(|p| p.name == name);
        if prop.and_then(|p| p.default.as_ref()) == Some(&value) {
            continue;
        }
        if prop.is_some_and(|p| p.kind.is_content())
            && template_value(&name, parts, template).as_deref() == Some(value.as_str())
        {
            continue;
        }
        out.props.insert(name, value);
    }
    for (key, mut part) in state.parts {
        if let Some(info) = parts.get(&key) {
            let el = info.node;
            part.attrs
                .retain(|name, value| template.attr(el, name) != value.as_deref());
            let styles = parse_style(template.attr(el, "style").unwrap_or_default());
            part.style.retain(|name, value| {
                styles.iter().find(|(n, _)| n == name).map(|(_, v)| v) != value.as_ref()
            });
            if part.text.as_deref() == Some(template.direct_text(el).as_str())
                && template.element_children(el).is_empty()
            {
                part.text = None;
            }
            if part.tag.as_deref() == template.tag(el) {
                part.tag = None;
            }
            if part.hidden == Some(false) {
                part.hidden = None;
            }
        }
        if !part.is_empty() {
            out.parts.insert(key, part);
        }
    }
    out
}

/// The value a content prop shows when an instance does not set it: the template's own.
pub(crate) fn template_value(
    prop: &str,
    parts: &BTreeMap<String, PartInfo>,
    template: &Fragment,
) -> Option<String> {
    for info in parts.values() {
        if info.text_prop.as_deref() == Some(prop) {
            return Some(template.direct_text(info.node));
        }
        for (target, name) in &info.attr_props {
            if name == prop {
                return template.attr(info.node, target).map(str::to_owned);
            }
        }
        for (target, name) in &info.style_props {
            if name == prop {
                return parse_style(template.attr(info.node, "style").unwrap_or_default())
                    .into_iter()
                    .find(|(n, _)| n == target)
                    .map(|(_, v)| v);
            }
        }
    }
    None
}

/// An element's children as markup without part keys or ids, white space collapsed.
fn canonical_inner(fragment: &Fragment, el: usize) -> String {
    collapse(&fragment.inner_html_with(el, &mut |_| None, &[attr::PART, attr::ID]))
}

/// Markup with every ` data-uo-id="…"` taken out.
pub(crate) fn strip_ids(markup: &str) -> String {
    let needle = " data-uo-id=\"";
    let mut out = String::new();
    let mut rest = markup;
    while let Some(at) = rest.find(needle) {
        out.push_str(&rest[..at]);
        let after = &rest[at + needle.len()..];
        rest = after.find('"').map_or("", |end| &after[end + 1..]);
    }
    out.push_str(rest);
    out
}

/// A state with its markup (slot content, `html`) in comparable form: ids out, white space
/// collapsed.
fn normalize_state(state: &InstanceState) -> InstanceState {
    let mut copy = state.clone();
    for part in copy.parts.values_mut() {
        if let Some(html) = &part.html {
            part.html = Some(collapse(&strip_ids(html)));
        }
        if let Some(slot) = &part.slot {
            part.slot = Some(collapse(&strip_ids(slot)));
        }
        if let Some(nested) = &part.use_ {
            part.use_ = Some(Box::new(normalize_state(nested)));
        }
    }
    copy
}

fn comparable(state: &InstanceState) -> String {
    stable_json(&normalize_state(state))
}

impl InstanceState {
    /// The state with every `data-uo-id` taken out of its markup: what may be stored.
    #[must_use]
    pub fn without_ids(&self) -> InstanceState {
        let mut copy = self.clone();
        for part in copy.parts.values_mut() {
            if let Some(html) = &part.html {
                part.html = Some(strip_ids(html));
            }
            if let Some(slot) = &part.slot {
                part.slot = Some(strip_ids(slot));
            }
            if let Some(nested) = &part.use_ {
                part.use_ = Some(Box::new(nested.without_ids()));
            }
        }
        copy
    }
}
