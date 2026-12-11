//! Applying element operations (CANVAS-EL-012 to -031, CANVAS-AGENT-015). Each operation
//! writes byte splices into the source and makes the tree it intends; the new source must
//! parse to exactly that tree (CANVAS-EL-014), whose element ids it then takes.

use std::collections::{BTreeMap, BTreeSet};
use std::fmt::Write;

use super::builder::FragmentContext;
use super::doc::{Draft, Env, Finish, FrameDoc, InlineCheck, InlineMode, WriteOptions};
use super::error::{Budget, HtmlError, Issue, limits};
use super::ident::{self, Region, fragment_nodes};
use super::names::svg_tag_name;
use super::ops::{
    Applied, ElementOp, ElementRef, Form, OrderedMap, Place, PlaceKind, RenameIds, RenamedId,
    Restack, TagRestore,
};
use super::serialize::{
    TextMode, escape_attr, escape_text, is_void_element, outer_html, start_tag, text_mode,
};
use super::style;
use super::tree::{
    Attr, AttrPrefix, AttrSrc, Element, Namespace, NodeData, NodeId, Span, TagSrc, Tree,
};

/// Attributes a link demoted to a `span` loses (CANVAS-EL-028).
const LINK_ONLY: [&str; 9] = [
    "href",
    "xlink:href",
    "target",
    "rel",
    "download",
    "hreflang",
    "ping",
    "referrerpolicy",
    "type",
];

/// Attributes holding space-separated id references (CANVAS-EL-029).
const ID_LISTS: [&str; 10] = [
    "for",
    "form",
    "list",
    "headers",
    "aria-labelledby",
    "aria-describedby",
    "aria-controls",
    "aria-owns",
    "aria-activedescendant",
    "aria-details",
];

/// A byte splice: `start..end` of the source becomes `text`.
#[derive(Debug, Clone)]
struct Splice {
    start: usize,
    end: usize,
    text: String,
}

fn splice(src: &str, splices: &[Splice]) -> Option<String> {
    let mut sorted: Vec<&Splice> = splices.iter().collect();
    crate::de::sort_by_key(&mut sorted, |s| (s.start, s.end));
    let mut out = String::with_capacity(src.len());
    let mut from = 0;
    for s in sorted {
        if s.start < from || s.end > src.len() {
            return None;
        }
        out.push_str(&src[from..s.start]);
        out.push_str(&s.text);
        from = s.end;
    }
    out.push_str(&src[from..]);
    Some(out)
}

/// An operation's plan: the splices and the tree it intends.
struct Plan {
    splices: Vec<Splice>,
    tree: Tree,
}

fn is_space(c: u8) -> bool {
    matches!(c, b'\t' | b'\n' | 0x0C | b'\r' | b' ')
}

/// The attributes `setAttribute` refuses (CANVAS-EL-006).
fn refused_attribute(name: &str) -> bool {
    matches!(
        name,
        "data-uo-id"
            | "data-uo-tokens"
            | "data-uo-fonts"
            | "data-uo-component-css"
            | "data-uo-component-head"
            | "data-uo-runtime"
            | "data-uo-locked"
            | "data-uo-hidden"
            | "data-uo-display"
            | "data-uo-link"
    ) || name.starts_with("data-uo-rt-")
}

/// The name an attribute takes on an element of `ns` (CANVAS-EL-015).
fn attribute_name(ns: Namespace, name: &str) -> String {
    let lower = name.to_ascii_lowercase();
    match ns {
        Namespace::Html => lower,
        Namespace::Svg => super::names::svg_attr_name(&lower).map_or(lower, str::to_string),
        Namespace::Mathml => {
            if lower == "definitionurl" {
                "definitionURL".into()
            } else {
                lower
            }
        }
    }
}

fn check_attribute(name: &str, value: Option<&str>, owned_ok: bool) -> Result<(), HtmlError> {
    let n = name.chars().count();
    if n == 0
        || n > limits::ATTR_NAME_CHARS
        || name.chars().any(|c| {
            c.is_whitespace() || c.is_control() || matches!(c, '"' | '\'' | '>' | '/' | '=')
        })
    {
        return Err(HtmlError::invalid_value(format!(
            "{name:?} is not an attribute name (1–256 characters, no whitespace, quotes, >, / or =)"
        )));
    }
    if !owned_ok && refused_attribute(&name.to_ascii_lowercase()) {
        return Err(HtmlError::invalid_value(format!(
            "{name} belongs to the canvas and cannot be set with setAttribute"
        )));
    }
    if name.eq_ignore_ascii_case("data-uo-name")
        && let Some(v) = value
    {
        let c = v.chars().count();
        if c == 0 || c > limits::LAYER_NAME_CHARS {
            return Err(HtmlError::invalid_value(
                "a layer name (data-uo-name) must be 1–100 characters",
            ));
        }
    }
    Ok(())
}

fn too_many(n: usize) -> Result<(), HtmlError> {
    if n > limits::LISTED_ELEMENTS {
        Err(HtmlError::too_large(
            "an operation may list at most 10,000 elements",
        ))
    } else {
        Ok(())
    }
}

fn op_html_size(html: &str) -> Result<(), HtmlError> {
    if html.len() > limits::OP_HTML_BYTES {
        Err(HtmlError::too_large(
            "the HTML given to one operation may be at most 3,000,000 bytes",
        ))
    } else {
        Ok(())
    }
}

/// Copies `nodes` of `src` (and their subtrees) into `dst`, detached; elements take ids from
/// `ids` (by source node), else 0.
fn graft(dst: &mut Tree, src: &Tree, nodes: &[NodeId], ids: &BTreeMap<NodeId, u32>) -> Vec<NodeId> {
    let mut tops = Vec::with_capacity(nodes.len());
    let mut stack: Vec<(NodeId, Option<NodeId>)> = nodes.iter().rev().map(|&n| (n, None)).collect();
    while let Some((n, parent)) = stack.pop() {
        let copy = match &src.node(n).data {
            NodeData::Element(ei) => {
                let mut el = src.elements[*ei as usize].clone();
                el.id = ids.get(&n).copied().unwrap_or(0);
                let attrs = src.el_attrs(&src.elements[*ei as usize]).to_vec();
                dst.add_element(el, attrs)
            }
            NodeData::Text(ti) => {
                let td = &src.texts[*ti as usize];
                dst.add_text(td.text.clone(), td.spans.clone())
            }
            other => dst.add(other.clone()),
        };
        match parent {
            Some(p) => {
                dst.node_mut(copy).parent = Some(p);
                dst.node_mut(p).children.push(copy);
            }
            None => tops.push(copy),
        }
        for &c in src.node(n).children.iter().rev() {
            stack.push((c, Some(copy)));
        }
    }
    tops
}

impl FrameDoc {
    /// Applies one element operation. On success the frame holds the result and the returned
    /// [`Applied`] carries the exact reverse; on failure nothing changed.
    ///
    /// # Errors
    ///
    /// The spec's refusals: `not_found`, `invalid_value`, `invalid_structure`, `locked`,
    /// `too_large`, `inline_data`, `text_not_found`, `text_ambiguous`, `text_supplied`.
    #[allow(clippy::too_many_lines)]
    pub fn apply(&mut self, op: &ElementOp, env: &mut Env) -> Result<Applied, HtmlError> {
        let frame = op.frame().to_string();
        let what = op.type_name();
        match op {
            ElementOp::SetAttribute {
                element,
                name,
                value,
                ..
            } => {
                let node = self.resolve(element, env.created)?;
                check_attribute(name, value.as_deref(), false)?;
                let name = attribute_name(self.tree.el(node).ns, name);
                let changes = [(name, value.clone())];
                if let Some(applied) = self.try_fast_attr_edit(&frame, node, &changes, env)? {
                    return Ok(applied);
                }
                let mut plan = self.plan();
                self.attr_changes(&mut plan, node, &changes);
                self.commit(&frame, what, plan, Vec::new(), env, Finish::default())
            }
            ElementOp::SetClass {
                element,
                add,
                remove,
                ..
            } => {
                let node = self.resolve(element, env.created)?;
                self.set_class(&frame, node, add, remove, env)
            }
            ElementOp::SetStyle {
                element,
                styles,
                important,
                ..
            } => {
                let node = self.resolve(element, env.created)?;
                self.set_style(&frame, node, styles, important, env)
            }
            ElementOp::SetText {
                element,
                index,
                text,
                ..
            } => {
                let node = self.resolve(element, env.created)?;
                self.set_text(&frame, node, *index, text, env)
            }
            ElementOp::ReplaceChildren { element, html, .. } => {
                let node = self.resolve(element, env.created)?;
                self.replace_children(&frame, node, html, env)
            }
            ElementOp::ReplaceElement { element, html, .. } => {
                let node = self.resolve(element, env.created)?;
                self.replace_element(&frame, node, html, env)
            }
            ElementOp::InsertElements {
                to,
                html,
                rename_ids,
                ids,
                ..
            } => self.insert_elements(
                &frame,
                to,
                html,
                rename_ids.unwrap_or(RenameIds::None),
                ids.as_deref(),
                env,
            ),
            ElementOp::RemoveElements { elements, .. } => {
                let nodes = self.outermost(elements, env.created)?;
                self.remove_elements(&frame, &nodes, env)
            }
            ElementOp::MoveElements { elements, to, .. } => {
                let nodes = self.outermost(elements, env.created)?;
                self.move_elements(&frame, &nodes, to, env)
            }
            ElementOp::ReorderElements {
                elements, restack, ..
            } => {
                let nodes = self.listed(elements, env.created)?;
                self.reorder(&frame, &nodes, *restack, env)
            }
            ElementOp::DuplicateElements {
                elements,
                rename_ids,
                ..
            } => {
                let nodes = self.outermost(elements, env.created)?;
                self.duplicate(&frame, &nodes, rename_ids.unwrap_or(RenameIds::All), env)
            }
            ElementOp::WrapElements {
                elements,
                tag,
                attributes,
                ..
            } => {
                let nodes = self.listed(elements, env.created)?;
                self.wrap(&frame, &nodes, tag.as_deref(), attributes.as_ref(), env)
            }
            ElementOp::UnwrapElements { elements, .. } => {
                let nodes = self.listed(elements, env.created)?;
                self.unwrap(&frame, &nodes, env)
            }
            ElementOp::SetHidden {
                elements, hidden, ..
            } => {
                let nodes = self.listed(elements, env.created)?;
                self.set_hidden(&frame, &nodes, *hidden, env)
            }
            ElementOp::SetLocked {
                elements, locked, ..
            } => {
                let nodes = self.listed(elements, env.created)?;
                if nodes.len() == 1 {
                    let n = nodes[0];
                    let has = self.tree.attr(n, "data-uo-locked");
                    let changes: Option<[(String, Option<String>); 1]> =
                        if *locked && has != Some("true") {
                            Some([("data-uo-locked".into(), Some("true".into()))])
                        } else if !*locked && has.is_some() {
                            Some([("data-uo-locked".into(), None)])
                        } else {
                            None
                        };
                    let Some(changes) = changes else {
                        return Ok(Applied::default());
                    };
                    if let Some(applied) =
                        self.try_fast_attr_edit_opts(&frame, n, &changes, env, true, false)?
                    {
                        return Ok(applied);
                    }
                }
                let mut plan = self.plan();
                for &n in &nodes {
                    let has = self.tree.attr(n, "data-uo-locked");
                    if *locked && has != Some("true") {
                        self.attr_changes(
                            &mut plan,
                            n,
                            &[("data-uo-locked".into(), Some("true".into()))],
                        );
                    } else if !*locked && has.is_some() {
                        self.attr_changes(&mut plan, n, &[("data-uo-locked".into(), None)]);
                    }
                }
                self.commit(
                    &frame,
                    what,
                    plan,
                    Vec::new(),
                    env,
                    Finish {
                        lock_attr_exempt: true,
                        ..Finish::default()
                    },
                )
            }
            ElementOp::SetHyperlink {
                elements,
                href,
                target,
                ..
            } => {
                let nodes = self.outermost(elements, env.created)?;
                self.set_hyperlink(&frame, &nodes, href.as_deref(), target.as_ref(), env)
            }
            ElementOp::SetHeadBlock { html, .. } => {
                self.set_head_block(&frame, html.as_deref(), env)
            }
            ElementOp::SetDocument { html, ids, .. } => {
                self.write_document(&frame, html, ids.as_deref(), env, &WriteOptions::default())
            }
            ElementOp::ReplaceText {
                find,
                replace,
                form,
                ..
            } => self.replace_text(&frame, find, replace, form.unwrap_or(Form::Agent), env),
            ElementOp::RestoreHtml { edits, ids, .. } => {
                self.restore(&frame, edits, ids, false, env)
            }
            ElementOp::RestoreRegion {
                edit,
                ids,
                state,
                region,
                ..
            } => self.restore_region(&frame, edit, ids, state, region.as_deref(), env),
            ElementOp::RestoreAttributes { elements, .. } => {
                self.restore_attributes(&frame, elements, env)
            }
        }
    }

    /// `setAttribute` allowing the canvas-owned attributes (for the component engine).
    pub(crate) fn set_attribute_owned(
        &mut self,
        frame: &str,
        node: NodeId,
        name: &str,
        value: Option<&str>,
        env: &mut Env,
        finish: Finish,
    ) -> Result<Applied, HtmlError> {
        check_attribute(name, value, true)?;
        let name = attribute_name(self.tree.el(node).ns, name);
        let changes = [(name, value.map(str::to_string))];
        if let Some(applied) = self.try_fast_attr_edit_opts(
            frame,
            node,
            &changes,
            env,
            finish.lock_attr_exempt,
            finish.skip_reverse,
        )? {
            return Ok(applied);
        }
        let mut plan = self.plan();
        self.attr_changes(&mut plan, node, &changes);
        self.commit(frame, "setAttribute", plan, Vec::new(), env, finish)
    }

    /// Applies `restoreAttributes`: each start tag back when it is as the write left it, else
    /// only the attributes the write changed, when those are as it left them.
    pub(crate) fn restore_attributes(
        &mut self,
        frame: &str,
        elements: &[TagRestore],
        env: &mut Env,
    ) -> Result<Applied, HtmlError> {
        too_many(elements.len())?;
        if elements.len() == 1
            && let Some(applied) = self.try_fast_restore_attrs(frame, &elements[0], env)?
        {
            return Ok(applied);
        }
        let conflict = |id: &str, what: &str| {
            HtmlError::new(
                "conflict",
                format!("{id} {what} since the write this reverse undoes; it cannot be undone"),
            )
        };
        let mut splices: Vec<Splice> = Vec::new();
        // The tree is copied only for attributes put back one by one.
        let mut plan: Option<Plan> = None;
        let mut expected: BTreeMap<NodeId, BTreeMap<String, String>> = BTreeMap::new();
        for t in elements {
            let n = match ident::parse_element_id(&t.element) {
                Some(id) => *self
                    .by_id
                    .get(&id)
                    .ok_or_else(|| conflict(&t.element, "was removed"))?,
                None => {
                    return Err(HtmlError::invalid_value(format!(
                        "{} is not an element id",
                        t.element
                    )));
                }
            };
            if expected.contains_key(&n) {
                return Err(HtmlError::invalid_value(format!(
                    "restoreAttributes lists {} twice",
                    t.element
                )));
            }
            let e = self.tree.el(n);
            let Some(start) = e.start else {
                return Err(conflict(&t.element, "lost its start tag"));
            };
            let mut attrs: BTreeMap<String, String> = self
                .tree
                .el_attrs(e)
                .iter()
                .map(|a| (a.name.clone(), a.value.clone()))
                .collect();
            if self.source[start.span.range()] == t.now {
                splices.push(Splice {
                    start: start.span.start_usize(),
                    end: start.span.end_usize(),
                    text: t.tag.clone(),
                });
            } else {
                for a in &t.attributes {
                    if attrs.get(&a.name) != a.now.as_ref() {
                        return Err(conflict(&t.element, &format!("had its {} changed", a.name)));
                    }
                }
                let changes: Vec<(String, Option<String>)> = t
                    .attributes
                    .iter()
                    .map(|a| (a.name.clone(), a.value.clone()))
                    .collect();
                let plan = plan.get_or_insert_with(|| self.plan());
                self.attr_changes(plan, n, &changes);
            }
            for a in &t.attributes {
                match &a.value {
                    Some(v) => attrs.insert(a.name.clone(), v.clone()),
                    None => attrs.remove(&a.name),
                };
            }
            expected.insert(n, attrs);
        }
        if let Some(plan) = plan {
            splices.extend(plan.splices);
        }
        let Some(source) = splice(&self.source, &splices) else {
            return Err(HtmlError::invalid_value("restoreAttributes edits overlap"));
        };
        if source == self.source {
            return Ok(Applied::default());
        }
        let mut tree = ident::parse(&source, None, env.budget)?;
        let loose: BTreeSet<NodeId> = expected.keys().copied().collect();
        let Some(pairs) = super::undo::same_but_attributes(&self.tree, &mut tree, &loose) else {
            return Err(HtmlError::new(
                "conflict",
                "restoring these attributes would change the tree around them; it cannot be undone",
            ));
        };
        for (n, m) in pairs {
            let got: BTreeMap<String, String> = tree
                .attrs(m)
                .iter()
                .map(|a| (a.name.clone(), a.value.clone()))
                .collect();
            if got != expected[&n] {
                return Err(HtmlError::new(
                    "conflict",
                    format!(
                        "{}'s start tag would not read back as restored; it cannot be undone",
                        self.id_of(n)
                    ),
                ));
            }
        }
        self.finish(
            frame,
            Draft {
                source,
                tree,
                issues: Vec::new(),
                renamed: Vec::new(),
            },
            env,
            Finish {
                // Routable: checked like any write (CANVAS-AGENT-021), as a reverse.
                inline: InlineMode::Restore,
                lock_attr_exempt: true,
                ..Finish::default()
            },
        )
    }

    fn plan(&self) -> Plan {
        Plan {
            splices: Vec::new(),
            tree: self.tree.clone(),
        }
    }

    /// Commits a plan: the splices (then each fallback text) must parse to the plan's tree.
    fn commit(
        &mut self,
        frame: &str,
        what: &str,
        plan: Plan,
        fallbacks: Vec<Vec<Splice>>,
        env: &mut Env,
        finish: Finish,
    ) -> Result<Applied, HtmlError> {
        self.commit_with(
            frame,
            what,
            plan,
            fallbacks,
            env,
            finish,
            Vec::new(),
            Vec::new(),
        )
    }

    #[allow(clippy::too_many_arguments, clippy::needless_pass_by_value)]
    fn commit_with(
        &mut self,
        frame: &str,
        what: &str,
        plan: Plan,
        fallbacks: Vec<Vec<Splice>>,
        env: &mut Env,
        finish: Finish,
        issues: Vec<Issue>,
        renamed: Vec<RenamedId>,
    ) -> Result<Applied, HtmlError> {
        if plan.splices.is_empty() {
            return Ok(Applied {
                issues,
                ..Applied::default()
            });
        }
        let mut attempts = Vec::new();
        for s in std::iter::once(&plan.splices).chain(fallbacks.iter()) {
            if let Some(text) = splice(&self.source, s)
                && !attempts.contains(&text)
            {
                attempts.push(text);
            }
        }
        let mut draft: Draft = self.settle(attempts, &plan.tree, env, what)?;
        draft.issues = issues;
        draft.renamed = renamed;
        self.finish(frame, draft, env, finish)
    }

    /// Resolves a list of element references (refusing more than 10,000), without repeats,
    /// in tree order.
    fn listed(&self, refs: &[ElementRef], created: &[String]) -> Result<Vec<NodeId>, HtmlError> {
        too_many(refs.len())?;
        if refs.len() == 1 {
            return Ok(vec![self.resolve(&refs[0], created)?]);
        }
        let mut set = BTreeSet::new();
        for r in refs {
            set.insert(self.resolve(r, created)?);
        }
        Ok(self.tree.elements().filter(|n| set.contains(n)).collect())
    }

    /// The listed elements that are not inside another listed one, in tree order.
    fn outermost(&self, refs: &[ElementRef], created: &[String]) -> Result<Vec<NodeId>, HtmlError> {
        if refs.len() == 1 {
            return Ok(vec![self.resolve(&refs[0], created)?]);
        }
        let nodes = self.listed(refs, created)?;
        let set: BTreeSet<NodeId> = nodes.iter().copied().collect();
        Ok(nodes
            .into_iter()
            .filter(|&n| {
                let mut p = self.tree.parent_element(n);
                while let Some(x) = p {
                    if set.contains(&x) {
                        return false;
                    }
                    p = self.tree.parent_element(x);
                }
                true
            })
            .collect())
    }

    /// Splices and intended changes for attribute edits on one element (CANVAS-EL-013).
    /// Each change is `(name, Some(value))` to set or `(name, None)` to remove.
    fn attr_changes(&self, plan: &mut Plan, node: NodeId, changes: &[(String, Option<String>)]) {
        let e = self.tree.el(node);
        let e_attrs = self.tree.el_attrs(e);
        let src = self.source.as_bytes();
        let mut added: Vec<(String, String)> = Vec::new();
        for (name, value) in changes {
            let existing = e_attrs.iter().find(|a| &a.name == name);
            let current = plan.tree.attr(node, name).map(str::to_string);
            if current.as_deref() == value.as_deref() {
                continue;
            }
            match (existing.and_then(|a| a.src), value) {
                (Some(s), Some(v)) => {
                    let (ne, se) = (s.name_end as usize, s.span.end_usize());
                    plan.splices.retain(|x| !(x.start == ne && x.end == se));
                    plan.splices.push(Splice {
                        start: ne,
                        end: se,
                        text: format!("=\"{}\"", escape_attr(v)),
                    });
                    if let Some(a) = plan
                        .tree
                        .attrs_mut(node)
                        .iter_mut()
                        .find(|a| &a.name == name)
                    {
                        a.value.clone_from(v);
                    }
                }
                (Some(s), None) => {
                    let mut from = s.span.start_usize();
                    let tag_start = s.tag as usize;
                    while from > tag_start && is_space(src[from - 1]) {
                        from -= 1;
                    }
                    let (ne, se) = (s.name_end as usize, s.span.end_usize());
                    plan.splices.retain(|x| !(x.start == ne && x.end == se));
                    plan.splices.push(Splice {
                        start: from,
                        end: se,
                        text: String::new(),
                    });
                    plan.tree.retain_el_attrs(node, |a| &a.name != name);
                }
                (None, Some(v)) => {
                    if let Some(a) = added.iter_mut().find(|(n, _)| n == name) {
                        a.1.clone_from(v);
                    } else {
                        added.push((name.clone(), v.clone()));
                    }
                    if let Some(a) = plan
                        .tree
                        .attrs_mut(node)
                        .iter_mut()
                        .find(|a| &a.name == name)
                    {
                        a.value.clone_from(v);
                    } else {
                        plan.tree.push_el_attr(
                            node,
                            Attr {
                                name: name.clone(),
                                value: v.clone(),
                                src: None,
                                prefix: AttrPrefix::None,
                            },
                        );
                    }
                }
                (None, None) => {
                    added.retain(|(n, _)| n != name);
                    plan.tree.retain_el_attrs(node, |a| &a.name != name);
                }
            }
        }
        if added.is_empty() {
            return;
        }
        let text = added.iter().fold(String::new(), |mut t, (n, v)| {
            let _ = write!(t, " {n}=\"{}\"", escape_attr(v));
            t
        });
        if let Some(t) = e.start.or_else(|| e.strays().first().copied()) {
            let ae = t.attrs_end as usize;
            plan.splices.push(Splice {
                start: ae,
                end: ae,
                text,
            });
        } else {
            // An implied element gets an explicit start tag where the parser implied it.
            let at = if e.is("head") {
                self.tree.head_implied_at.unwrap_or(e.anchor) as usize
            } else {
                e.anchor as usize
            };
            plan.splices.push(Splice {
                start: at,
                end: at,
                text: start_tag(&e.name, &added),
            });
        }
    }

    fn set_class(
        &mut self,
        frame: &str,
        node: NodeId,
        add: &[String],
        remove: &[String],
        env: &mut Env,
    ) -> Result<Applied, HtmlError> {
        for c in add.iter().chain(remove) {
            if c.is_empty() || c.chars().any(char::is_whitespace) {
                return Err(HtmlError::invalid_value(format!(
                    "{c:?} is not a class name (non-empty, no whitespace)"
                )));
            }
        }
        let current = self.tree.attr(node, "class").map(str::to_string);
        let mut s = current.clone().unwrap_or_default();
        for r in remove {
            loop {
                let b = s.as_bytes();
                let mut found = None;
                let mut i = 0;
                while i < b.len() {
                    if is_space(b[i]) {
                        i += 1;
                        continue;
                    }
                    let start = i;
                    while i < b.len() && !is_space(b[i]) {
                        i += 1;
                    }
                    if &s[start..i] == r.as_str() {
                        found = Some((start, i));
                        break;
                    }
                }
                let Some((start, end)) = found else { break };
                let mut from = start;
                while from > 0 && is_space(b[from - 1]) {
                    from -= 1;
                }
                let mut to = end;
                if from == 0 {
                    while to < b.len() && is_space(b[to]) {
                        to += 1;
                    }
                }
                s.replace_range(from..to, "");
            }
        }
        for a in add {
            if s.split(|c: char| c.is_ascii_whitespace()).any(|t| t == a) {
                continue;
            }
            if s.trim().is_empty() {
                s.clone_from(a);
            } else {
                s.push(' ');
                s.push_str(a);
            }
        }
        let value = if s.trim().is_empty() { None } else { Some(s) };
        if value == current {
            return Ok(Applied::default());
        }
        let changes = [("class".into(), value)];
        if let Some(applied) = self.try_fast_attr_edit(frame, node, &changes, env)? {
            return Ok(applied);
        }
        let mut plan = self.plan();
        self.attr_changes(&mut plan, node, &changes);
        self.commit(frame, "setClass", plan, Vec::new(), env, Finish::default())
    }

    fn set_style(
        &mut self,
        frame: &str,
        node: NodeId,
        styles: &OrderedMap<Option<String>>,
        important: &[String],
        env: &mut Env,
    ) -> Result<Applied, HtmlError> {
        let important: Vec<String> = important
            .iter()
            .map(|p| style::property_name(p))
            .collect::<Result<_, _>>()?;
        let mut edits = Vec::new();
        for (name, value) in &styles.0 {
            let prop = style::property_name(name)?;
            // spec: a value of only whitespace removes the property, as `''` does.
            let value = value.as_deref().filter(|v| !v.trim().is_empty());
            if let Some(v) = value {
                style::check_value(&prop, v)?;
            }
            edits.push((prop, value.map(str::to_string)));
        }
        let current = self.tree.attr(node, "style").map(str::to_string);
        let mut s = current.clone().unwrap_or_default();
        for (prop, value) in &edits {
            let imp = important.contains(prop);
            s = style::edit_property(&s, prop, value.as_deref().map(|v| (v, imp)));
        }
        if s == current.clone().unwrap_or_default() {
            return Ok(Applied::default());
        }
        // An attribute left with no declaration (only whitespace and `;`) is removed.
        let value = if s
            .trim_matches(|c: char| c.is_ascii_whitespace() || c == ';')
            .is_empty()
        {
            None
        } else {
            Some(s)
        };
        let changes = [("style".into(), value)];
        if let Some(applied) = self.try_fast_attr_edit(frame, node, &changes, env)? {
            return Ok(applied);
        }
        let mut plan = self.plan();
        self.attr_changes(&mut plan, node, &changes);
        self.commit(frame, "setStyle", plan, Vec::new(), env, Finish::default())
    }

    /// Incremental fast path for single-element `restoreAttributes` on an explicit, non-special
    /// HTML start tag: verifies the restored start tag alone through the real HTML5 tokenizer and
    /// shifts downstream spans in place without re-parsing the entire document.
    #[allow(
        clippy::cast_possible_wrap,
        clippy::cast_sign_loss,
        clippy::too_many_lines,
        clippy::many_single_char_names
    )]
    fn try_fast_restore_attrs(
        &mut self,
        frame: &str,
        t: &TagRestore,
        env: &mut Env,
    ) -> Result<Option<Applied>, HtmlError> {
        if !self.tree.ark.is_empty() {
            return Ok(None);
        }
        let conflict = |id: &str, what: &str| {
            HtmlError::new(
                "conflict",
                format!("{id} {what} since the write this reverse undoes; it cannot be undone"),
            )
        };
        let n = match ident::parse_element_id(&t.element) {
            Some(id) => *self
                .by_id
                .get(&id)
                .ok_or_else(|| conflict(&t.element, "was removed"))?,
            None => {
                return Err(HtmlError::invalid_value(format!(
                    "{} is not an element id",
                    t.element
                )));
            }
        };
        let e = self.tree.el(n);
        if e.ns != Namespace::Html
            || e.has_strays()
            || matches!(
                e.name.as_str(),
                "html"
                    | "head"
                    | "body"
                    | "frameset"
                    | "input"
                    | "meta"
                    | "form"
                    | "select"
                    | "table"
                    | "template"
                    | "noscript"
                    | "plaintext"
                    | "a"
                    | "b"
                    | "big"
                    | "code"
                    | "em"
                    | "font"
                    | "i"
                    | "nobr"
                    | "s"
                    | "small"
                    | "strike"
                    | "strong"
                    | "tt"
                    | "u"
            )
        {
            return Ok(None);
        }
        let Some(tag) = e.start else {
            return Err(conflict(&t.element, "lost its start tag"));
        };
        let tag_start = tag.span.start_usize();
        let tag_end = tag.span.end_usize();
        let tag_attrs_end = tag.attrs_end as usize;
        let tag_body_start = tag_start + 1 + e.name.len();
        if tag_body_start > tag_attrs_end || tag_attrs_end >= tag_end {
            return Ok(None);
        }
        let e_attrs = self.tree.el_attrs(e);
        if e_attrs.iter().any(|a| {
            a.src.is_none_or(|s| {
                s.tag != tag.span.start
                    || s.span.start_usize() < tag_body_start
                    || s.span.end_usize() > tag_attrs_end
            })
        }) {
            return Ok(None);
        }
        if t.attributes
            .iter()
            .any(|a| matches!(a.name.as_str(), "is" | "xmlns"))
        {
            return Ok(None);
        }
        let mut expected: BTreeMap<String, String> = e_attrs
            .iter()
            .map(|a| (a.name.clone(), a.value.clone()))
            .collect();
        let new_tag_str = if self.source[tag_start..tag_end] == t.now {
            t.tag.clone()
        } else {
            // Another attribute changed in between: verify each tracked attr's guard, then fall
            // back if not a clean fast splice or build local splices directly.
            for a in &t.attributes {
                if expected.get(&a.name) != a.now.as_ref() {
                    return Err(conflict(&t.element, &format!("had its {} changed", a.name)));
                }
            }
            let src = self.source.as_bytes();
            let mut local_splices: Vec<Splice> = Vec::new();
            let mut added: Vec<(String, String)> = Vec::new();
            for a in &t.attributes {
                let existing = e_attrs.iter().find(|x| x.name == a.name);
                if existing.map(|x| x.value.as_str()) == a.value.as_deref() {
                    continue;
                }
                match (existing.and_then(|x| x.src), &a.value) {
                    (Some(s), Some(v)) => {
                        local_splices.push(Splice {
                            start: s.name_end as usize - tag_start,
                            end: s.span.end_usize() - tag_start,
                            text: format!("=\"{}\"", escape_attr(v)),
                        });
                    }
                    (Some(s), None) => {
                        let mut from = s.span.start_usize();
                        let st = s.tag as usize;
                        while from > st && is_space(src[from - 1]) {
                            from -= 1;
                        }
                        local_splices.push(Splice {
                            start: from - tag_start,
                            end: s.span.end_usize() - tag_start,
                            text: String::new(),
                        });
                    }
                    (None, Some(v)) => added.push((a.name.clone(), v.clone())),
                    (None, None) => {}
                }
            }
            if !added.is_empty() {
                let text = added.iter().fold(String::new(), |mut out, (name, val)| {
                    let _ = write!(out, " {name}=\"{}\"", escape_attr(val));
                    out
                });
                local_splices.push(Splice {
                    start: tag_attrs_end - tag_start,
                    end: tag_attrs_end - tag_start,
                    text,
                });
            }
            let Some(spliced) = splice(&self.source[tag_start..tag_end], &local_splices) else {
                return Ok(None);
            };
            spliced
        };
        for a in &t.attributes {
            match &a.value {
                Some(v) => expected.insert(a.name.clone(), v.clone()),
                None => expected.remove(&a.name),
            };
        }
        if new_tag_str == self.source[tag_start..tag_end] {
            return Ok(Some(Applied::default()));
        }
        let old_tag_len = tag_end - tag_start;
        let new_source_len = self.source.len() - old_tag_len + new_tag_str.len();
        if new_source_len > limits::SOURCE_BYTES {
            return Ok(None);
        }

        // Verify the restored start tag alone through the real HTML5 tokenizer.
        env.budget.parse(new_tag_str.len())?;
        let mut tok = super::tokenizer::Tokenizer::new(&new_tag_str);
        let first = tok.next_token();
        let second = tok.next_token();
        let (super::tokenizer::Token::StartTag(parsed_tag), super::tokenizer::Token::Eof { .. }) =
            (first, second)
        else {
            return Ok(None);
        };
        if parsed_tag.span.start != 0
            || parsed_tag.span.end_usize() != new_tag_str.len()
            || parsed_tag.name != e.name
            || parsed_tag.self_closing != tag.self_closing
        {
            return Ok(None);
        }
        let mut new_attrs: Vec<Attr> = Vec::with_capacity(parsed_tag.attrs.len());
        for a in parsed_tag.attrs {
            if new_attrs.iter().any(|x| x.name == a.name) {
                continue;
            }
            let base = tag.span.start;
            new_attrs.push(Attr {
                name: a.name,
                value: a.value,
                src: Some(AttrSrc::new(
                    base,
                    Span {
                        start: base + a.span.start,
                        end: base + a.span.end,
                    },
                    Span {
                        start: base + a.name_span.start,
                        end: base + a.name_span.end,
                    },
                    a.value_span.map(|v| Span {
                        start: base + v.start,
                        end: base + v.end,
                    }),
                    a.quote,
                )),
                prefix: AttrPrefix::None,
            });
        }
        let got: BTreeMap<String, String> = new_attrs
            .iter()
            .map(|a| (a.name.clone(), a.value.clone()))
            .collect();
        if got != expected {
            return Ok(None);
        }

        // Lock check with `lock_attr_exempt = true` (matching `restore_attributes`).
        let only_lock_attr = e_attrs
            .iter()
            .filter(|a| a.name != "data-uo-locked")
            .map(|a| (&a.name, &a.value))
            .eq(new_attrs
                .iter()
                .filter(|a| a.name != "data-uo-locked")
                .map(|a| (&a.name, &a.value)));
        if !env.consequential && !only_lock_attr {
            let mut is_locked = env.frame_locked;
            if !is_locked {
                let mut cur = Some(n);
                while let Some(c) = cur {
                    if self.tree.attr(c, "data-uo-locked") == Some("true") {
                        is_locked = true;
                        break;
                    }
                    cur = self.tree.parent_element(c);
                }
            }
            if is_locked {
                return Err(super::doc::locked_error(self.tree.el(n).id, "changes"));
            }
        }

        // Inline-data check as `InlineMode::Restore` (includes `env.retired`).
        if super::guard::may_add_inline_data_splice(
            &self.source,
            tag_start,
            old_tag_len,
            &new_tag_str,
        ) {
            let mut candidate = String::with_capacity(new_source_len);
            candidate.push_str(&self.source[..tag_start]);
            candidate.push_str(&new_tag_str);
            candidate.push_str(&self.source[tag_end..]);
            let extra = env.held_extra.map(|f| f());
            let mut held: Vec<&str> = vec![&self.source];
            held.extend_from_slice(env.held);
            if let Some(extra) = &extra {
                held.extend(extra.iter().map(String::as_str));
            }
            held.extend_from_slice(env.retired);
            super::guard::check_inline_data(&candidate, held.as_slice())?;
        }

        let (cp, cs) = super::doc::common_ends(&self.source[tag_start..tag_end], &new_tag_str);
        env.budget.write(new_tag_str.len() - cp - cs)?;

        let edit_size = super::guard::edit_size_for_splice(
            &self.source,
            self.flags.is_ascii(),
            tag_start,
            old_tag_len,
            &new_tag_str,
        );
        let check_retired =
            super::guard::may_have_inline_data_in_range(&self.source, tag_start, tag_end);
        let old_source_for_retired = check_retired.then(|| self.source.clone());

        let el_id = self.id_of(n);
        let old_map: BTreeMap<&str, &str> = e_attrs
            .iter()
            .map(|a| (a.name.as_str(), a.value.as_str()))
            .collect();
        let new_map: BTreeMap<&str, &str> = new_attrs
            .iter()
            .map(|a| (a.name.as_str(), a.value.as_str()))
            .collect();
        let names: BTreeSet<&str> = old_map.keys().chain(new_map.keys()).copied().collect();
        let attributes: Vec<super::ops::AttrRestore> = names
            .into_iter()
            .filter(|k| old_map.get(k) != new_map.get(k))
            .map(|k| super::ops::AttrRestore {
                name: k.to_string(),
                now: new_map.get(k).map(|v| (*v).to_string()),
                value: old_map.get(k).map(|v| (*v).to_string()),
            })
            .collect();
        let attrs_changed = old_map != new_map;
        let reverse_op = ElementOp::RestoreAttributes {
            frame: frame.to_string(),
            elements: vec![TagRestore {
                element: el_id.clone(),
                now: new_tag_str.clone(),
                tag: self.source[tag_start..tag_end].to_string(),
                attributes,
            }],
        };

        let delta = new_tag_str.len() as isize - old_tag_len as isize;
        let new_tag_end = (tag_end as isize + delta) as usize;
        let new_start = TagSrc {
            span: Span::new(tag_start, new_tag_end),
            attrs_end: tag.span.start + parsed_tag.attrs_end,
            self_closing: parsed_tag.self_closing,
        };
        #[cfg(test)]
        let before_snapshot = self.clone();

        self.tree.shift_spans_from(tag_end, delta);
        self.tree.el_mut(n).start = Some(new_start);
        self.tree.set_el_attrs(n, new_attrs);
        self.flags
            .note_splice(&self.source, tag_start, old_tag_len, &new_tag_str);
        self.source.replace_range(tag_start..tag_end, &new_tag_str);
        let retired = old_source_for_retired
            .map(|old| super::guard::retired_data(&old, &self.source))
            .unwrap_or_default();

        #[cfg(test)]
        {
            let mut check_budget = super::error::Budget::new();
            let mut fresh = ident::parse(&self.source, None, &mut check_budget)
                .expect("fast restoreAttributes produced unparseable HTML");
            assert!(
                super::doc::carry_ids(&self.tree, &mut fresh),
                "fast restoreAttributes diverged from full parse"
            );
            assert_eq!(
                reverse_op,
                super::undo::reverse_of(frame, &before_snapshot, self)
            );
            assert_eq!(
                edit_size,
                super::guard::edit_size(&before_snapshot.source, &self.source)
            );
        }

        let changed_list = if attrs_changed {
            vec![el_id]
        } else {
            Vec::new()
        };
        Ok(Some(Applied {
            reverse: vec![reverse_op],
            created: Vec::new(),
            changes: super::ops::ElementChanges {
                changed: changed_list,
                ..super::ops::ElementChanges::default()
            },
            issues: Vec::new(),
            changed: true,
            edit_size: Some(edit_size),
            retired,
        }))
    }

    /// Incremental fast path for single-element attribute edits on an explicit, non-special HTML
    /// start tag: verifies the modified start tag alone through the real HTML5 tokenizer and
    /// shifts downstream byte spans in place instead of re-parsing the entire document.
    /// Returns `Ok(None)` to fall back to the full `settle` + `finish` path for any special case.
    fn try_fast_attr_edit(
        &mut self,
        frame: &str,
        node: NodeId,
        changes: &[(String, Option<String>)],
        env: &mut Env,
    ) -> Result<Option<Applied>, HtmlError> {
        self.try_fast_attr_edit_opts(frame, node, changes, env, false, false)
    }

    #[allow(
        clippy::cast_possible_wrap,
        clippy::cast_sign_loss,
        clippy::too_many_lines
    )]
    fn try_fast_attr_edit_opts(
        &mut self,
        frame: &str,
        node: NodeId,
        changes: &[(String, Option<String>)],
        env: &mut Env,
        lock_attr_exempt: bool,
        skip_reverse: bool,
    ) -> Result<Option<Applied>, HtmlError> {
        if !self.tree.ark.is_empty() {
            return Ok(None);
        }
        let e = self.tree.el(node);
        if e.ns != Namespace::Html
            || e.has_strays()
            || matches!(
                e.name.as_str(),
                "html"
                    | "head"
                    | "body"
                    | "frameset"
                    | "input"
                    | "meta"
                    | "form"
                    | "select"
                    | "table"
                    | "template"
                    | "noscript"
                    | "plaintext"
                    // WHATWG active formatting elements may be reconstructed across multiple
                    // nodes sharing a single start tag or participate in Noah's Ark matching.
                    | "a"
                    | "b"
                    | "big"
                    | "code"
                    | "em"
                    | "font"
                    | "i"
                    | "nobr"
                    | "s"
                    | "small"
                    | "strike"
                    | "strong"
                    | "tt"
                    | "u"
            )
        {
            return Ok(None);
        }
        let Some(tag) = e.start else {
            return Ok(None);
        };
        let tag_start = tag.span.start_usize();
        let tag_end = tag.span.end_usize();
        let tag_attrs_end = tag.attrs_end as usize;
        let tag_body_start = tag_start + 1 + e.name.len();
        if tag_body_start > tag_attrs_end || tag_attrs_end >= tag_end {
            return Ok(None);
        }
        let e_attrs = self.tree.el_attrs(e);
        if e_attrs.iter().any(|a| {
            a.src.is_none_or(|s| {
                s.tag != tag.span.start
                    || s.span.start_usize() < tag_body_start
                    || s.span.end_usize() > tag_attrs_end
            })
        }) {
            return Ok(None);
        }
        if changes
            .iter()
            .any(|(name, _)| matches!(name.as_str(), "is" | "xmlns"))
        {
            return Ok(None);
        }

        // Build splices and expected attrs for this single element without cloning `self.tree`.
        let src = self.source.as_bytes();
        let mut expected_attrs: Vec<(String, String)> = e_attrs
            .iter()
            .map(|a| (a.name.clone(), a.value.clone()))
            .collect();
        let mut splices: Vec<Splice> = Vec::new();
        let mut added: Vec<(String, String)> = Vec::new();
        for (name, value) in changes {
            let existing = e_attrs.iter().find(|a| &a.name == name);
            let current = expected_attrs
                .iter()
                .find(|(n, _)| n == name)
                .map(|(_, v)| v.as_str());
            if current == value.as_deref() {
                continue;
            }
            match (existing.and_then(|a| a.src), value) {
                (Some(s), Some(v)) => {
                    let (ne, se) = (s.name_end as usize, s.span.end_usize());
                    splices.retain(|x| !(x.start == ne && x.end == se));
                    splices.push(Splice {
                        start: ne,
                        end: se,
                        text: format!("=\"{}\"", escape_attr(v)),
                    });
                    if let Some((_, cur)) = expected_attrs.iter_mut().find(|(n, _)| n == name) {
                        cur.clone_from(v);
                    }
                }
                (Some(s), None) => {
                    let mut from = s.span.start_usize();
                    let st = s.tag as usize;
                    while from > st && is_space(src[from - 1]) {
                        from -= 1;
                    }
                    let (ne, se) = (s.name_end as usize, s.span.end_usize());
                    splices.retain(|x| !(x.start == ne && x.end == se));
                    splices.push(Splice {
                        start: from,
                        end: se,
                        text: String::new(),
                    });
                    expected_attrs.retain(|(n, _)| n != name);
                }
                (None, Some(v)) => {
                    if let Some((_, cur)) = added.iter_mut().find(|(n, _)| n == name) {
                        cur.clone_from(v);
                    } else {
                        added.push((name.clone(), v.clone()));
                    }
                    match expected_attrs.iter_mut().find(|(n, _)| n == name) {
                        Some((_, cur)) => cur.clone_from(v),
                        None => expected_attrs.push((name.clone(), v.clone())),
                    }
                }
                (None, None) => {
                    added.retain(|(n, _)| n != name);
                    expected_attrs.retain(|(n, _)| n != name);
                }
            }
        }
        if !added.is_empty() {
            let text = added.iter().fold(String::new(), |mut t, (n, v)| {
                let _ = write!(t, " {n}=\"{}\"", escape_attr(v));
                t
            });
            splices.push(Splice {
                start: tag_attrs_end,
                end: tag_attrs_end,
                text,
            });
        }
        if splices.is_empty() {
            return Ok(Some(Applied::default()));
        }
        if splices
            .iter()
            .any(|s| s.start < tag_body_start || s.end > tag_attrs_end)
        {
            return Ok(None);
        }
        // Splice only the start tag slice (tens of bytes) instead of cloning the whole source.
        let local_splices: Vec<Splice> = splices
            .into_iter()
            .map(|s| Splice {
                start: s.start - tag_start,
                end: s.end - tag_start,
                text: s.text,
            })
            .collect();
        let old_tag_len = tag_end - tag_start;
        let Some(new_tag_str) = splice(&self.source[tag_start..tag_end], &local_splices) else {
            return Ok(None);
        };
        if new_tag_str == self.source[tag_start..tag_end] {
            return Ok(Some(Applied::default()));
        }
        let new_source_len = self.source.len() - old_tag_len + new_tag_str.len();
        if new_source_len > limits::SOURCE_BYTES {
            return Ok(None);
        }

        let delta = new_tag_str.len() as isize - old_tag_len as isize;
        let new_tag_end = (tag_end as isize + delta) as usize;

        // Verify the spliced start tag alone through the real HTML5 tokenizer.
        env.budget.parse(new_tag_str.len())?;
        let mut tok = super::tokenizer::Tokenizer::new(&new_tag_str);
        let first = tok.next_token();
        let second = tok.next_token();
        let (super::tokenizer::Token::StartTag(parsed_tag), super::tokenizer::Token::Eof { .. }) =
            (first, second)
        else {
            return Ok(None);
        };
        if parsed_tag.span.start != 0
            || parsed_tag.span.end_usize() != new_tag_str.len()
            || parsed_tag.name != e.name
            || parsed_tag.self_closing != tag.self_closing
        {
            return Ok(None);
        }
        // Deduplicate attributes first-wins, matching `builder.rs`.
        let mut new_attrs: Vec<Attr> = Vec::with_capacity(parsed_tag.attrs.len());
        for a in parsed_tag.attrs {
            if new_attrs.iter().any(|x| x.name == a.name) {
                continue;
            }
            let base = tag.span.start;
            new_attrs.push(Attr {
                name: a.name,
                value: a.value,
                src: Some(AttrSrc::new(
                    base,
                    Span {
                        start: base + a.span.start,
                        end: base + a.span.end,
                    },
                    Span {
                        start: base + a.name_span.start,
                        end: base + a.name_span.end,
                    },
                    a.value_span.map(|v| Span {
                        start: base + v.start,
                        end: base + v.end,
                    }),
                    a.quote,
                )),
                prefix: AttrPrefix::None,
            });
        }
        if new_attrs.len() != expected_attrs.len()
            || !new_attrs
                .iter()
                .zip(&expected_attrs)
                .all(|(a, (n, v))| a.name == *n && a.value == *v)
        {
            return Ok(None);
        }

        // Exact lock check matching `FrameDoc::check_locks`: only `node` changed.
        let only_lock_attr =
            lock_attr_exempt && changes.iter().all(|(name, _)| name == "data-uo-locked");
        if !env.consequential && !only_lock_attr {
            let mut is_locked = env.frame_locked;
            if !is_locked {
                let mut cur = Some(node);
                while let Some(c) = cur {
                    if self.tree.attr(c, "data-uo-locked") == Some("true") {
                        is_locked = true;
                        break;
                    }
                    cur = self.tree.parent_element(c);
                }
            }
            if is_locked {
                return Err(super::doc::locked_error(self.tree.el(node).id, "changes"));
            }
        }

        // Exact inline-data check (fast O(new_tag_str.len()) bailout without cloning `self.source`).
        if super::guard::may_add_inline_data_splice(
            &self.source,
            tag_start,
            old_tag_len,
            &new_tag_str,
        ) {
            let mut candidate = String::with_capacity(new_source_len);
            candidate.push_str(&self.source[..tag_start]);
            candidate.push_str(&new_tag_str);
            candidate.push_str(&self.source[tag_end..]);
            let extra = env.held_extra.map(|f| f());
            let mut held: Vec<&str> = vec![&self.source];
            held.extend_from_slice(env.held);
            if let Some(extra) = &extra {
                held.extend(extra.iter().map(String::as_str));
            }
            super::guard::check_inline_data(&candidate, held.as_slice())?;
        }

        let (cp, cs) = super::doc::common_ends(&self.source[tag_start..tag_end], &new_tag_str);
        env.budget.write(new_tag_str.len() - cp - cs)?;

        let edit_size = super::guard::edit_size_for_splice(
            &self.source,
            self.flags.is_ascii(),
            tag_start,
            old_tag_len,
            &new_tag_str,
        );
        let check_retired =
            super::guard::may_have_inline_data_in_range(&self.source, tag_start, tag_end);
        let old_source_for_retired = check_retired.then(|| self.source.clone());

        // Build exact `RestoreAttributes` reverse matching `undo::attributes_reverse`.
        let el_id = self.id_of(node);
        let reverse = if skip_reverse {
            Vec::new()
        } else {
            let old_map: BTreeMap<&str, &str> = self
                .tree
                .attrs(node)
                .iter()
                .map(|a| (a.name.as_str(), a.value.as_str()))
                .collect();
            let new_map: BTreeMap<&str, &str> = new_attrs
                .iter()
                .map(|a| (a.name.as_str(), a.value.as_str()))
                .collect();
            let names: BTreeSet<&str> = old_map.keys().chain(new_map.keys()).copied().collect();
            let attributes: Vec<super::ops::AttrRestore> = names
                .into_iter()
                .filter(|k| old_map.get(k) != new_map.get(k))
                .map(|k| super::ops::AttrRestore {
                    name: k.to_string(),
                    now: new_map.get(k).map(|v| (*v).to_string()),
                    value: old_map.get(k).map(|v| (*v).to_string()),
                })
                .collect();
            vec![ElementOp::RestoreAttributes {
                frame: frame.to_string(),
                elements: vec![super::ops::TagRestore {
                    element: el_id.clone(),
                    now: new_tag_str.clone(),
                    tag: self.source[tag_start..tag_end].to_string(),
                    attributes,
                }],
            }]
        };

        // Update tree spans and element in place.
        let new_start = TagSrc {
            span: Span::new(tag_start, new_tag_end),
            attrs_end: tag.span.start + parsed_tag.attrs_end,
            self_closing: parsed_tag.self_closing,
        };
        #[cfg(test)]
        let (before_snapshot, e_name_dbg) = (self.clone(), self.tree.el(node).name.clone());

        self.tree.shift_spans_from(tag_end, delta);
        self.tree.el_mut(node).start = Some(new_start);
        self.tree.set_el_attrs(node, new_attrs);
        self.flags
            .note_splice(&self.source, tag_start, old_tag_len, &new_tag_str);
        self.source.replace_range(tag_start..tag_end, &new_tag_str);
        let retired = old_source_for_retired
            .map(|old| super::guard::retired_data(&old, &self.source))
            .unwrap_or_default();

        #[cfg(test)]
        {
            let mut check_budget = super::error::Budget::new();
            let mut fresh = ident::parse(&self.source, None, &mut check_budget)
                .expect("fast attr path produced unparseable HTML");
            assert!(
                super::doc::carry_ids(&self.tree, &mut fresh),
                "fast attr path diverged from full parse: tag={:?} new_tag={:?} src={:?}",
                e_name_dbg,
                &self.source[tag_start..new_tag_end],
                self.source
            );
            assert_eq!(self.tree.head_implied_at, fresh.head_implied_at);
            assert_eq!(self.tree.nodes.len(), fresh.nodes.len());
            for (i, (a, b)) in self.tree.nodes.iter().zip(&fresh.nodes).enumerate() {
                if let (NodeData::Element(_), NodeData::Element(_)) = (&a.data, &b.data) {
                    let ea = self.tree.el(i as NodeId);
                    let eb = fresh.el(i as NodeId);
                    assert_eq!(ea.start, eb.start);
                    assert_eq!(ea.end(), eb.end());
                    assert_eq!(ea.anchor, eb.anchor);
                    assert_eq!(ea.closed_at, eb.closed_at);
                }
            }
            if !skip_reverse {
                assert_eq!(
                    reverse[0],
                    super::undo::reverse_of(frame, &before_snapshot, self)
                );
            }
            assert_eq!(
                edit_size,
                super::guard::edit_size(&before_snapshot.source, &self.source)
            );
        }

        Ok(Some(Applied {
            reverse,
            created: Vec::new(),
            changes: super::ops::ElementChanges {
                changed: vec![el_id],
                ..super::ops::ElementChanges::default()
            },
            issues: Vec::new(),
            changed: true,
            edit_size: Some(edit_size),
            retired,
        }))
    }

    fn set_text(
        &mut self,
        frame: &str,
        node: NodeId,
        index: usize,
        text: &str,
        env: &mut Env,
    ) -> Result<Applied, HtmlError> {
        let children = &self.tree.node(node).children;
        let Some(&child) = children.get(index) else {
            return Err(HtmlError::invalid_value(format!(
                "{} has no child node at index {index}",
                self.id_of(node)
            )));
        };
        let Some(td) = self.tree.text(child) else {
            return Err(HtmlError::invalid_value(format!(
                "the child node at index {index} of {} is not text",
                self.id_of(node)
            )));
        };
        if text.is_empty() {
            return Err(HtmlError::invalid_value("setText needs a non-empty text"));
        }
        let mode = text_mode(&self.tree, node);
        let e = self.tree.el(node);
        if e.ns == Namespace::Html && (e.name == "script" || e.name == "style") {
            let lower = text.to_ascii_lowercase();
            if lower.contains(&format!("</{}", e.name)) {
                return Err(HtmlError::invalid_structure(format!(
                    "setText: the text of {} may not contain </{}",
                    self.id_of(node),
                    e.name
                )));
            }
        }
        if td.text == text {
            return Ok(Applied::default());
        }
        let written = escape_text(text, mode);
        let single_span = (td.spans.len() == 1).then(|| td.spans[0]);
        if let Some(span) = single_span
            && let Some(applied) =
                self.try_fast_text_edit(frame, node, child, mode, span, text, &written, env)?
        {
            return Ok(applied);
        }
        let spans = &self.tree.text(child).expect("checked").spans;
        let mut plan = self.plan();
        if let Some(td) = plan.tree.text_mut(child) {
            td.text = text.to_string();
        }
        let first = spans.first().map_or(0, |s| s.start_usize());
        let contiguous = spans.windows(2).all(|w| w[0].end == w[1].start);
        if contiguous {
            plan.splices.push(Splice {
                start: first,
                end: spans.last().map_or(first, |s| s.end_usize()),
                text: written.clone(),
            });
        } else {
            for (i, sp) in spans.iter().enumerate() {
                plan.splices.push(Splice {
                    start: sp.start_usize(),
                    end: sp.end_usize(),
                    text: if i == 0 {
                        written.clone()
                    } else {
                        String::new()
                    },
                });
            }
        }
        let mut fallback = plan.splices.clone();
        if let Some(s) = fallback.first_mut() {
            s.text.insert(0, '\n');
        }
        self.commit(
            frame,
            "setText",
            plan,
            vec![fallback],
            env,
            Finish::default(),
        )
    }

    /// Incremental fast path for `setText` on a single text child spanning the entire body of an
    /// explicit normal HTML element (`<h3>Old</h3>` → `<h3>New</h3>`): updates the span in place
    /// and constructs the exact `restoreRegion` reverse without re-parsing the whole document.
    #[allow(clippy::too_many_arguments)]
    fn try_fast_text_edit(
        &mut self,
        frame: &str,
        node: NodeId,
        child: NodeId,
        mode: TextMode,
        span: Span,
        text: &str,
        written: &str,
        env: &mut Env,
    ) -> Result<Option<Applied>, HtmlError> {
        self.try_fast_text_edit_opts(frame, node, child, mode, span, text, written, false, env)
    }

    /// Incremental fast path for replacing a single text child of an explicit normal HTML element
    /// in place. When `restore_inline` is true, `env.retired` is included in held inline data.
    #[allow(
        clippy::too_many_arguments,
        clippy::cast_possible_wrap,
        clippy::cast_sign_loss
    )]
    pub(crate) fn try_fast_text_edit_opts(
        &mut self,
        frame: &str,
        node: NodeId,
        child: NodeId,
        mode: TextMode,
        span: Span,
        text: &str,
        written: &str,
        restore_inline: bool,
        env: &mut Env,
    ) -> Result<Option<Applied>, HtmlError> {
        if mode != TextMode::Normal
            || !self.tree.ark.is_empty()
            || text.contains(['\r', '\0'])
            || text.starts_with('\n')
        {
            return Ok(None);
        }
        let e = self.tree.el(node);
        if e.ns != Namespace::Html
            || e.has_strays()
            || matches!(
                e.name.as_str(),
                "html"
                    | "head"
                    | "body"
                    | "frameset"
                    | "table"
                    | "tbody"
                    | "thead"
                    | "tfoot"
                    | "tr"
                    | "colgroup"
                    | "select"
                    | "optgroup"
                    | "pre"
                    | "textarea"
                    | "listing"
                    | "noscript"
                    | "template"
            )
        {
            return Ok(None);
        }
        if span.start >= span.end {
            return Ok(None);
        }
        let (Some(start_tag), Some(end_tag)) = (e.start, e.end()) else {
            return Ok(None);
        };
        if start_tag.span.end != span.start || end_tag.start != span.end {
            return Ok(None);
        }
        if self.tree.node(node).children.len() != 1 {
            return Ok(None);
        }

        let s0 = span.start_usize();
        let s1 = span.end_usize();
        let old_len = s1 - s0;
        let new_len = self.source.len() - old_len + written.len();
        if new_len > limits::SOURCE_BYTES {
            return Ok(None);
        }

        // Charge parse budget for the verified written text slice.
        env.budget.parse(written.len())?;

        // Exact lock check: only `node` changed.
        if !env.consequential {
            let mut is_locked = env.frame_locked;
            if !is_locked {
                let mut cur = Some(node);
                while let Some(c) = cur {
                    if self.tree.attr(c, "data-uo-locked") == Some("true") {
                        is_locked = true;
                        break;
                    }
                    cur = self.tree.parent_element(c);
                }
            }
            if is_locked {
                return Err(super::doc::locked_error(self.tree.el(node).id, "changes"));
            }
        }

        if super::guard::may_add_inline_data_splice(&self.source, s0, old_len, written) {
            let mut candidate = String::with_capacity(new_len);
            candidate.push_str(&self.source[..s0]);
            candidate.push_str(written);
            candidate.push_str(&self.source[s1..]);
            let extra = env.held_extra.map(|f| f());
            let mut held: Vec<&str> = vec![&self.source];
            held.extend_from_slice(env.held);
            if let Some(extra) = &extra {
                held.extend(extra.iter().map(String::as_str));
            }
            if restore_inline {
                held.extend_from_slice(env.retired);
            }
            super::guard::check_inline_data(&candidate, held.as_slice())?;
        }

        let (cp, cs) = super::doc::common_ends(&self.source[s0..s1], written);
        env.budget.write(written.len() - cp - cs)?;

        let edit_size = super::guard::edit_size_for_splice(
            &self.source,
            self.flags.is_ascii(),
            s0,
            old_len,
            written,
        );
        let check_retired = super::guard::may_have_inline_data_in_range(&self.source, s0, s1);
        let old_source_for_retired = check_retired.then(|| self.source.clone());

        let delta = written.len() as isize - old_len as isize;
        let new_s1 = (s1 as isize + delta) as usize;
        let el_id = self.id_of(node);
        let rp = s0 + cp;
        let old_mid = self.source[rp..s1 - cs].to_string();

        #[cfg(test)]
        let before_snapshot = self.clone();

        self.flags.note_splice(&self.source, s0, old_len, written);
        self.source.replace_range(s0..s1, written);
        let retired = old_source_for_retired
            .map(|old| super::guard::retired_data(&old, &self.source))
            .unwrap_or_default();

        self.tree.shift_spans_from(s1, delta);
        if let Some(td) = self.tree.text_mut(child) {
            td.text = text.to_string();
            td.spans[0] = Span::new(s0, new_s1);
        }

        // Exact `restoreRegion` reverse matching `undo::region_reverse`.
        let edit = super::ops::SourceEdit {
            offset: rp,
            length: written.len() - cp - cs,
            text: old_mid,
        };
        let reverse_op = ElementOp::RestoreRegion {
            frame: frame.to_string(),
            edit,
            ids: self.element_id_runs(),
            state: super::undo::fingerprint_runs(&self.source, self.id_runs_slice()),
            region: Some(Box::new(super::ops::RegionGuard {
                at: s0,
                from: Some(super::ops::Boundary {
                    element: el_id.clone(),
                    edge: super::ops::Edge::AfterOpen,
                    parent: Some(el_id.clone()),
                }),
                to: Some(super::ops::Boundary {
                    element: el_id.clone(),
                    edge: super::ops::Edge::Close,
                    parent: Some(el_id.clone()),
                }),
                text: self.source[s0..new_s1].to_string(),
                now: Some(Vec::new()),
                ids: Vec::new(),
            })),
        };

        #[cfg(test)]
        {
            let mut check_budget = super::error::Budget::new();
            let mut fresh = ident::parse(&self.source, None, &mut check_budget)
                .expect("fast text path produced unparseable HTML");
            assert!(
                super::doc::carry_ids(&self.tree, &mut fresh),
                "fast text path diverged from full parse"
            );
            assert_eq!(self.tree.head_implied_at, fresh.head_implied_at);
            assert_eq!(self.tree.nodes.len(), fresh.nodes.len());
            for (i, (a, b)) in self.tree.nodes.iter().zip(&fresh.nodes).enumerate() {
                match (&a.data, &b.data) {
                    (NodeData::Element(_), NodeData::Element(_)) => {
                        let ea = self.tree.el(i as NodeId);
                        let eb = fresh.el(i as NodeId);
                        assert_eq!(ea.start, eb.start);
                        assert_eq!(ea.end(), eb.end());
                        assert_eq!(ea.anchor, eb.anchor);
                        assert_eq!(ea.closed_at, eb.closed_at);
                    }
                    (NodeData::Text(_), NodeData::Text(_)) => {
                        let ta = self.tree.text(i as NodeId).unwrap();
                        let tb = fresh.text(i as NodeId).unwrap();
                        assert_eq!(ta.text, tb.text);
                        assert_eq!(ta.spans, tb.spans);
                    }
                    _ => {}
                }
            }
            assert_eq!(
                edit_size,
                super::guard::edit_size(&before_snapshot.source, &self.source)
            );
            let _ = &reverse_op;
        }

        Ok(Some(Applied {
            reverse: vec![reverse_op],
            created: Vec::new(),
            changes: super::ops::ElementChanges {
                changed: vec![el_id],
                ..super::ops::ElementChanges::default()
            },
            issues: Vec::new(),
            changed: true,
            edit_size: Some(edit_size),
            retired,
        }))
    }

    /// Strips the given HTML and parses it in a context.
    #[allow(clippy::unused_self)]
    fn written_fragment(
        &self,
        html: &str,
        ctx: &FragmentContext,
        env: &mut Env,
    ) -> Result<(ident::Stripped, Tree), HtmlError> {
        op_html_size(html)?;
        let stripped = ident::strip(html, Some(ctx), env.budget)?;
        let tree = match stripped.tree {
            Some(tree) => tree,
            None => ident::parse(&stripped.text, Some(ctx), env.budget)?,
        };
        Ok((
            ident::Stripped {
                tree: None,
                ..stripped
            },
            tree,
        ))
    }

    fn raw_text_check(&self, node: NodeId, html: &str, what: &str) -> Result<(), HtmlError> {
        let e = self.tree.el(node);
        if e.ns == Namespace::Html
            && (e.name == "script" || e.name == "style")
            && html.to_ascii_lowercase().contains(&format!("</{}", e.name))
        {
            return Err(HtmlError::invalid_structure(format!(
                "{what}: the text of {} may not contain </{}",
                self.id_of(node),
                e.name
            )));
        }
        Ok(())
    }

    fn serialized(f: &Tree, nodes: &[NodeId]) -> String {
        nodes.iter().map(|&n| outer_html(f, n)).collect()
    }

    fn replace_children(
        &mut self,
        frame: &str,
        node: NodeId,
        html: &str,
        env: &mut Env,
    ) -> Result<Applied, HtmlError> {
        let e = self.tree.el(node);
        if is_void_element(e.ns, &e.name) {
            return Err(HtmlError::invalid_structure(format!(
                "replaceChildren: {} is a void element and has no children",
                self.id_of(node)
            )));
        }
        self.raw_text_check(node, html, "replaceChildren")?;
        let ctx = self.fragment_context(node);
        let (stripped, f) = self.written_fragment(html, &ctx, env)?;
        let start = self.tree.content_start(node);
        let end = self.tree.content_end(node).max(start);
        let region_nodes: Vec<NodeId> = self
            .tree
            .elements_from(node)
            .filter(|&n| n != node)
            .collect();
        let region = Region::new(
            &self.tree,
            &self.source,
            start..end,
            &region_nodes,
            &stripped.text,
        );
        let tops = fragment_nodes(&f);
        check_as_written(&f, &tops, "replaceChildren", &self.id_of(node))?;
        let f_elements: Vec<NodeId> = tops
            .iter()
            .flat_map(|&t| f.elements_from(t).collect::<Vec<_>>())
            .collect();
        let (ids, issues) = ident::identify(
            &f,
            &f_elements,
            &stripped.claims,
            stripped.text.len(),
            &region,
            None,
        );
        let id_map: BTreeMap<NodeId, u32> = f_elements.iter().copied().zip(ids).collect();
        let mut plan = self.plan();
        for c in plan.tree.node(node).children.clone() {
            plan.tree.detach(c);
        }
        for n in graft(&mut plan.tree, &f, &tops, &id_map) {
            let len = plan.tree.node(node).children.len();
            plan.tree.insert_at(node, len, n);
        }
        plan.splices.push(Splice {
            start,
            end,
            text: stripped.text.clone(),
        });
        let mut fallbacks = Vec::new();
        if text_mode(&self.tree, node) == TextMode::Normal {
            fallbacks.push(vec![Splice {
                start,
                end,
                text: Self::serialized(&f, &tops),
            }]);
        }
        let region_ids = region.ids.clone();
        self.commit_with(
            frame,
            "replaceChildren",
            plan,
            fallbacks,
            env,
            Finish {
                region: Some(region_ids),
                ..Finish::default()
            },
            [stripped.issues, issues].concat(),
            Vec::new(),
        )
    }

    fn replace_element(
        &mut self,
        frame: &str,
        node: NodeId,
        html: &str,
        env: &mut Env,
    ) -> Result<Applied, HtmlError> {
        let e = self.tree.el(node);
        if e.ns == Namespace::Html && matches!(e.name.as_str(), "html" | "head" | "body") {
            return Err(HtmlError::invalid_structure(format!(
                "replaceElement: {} ({}) cannot be replaced; use setDocument",
                self.id_of(node),
                e.name
            )));
        }
        let Some(parent) = self.tree.parent_element(node) else {
            return Err(HtmlError::invalid_structure(
                "replaceElement: the root cannot be replaced",
            ));
        };
        let (old_id, ns, name) = (e.id, e.ns, e.name.clone());
        let ctx = self.fragment_context(parent);
        let (stripped, f) = self.written_fragment(html, &ctx, env)?;
        let range = self.tree.outer_range(node);
        let region_nodes: Vec<NodeId> = self.tree.elements_from(node).collect();
        let region = Region::new(
            &self.tree,
            &self.source,
            range.clone(),
            &region_nodes,
            &stripped.text,
        );
        let tops = fragment_nodes(&f);
        check_as_written(&f, &tops, "replaceElement", &self.id_of(node))?;
        let f_elements: Vec<NodeId> = tops
            .iter()
            .flat_map(|&t| f.elements_from(t).collect::<Vec<_>>())
            .collect();
        let (ids, issues) = ident::identify(
            &f,
            &f_elements,
            &stripped.claims,
            stripped.text.len(),
            &region,
            Some((old_id, ns, &name)),
        );
        let id_map: BTreeMap<NodeId, u32> = f_elements.iter().copied().zip(ids).collect();
        let region_ids = region.ids.clone();
        self.replace_parsed(
            frame,
            node,
            &stripped.text,
            &f,
            &tops,
            &id_map,
            env,
            Finish {
                region: Some(region_ids),
                ..Finish::default()
            },
            [stripped.issues, issues].concat(),
        )
    }

    /// Replaces `node` with a fragment parsed in its parent (`text` its source), elements
    /// taking ids from `id_map`.
    #[allow(clippy::too_many_arguments)]
    pub(crate) fn replace_parsed(
        &mut self,
        frame: &str,
        node: NodeId,
        text: &str,
        f: &Tree,
        tops: &[NodeId],
        id_map: &BTreeMap<NodeId, u32>,
        env: &mut Env,
        finish: Finish,
        issues: Vec<Issue>,
    ) -> Result<Applied, HtmlError> {
        let Some(parent) = self.tree.parent_element(node) else {
            return Err(HtmlError::invalid_structure(
                "replaceElement: the root cannot be replaced",
            ));
        };
        let range = self.tree.outer_range(node);
        let mut plan = self.plan();
        let index = plan.tree.index_in_parent(parent, node).unwrap_or(0);
        plan.tree.detach(node);
        for (i, n) in graft(&mut plan.tree, f, tops, id_map)
            .into_iter()
            .enumerate()
        {
            plan.tree.insert_at(parent, index + i, n);
        }
        plan.splices.push(Splice {
            start: range.start,
            end: range.end,
            text: text.to_string(),
        });
        let fallbacks = vec![vec![Splice {
            start: range.start,
            end: range.end,
            text: Self::serialized(f, tops),
        }]];
        self.commit_with(
            frame,
            "replaceElement",
            plan,
            fallbacks,
            env,
            finish,
            issues,
            Vec::new(),
        )
    }

    /// A place: the parent, the index among its children, the source offset, and the node
    /// right before it.
    fn place(
        &self,
        to: &Place,
        created: &[String],
        what: &str,
    ) -> Result<(NodeId, usize, usize, Option<NodeId>), HtmlError> {
        let target = self.resolve(&to.element, created)?;
        let tree = &self.tree;
        Ok(match to.place {
            PlaceKind::Before | PlaceKind::After => {
                let Some(parent) = tree.parent_element(target) else {
                    return Err(HtmlError::invalid_structure(format!(
                        "{what}: nothing can be placed before or after {}, the root",
                        self.id_of(target)
                    )));
                };
                let i = tree.index_in_parent(parent, target).unwrap_or(0);
                if to.place == PlaceKind::Before {
                    let prev = i.checked_sub(1).map(|j| tree.node(parent).children[j]);
                    (parent, i, tree.start_of(target), prev)
                } else {
                    (
                        parent,
                        i + 1,
                        tree.end_of(target).max(tree.start_of(target)),
                        Some(target),
                    )
                }
            }
            PlaceKind::First => (target, 0, tree.content_start(target), None),
            PlaceKind::Last => {
                let len = tree.node(target).children.len();
                let start = tree.content_start(target);
                (
                    target,
                    len,
                    tree.content_end(target).max(start),
                    tree.node(target).children.last().copied(),
                )
            }
        })
    }

    /// The end tags missing in `node`'s subtree, in source order, as `(offset, deepest-first
    /// rank, text)`.
    fn missing_end_tags(&self, node: NodeId) -> Vec<(usize, usize, String)> {
        let tree = &self.tree;
        let mut out = Vec::new();
        for n in tree.elements_from(node) {
            let e = tree.el(n);
            let Some(t) = e.start else { continue };
            if e.end().is_some()
                || is_void_element(e.ns, &e.name)
                || (e.ns != Namespace::Html && t.self_closing)
            {
                continue;
            }
            out.push((
                tree.content_end(n),
                usize::MAX - tree.depth(n),
                format!("</{}>", e.name),
            ));
        }
        crate::de::sort(&mut out);
        out
    }

    /// The node's bytes as stored, with an end tag added to every element that has none.
    fn closed_bytes(&self, node: NodeId) -> String {
        let range = self.tree.outer_range(node);
        let mut out = String::with_capacity(range.len() + 16);
        let mut from = range.start;
        for (at, _, tag) in self.missing_end_tags(node) {
            let at = at.clamp(from, range.end);
            out.push_str(&self.source[from..at]);
            out.push_str(&tag);
            from = at;
        }
        out.push_str(&self.source[from..range.end]);
        out
    }

    /// The end tags still open at the end of `prev`, deepest first.
    fn closers(&self, prev: Option<NodeId>) -> String {
        let Some(p) = prev.filter(|&p| self.tree.is_element(p)) else {
            return String::new();
        };
        let end = self.tree.end_of(p);
        self.missing_end_tags(p)
            .into_iter()
            .filter(|(at, _, _)| *at >= end)
            .map(|(_, _, t)| t)
            .collect()
    }

    fn insert_elements(
        &mut self,
        frame: &str,
        to: &Place,
        html: &str,
        rename: RenameIds,
        ids: Option<&[String]>,
        env: &mut Env,
    ) -> Result<Applied, HtmlError> {
        let (parent, index, offset, prev) = self.place(to, env.created, "insertElements")?;
        let ctx = self.fragment_context(parent);
        op_html_size(html)?;
        let stripped = ident::strip(html, Some(&ctx), env.budget)?;
        let mut issues = stripped.issues;
        if ids.is_none() {
            for claim in stripped.claims.values() {
                issues.push(ident::dropped_issue(claim));
            }
        }
        let (text, renamed) = self.rename_html_ids(&stripped.text, &ctx, rename, env)?;
        let f = match stripped.tree {
            Some(tree) if renamed.is_empty() && text == stripped.text => tree,
            _ => ident::parse(&text, Some(&ctx), env.budget)?,
        };
        let tops = fragment_nodes(&f);
        check_as_written(&f, &tops, "insertElements", &self.id_of(parent))?;
        let f_elements: Vec<NodeId> = tops
            .iter()
            .flat_map(|&t| f.elements_from(t).collect::<Vec<_>>())
            .collect();
        let mut id_map = BTreeMap::new();
        if let Some(ids) = ids {
            let given = self.restoring_ids(ids, f_elements.len(), None)?;
            id_map = f_elements.iter().copied().zip(given).collect();
        }
        self.insert_at_place(
            frame,
            parent,
            index,
            offset,
            prev,
            &text,
            &f,
            &tops,
            &id_map,
            env,
            issues,
            renamed,
            Finish::default(),
        )
    }

    /// Inserts `html` (stripped of ids) as the child node `index` of `parent`, parsed there.
    #[allow(clippy::too_many_arguments)]
    pub(crate) fn insert_parsed(
        &mut self,
        frame: &str,
        parent: NodeId,
        index: usize,
        text: &str,
        f: &Tree,
        tops: &[NodeId],
        id_map: &BTreeMap<NodeId, u32>,
        env: &mut Env,
        issues: Vec<Issue>,
        finish: Finish,
    ) -> Result<Applied, HtmlError> {
        let tree = &self.tree;
        let children = &tree.node(parent).children;
        let index = index.min(children.len());
        let offset = if let Some(&c) = children.get(index) {
            tree.start_of(c)
        } else {
            let start = tree.content_start(parent);
            tree.content_end(parent).max(start)
        };
        let prev = index.checked_sub(1).map(|i| children[i]);
        self.insert_at_place(
            frame,
            parent,
            index,
            offset,
            prev,
            text,
            f,
            tops,
            id_map,
            env,
            issues,
            Vec::new(),
            finish,
        )
    }

    #[allow(clippy::too_many_arguments)]
    fn insert_at_place(
        &mut self,
        frame: &str,
        parent: NodeId,
        index: usize,
        offset: usize,
        prev: Option<NodeId>,
        text: &str,
        f: &Tree,
        tops: &[NodeId],
        id_map: &BTreeMap<NodeId, u32>,
        env: &mut Env,
        issues: Vec<Issue>,
        renamed: Vec<RenamedId>,
        finish: Finish,
    ) -> Result<Applied, HtmlError> {
        let mut plan = self.plan();
        for (i, n) in graft(&mut plan.tree, f, tops, id_map)
            .into_iter()
            .enumerate()
        {
            plan.tree.insert_at(parent, index + i, n);
        }
        let closers = self.closers(prev);
        plan.splices.push(Splice {
            start: offset,
            end: offset,
            text: text.to_string(),
        });
        let mut fallbacks = Vec::new();
        if !closers.is_empty() {
            fallbacks.push(vec![Splice {
                start: offset,
                end: offset,
                text: format!("{closers}{text}"),
            }]);
        }
        fallbacks.push(vec![Splice {
            start: offset,
            end: offset,
            text: format!("{closers}{}", Self::serialized(f, tops)),
        }]);
        self.commit_with(
            frame,
            "insertElements",
            plan,
            fallbacks,
            env,
            finish,
            issues,
            renamed,
        )
    }

    fn remove_elements(
        &mut self,
        frame: &str,
        nodes: &[NodeId],
        env: &mut Env,
    ) -> Result<Applied, HtmlError> {
        self.remove_elements_with(frame, nodes, env, Finish::default())
    }

    pub(crate) fn remove_elements_with(
        &mut self,
        frame: &str,
        nodes: &[NodeId],
        env: &mut Env,
        finish: Finish,
    ) -> Result<Applied, HtmlError> {
        let mut plan = self.plan();
        for &n in nodes {
            let e = self.tree.el(n);
            if e.ns == Namespace::Html && matches!(e.name.as_str(), "html" | "head" | "body") {
                return Err(HtmlError::invalid_structure(format!(
                    "removeElements: {} ({}) cannot be removed",
                    self.id_of(n),
                    e.name
                )));
            }
            let r = self.tree.outer_range(n);
            plan.splices.push(Splice {
                start: r.start,
                end: r.end,
                text: String::new(),
            });
            plan.tree.detach(n);
        }
        self.commit(frame, "removeElements", plan, Vec::new(), env, finish)
    }

    fn move_elements(
        &mut self,
        frame: &str,
        nodes: &[NodeId],
        to: &Place,
        env: &mut Env,
    ) -> Result<Applied, HtmlError> {
        let target = self.resolve(&to.element, env.created)?;
        if nodes.iter().any(|&n| self.tree.contains(n, target)) {
            return Err(HtmlError::invalid_structure(format!(
                "moveElements: the target {} is one of the moved elements or inside one",
                self.id_of(target)
            )));
        }
        let (_, _, offset, prev) = self.place(to, env.created, "moveElements")?;
        let mut plan = self.plan();
        let mut old_parents: Vec<NodeId> = Vec::new();
        for &n in nodes {
            if let Some(p) = self.tree.node(n).parent
                && !old_parents.contains(&p)
            {
                old_parents.push(p);
            }
            plan.tree.detach(n);
        }
        let (parent, index) = match to.place {
            PlaceKind::Before | PlaceKind::After => {
                let p = plan.tree.node(target).parent.unwrap_or(target);
                let i = plan.tree.index_in_parent(p, target).unwrap_or(0);
                (
                    p,
                    if to.place == PlaceKind::Before {
                        i
                    } else {
                        i + 1
                    },
                )
            }
            PlaceKind::First => (target, 0),
            PlaceKind::Last => (target, plan.tree.node(target).children.len()),
        };
        for (i, &n) in nodes.iter().enumerate() {
            plan.tree.insert_at(parent, index + i, n);
        }
        // A move that leaves every element where it was changes nothing.
        let mut parents = old_parents.clone();
        if !parents.contains(&parent) {
            parents.push(parent);
        }
        let unchanged = nodes
            .iter()
            .all(|&n| self.tree.node(n).parent == plan.tree.node(n).parent)
            && parents.iter().all(|&p| {
                self.tree
                    .element_children(p)
                    .eq(plan.tree.element_children(p))
            });
        if unchanged {
            return Ok(Applied::default());
        }
        let moved: String = nodes.iter().map(|&n| self.closed_bytes(n)).collect();
        for &n in nodes {
            let r = self.tree.outer_range(n);
            plan.splices.push(Splice {
                start: r.start,
                end: r.end,
                text: String::new(),
            });
        }
        let closers = self.closers(prev.filter(|p| !nodes.contains(p)));
        let base = plan.splices.clone();
        plan.splices.push(Splice {
            start: offset,
            end: offset,
            text: moved.clone(),
        });
        let mut fallbacks = Vec::new();
        if !closers.is_empty() {
            let mut f = base;
            f.push(Splice {
                start: offset,
                end: offset,
                text: format!("{closers}{moved}"),
            });
            fallbacks.push(f);
        }
        self.commit(
            frame,
            "moveElements",
            plan,
            fallbacks,
            env,
            Finish::default(),
        )
    }

    fn reorder(
        &mut self,
        frame: &str,
        nodes: &[NodeId],
        restack: Restack,
        env: &mut Env,
    ) -> Result<Applied, HtmlError> {
        let mut groups: Vec<(NodeId, Vec<NodeId>)> = Vec::new();
        for &n in nodes {
            let Some(p) = self.tree.node(n).parent else {
                continue;
            };
            match groups.iter_mut().find(|(q, _)| *q == p) {
                Some((_, m)) => m.push(n),
                None => groups.push((p, vec![n])),
            }
        }
        let mut plan = self.plan();
        for (parent, members) in groups {
            let old: Vec<NodeId> = self.tree.element_children(parent).collect();
            let mut order = old.clone();
            let is_member = |n: &NodeId| members.contains(n);
            match restack {
                Restack::Forward => {
                    for &m in members.iter().rev() {
                        let pos = order.iter().position(|&x| x == m).unwrap_or(0);
                        if let Some(j) = (pos + 1..order.len()).find(|&j| !is_member(&order[j])) {
                            order.remove(pos);
                            order.insert(j, m);
                        }
                    }
                }
                Restack::Backward => {
                    for &m in &members {
                        let pos = order.iter().position(|&x| x == m).unwrap_or(0);
                        if let Some(j) = (0..pos).rev().find(|&j| !is_member(&order[j])) {
                            order.remove(pos);
                            order.insert(j, m);
                        }
                    }
                }
                Restack::Front => {
                    order.retain(|n| !is_member(n));
                    order.extend(&members);
                }
                Restack::Back => {
                    order.retain(|n| !is_member(n));
                    let mut o = members.clone();
                    o.extend(order);
                    order = o;
                }
            }
            if order == old {
                continue;
            }
            // Element slots keep their places; elements are permuted among them.
            let children = plan.tree.node(parent).children.clone();
            let mut k = 0;
            let mut new_children = usual_base::hash::SmallVec::with_capacity(children.len());
            for c in children {
                if self.tree.is_element(c) {
                    new_children.push(order[k]);
                    if order[k] != old[k] {
                        let r = self.tree.outer_range(old[k]);
                        plan.splices.push(Splice {
                            start: r.start,
                            end: r.end,
                            text: self.closed_bytes(order[k]),
                        });
                    }
                    k += 1;
                } else {
                    new_children.push(c);
                }
            }
            plan.tree.node_mut(parent).children = new_children;
        }
        self.commit(
            frame,
            "reorderElements",
            plan,
            Vec::new(),
            env,
            Finish::default(),
        )
    }

    fn duplicate(
        &mut self,
        frame: &str,
        nodes: &[NodeId],
        rename: RenameIds,
        env: &mut Env,
    ) -> Result<Applied, HtmlError> {
        let mut plan = self.plan();
        let mut renamed_all: Vec<RenamedId> = Vec::new();
        let mut taken_extra: BTreeSet<String> = BTreeSet::new();
        for &n in nodes {
            let Some(parent) = self.tree.parent_element(n) else {
                return Err(HtmlError::invalid_structure(
                    "duplicateElements: the root cannot be duplicated",
                ));
            };
            let ctx = self.fragment_context(parent);
            let bytes = self.closed_bytes(n);
            let (text, renamed) = self.rename_with(&bytes, &ctx, rename, &mut taken_extra, env)?;
            renamed_all.extend(renamed);
            let f = ident::parse(&text, Some(&ctx), env.budget)?;
            let tops = fragment_nodes(&f);
            // `i` places the copy in the plan's tree, which holds the copies made so far; the
            // whitespace before the original is read from the source's tree.
            let i = plan.tree.index_in_parent(parent, n).unwrap_or(0);
            let source_i = self.tree.index_in_parent(parent, n).unwrap_or(0);
            // The whitespace right before the original goes between it and its copy.
            let ws = source_i
                .checked_sub(1)
                .map(|j| self.tree.node(parent).children[j])
                .and_then(|p| {
                    self.tree
                        .text(p)
                        .and_then(|td| td.spans.first().map(|sp| sp.start_usize()))
                })
                .map(|lo| {
                    let start = self.tree.start_of(n);
                    let src = self.source.as_bytes();
                    let mut from = start;
                    while from > lo && is_space(src[from - 1]) {
                        from -= 1;
                    }
                    self.source[from..start].to_string()
                })
                .unwrap_or_default();
            let mut at = i + 1;
            if !ws.is_empty() {
                let t = plan.tree.add_text(
                    ws.replace("\r\n", "\n").replace('\r', "\n"),
                    usual_base::hash::SmallVec::new(),
                );
                plan.tree.insert_at(parent, at, t);
                at += 1;
            }
            for (k, c) in graft(&mut plan.tree, &f, &tops, &BTreeMap::new())
                .into_iter()
                .enumerate()
            {
                plan.tree.insert_at(parent, at + k, c);
            }
            let end = self.tree.end_of(n).max(self.tree.start_of(n));
            plan.splices.push(Splice {
                start: end,
                end,
                text: format!("{ws}{text}"),
            });
        }
        self.commit_with(
            frame,
            "duplicateElements",
            plan,
            Vec::new(),
            env,
            Finish::default(),
            Vec::new(),
            renamed_all,
        )
    }

    /// The namespace and local name of a new element in `parent` (a wrapper or a link).
    fn new_element_name(&self, parent: NodeId, tag: Option<&str>) -> (Namespace, String) {
        let p = self.tree.el(parent);
        let ns = if p.ns == Namespace::Svg
            && !matches!(p.name.as_str(), "foreignObject" | "desc" | "title")
        {
            Namespace::Svg
        } else if p.ns == Namespace::Mathml && !p.html_integration {
            Namespace::Mathml
        } else {
            // spec: "the parent's namespace" read as the namespace the parser gives a tag there,
            // so a wrapper in an HTML integration point (foreignObject) is HTML.
            Namespace::Html
        };
        let name = match (tag, ns) {
            (Some(t), Namespace::Svg) => {
                let lower = t.to_ascii_lowercase();
                svg_tag_name(&lower).map_or(lower, str::to_string)
            }
            (Some(t), _) => t.to_ascii_lowercase(),
            (None, Namespace::Svg) => "g".into(),
            (None, _) => "div".into(),
        };
        (ns, name)
    }

    /// Wraps sibling `nodes` in a new element (the plan's splices and tree).
    #[allow(clippy::too_many_arguments)]
    fn wrap_plan(
        &self,
        plan: &mut Plan,
        nodes: &[NodeId],
        ns: Namespace,
        name: &str,
        attrs: &[(String, String)],
    ) -> Option<NodeId> {
        let parent = self.tree.node(nodes[0]).parent?;
        let index = plan.tree.index_in_parent(parent, nodes[0])?;
        let wrapper = plan.tree.add_element(
            Element::new(ns, name.to_string(), None, 0, 0, false),
            attrs.iter().map(|(n, v)| Attr {
                name: n.clone(),
                value: v.clone(),
                src: None,
                prefix: AttrPrefix::None,
            }),
        );
        for &n in nodes {
            plan.tree.detach(n);
        }
        plan.tree.insert_at(parent, index, wrapper);
        for &n in nodes {
            let len = plan.tree.node(wrapper).children.len();
            plan.tree.insert_at(wrapper, len, n);
        }
        let mut text = start_tag(name, attrs);
        for &n in nodes {
            text.push_str(&self.closed_bytes(n));
            let r = self.tree.outer_range(n);
            plan.splices.push(Splice {
                start: r.start,
                end: r.end,
                text: String::new(),
            });
        }
        let _ = write!(text, "</{name}>");
        let at = self.tree.start_of(nodes[0]);
        plan.splices.push(Splice {
            start: at,
            end: at,
            text,
        });
        Some(wrapper)
    }

    fn wrap(
        &mut self,
        frame: &str,
        nodes: &[NodeId],
        tag: Option<&str>,
        attributes: Option<&OrderedMap<String>>,
        env: &mut Env,
    ) -> Result<Applied, HtmlError> {
        if nodes.is_empty() {
            return Ok(Applied::default());
        }
        let parent = self.tree.node(nodes[0]).parent;
        if nodes.iter().any(|&n| self.tree.node(n).parent != parent) {
            return Err(HtmlError::invalid_value(
                "wrapElements: the elements must all have the same parent",
            ));
        }
        let Some(parent) = parent.filter(|&p| self.tree.is_element(p)) else {
            return Err(HtmlError::invalid_structure(
                "wrapElements: the root cannot be wrapped",
            ));
        };
        if let Some(t) = tag
            && (t.is_empty()
                || !t.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')
                || !t.starts_with(|c: char| c.is_ascii_alphabetic()))
        {
            return Err(HtmlError::invalid_value(format!("{t:?} is not a tag name")));
        }
        let (ns, name) = self.new_element_name(parent, tag);
        if is_void_element(ns, &name) {
            return Err(HtmlError::invalid_structure(format!(
                "wrapElements: a {name} element cannot hold children"
            )));
        }
        // spec: a parse check alone lets list items into any wrapper, but CANVAS-EL-025 refuses
        // two li of a ul wrapped in a div: items of a list or a description list may only be
        // wrapped by an element that can hold them there.
        let item_ok = |item: &str| match item {
            "li" => matches!(name.as_str(), "ul" | "ol" | "menu"),
            "dt" | "dd" => matches!(name.as_str(), "dl" | "div"),
            _ => true,
        };
        if ns == Namespace::Html
            && nodes.iter().any(|&n| {
                let e = self.tree.el(n);
                e.ns == Namespace::Html && !item_ok(&e.name)
            })
        {
            return Err(HtmlError::invalid_structure(format!(
                "wrapElements: list items cannot be wrapped in a {name}"
            )));
        }
        let mut attrs: Vec<(String, String)> = Vec::new();
        if let Some(map) = attributes {
            for (n, v) in &map.0 {
                check_attribute(n, Some(v), false)?;
                let n = attribute_name(ns, n);
                match attrs.iter_mut().find(|(a, _)| *a == n) {
                    Some(a) => a.1.clone_from(v),
                    None => attrs.push((n, v.clone())),
                }
            }
        }
        let mut plan = self.plan();
        self.wrap_plan(&mut plan, nodes, ns, &name, &attrs);
        let i = self.tree.index_in_parent(parent, nodes[0]).unwrap_or(0);
        let prev = i.checked_sub(1).map(|j| self.tree.node(parent).children[j]);
        let closers = self.closers(prev);
        let mut fallbacks = Vec::new();
        if !closers.is_empty() {
            let mut f = plan.splices.clone();
            if let Some(last) = f.last_mut() {
                last.text.insert_str(0, &closers);
            }
            fallbacks.push(f);
        }
        self.commit(
            frame,
            "wrapElements",
            plan,
            fallbacks,
            env,
            Finish::default(),
        )
    }

    /// Replaces an element by its children (the plan's splices and tree).
    fn unwrap_plan(&self, plan: &mut Plan, n: NodeId) -> Result<(), HtmlError> {
        let e = self.tree.el(n);
        let (Some(t), Some(parent)) = (e.start, plan.tree.node(n).parent) else {
            return Err(HtmlError::invalid_structure(format!(
                "unwrapElements: {} has no tags of its own to remove",
                self.id_of(n)
            )));
        };
        plan.splices.push(Splice {
            start: t.span.start_usize(),
            end: t.span.end_usize(),
            text: String::new(),
        });
        if let Some(end) = e.end() {
            plan.splices.push(Splice {
                start: end.start_usize(),
                end: end.end_usize(),
                text: String::new(),
            });
        }
        let index = plan.tree.index_in_parent(parent, n).unwrap_or(0);
        let children = plan.tree.node(n).children.clone();
        plan.tree.detach(n);
        for (k, c) in children.into_iter().enumerate() {
            plan.tree.node_mut(c).parent = None;
            plan.tree.insert_at(parent, index + k, c);
        }
        plan.tree.node_mut(n).children.clear();
        Ok(())
    }

    fn unwrap(
        &mut self,
        frame: &str,
        nodes: &[NodeId],
        env: &mut Env,
    ) -> Result<Applied, HtmlError> {
        let mut plan = self.plan();
        for &n in nodes {
            let e = self.tree.el(n);
            if (e.ns == Namespace::Html
                && matches!(e.name.as_str(), "html" | "head" | "body" | "template"))
                || is_void_element(e.ns, &e.name)
            {
                return Err(HtmlError::invalid_structure(format!(
                    "unwrapElements: {} ({}) cannot be unwrapped",
                    self.id_of(n),
                    e.name
                )));
            }
            self.unwrap_plan(&mut plan, n)?;
        }
        self.commit(
            frame,
            "unwrapElements",
            plan,
            Vec::new(),
            env,
            Finish::default(),
        )
    }

    fn hidden_changes(&self, n: NodeId, hidden: bool) -> Vec<(String, Option<String>)> {
        let is_hidden = self.tree.attr(n, "data-uo-hidden") == Some("true");
        let style_now = self.tree.attr(n, "style").unwrap_or("");
        let mut changes: Vec<(String, Option<String>)> = Vec::new();
        if hidden {
            if is_hidden {
                return changes;
            }
            let display = style::get_property(style_now, "display");
            let s = style::set_property(style_now, "display", Some(("none", true)));
            changes.push(("style".into(), Some(s)));
            if let Some((v, imp)) = display {
                let v = if imp { format!("{v} !important") } else { v };
                changes.push(("data-uo-display".into(), Some(v)));
            }
            changes.push(("data-uo-hidden".into(), Some("true".into())));
        } else {
            if !is_hidden {
                return changes;
            }
            let s = match self.tree.attr(n, "data-uo-display") {
                Some(d) => {
                    let (v, imp) = match d.rfind('!') {
                        Some(b) if d[b + 1..].trim().eq_ignore_ascii_case("important") => {
                            (d[..b].trim(), true)
                        }
                        _ => (d.trim(), false),
                    };
                    style::set_property(style_now, "display", Some((v, imp)))
                }
                None => style::set_property(style_now, "display", None),
            };
            changes.push(("style".into(), (!s.trim().is_empty()).then_some(s)));
            changes.push(("data-uo-display".into(), None));
            changes.push(("data-uo-hidden".into(), None));
        }
        changes
    }

    fn set_hidden(
        &mut self,
        frame: &str,
        nodes: &[NodeId],
        hidden: bool,
        env: &mut Env,
    ) -> Result<Applied, HtmlError> {
        if nodes.len() == 1 {
            let n = nodes[0];
            let changes = self.hidden_changes(n, hidden);
            if changes.is_empty() {
                return Ok(Applied::default());
            }
            if let Some(applied) = self.try_fast_attr_edit(frame, n, &changes, env)? {
                return Ok(applied);
            }
        }
        let mut plan = self.plan();
        for &n in nodes {
            let changes = self.hidden_changes(n, hidden);
            if !changes.is_empty() {
                self.attr_changes(&mut plan, n, &changes);
            }
        }
        self.commit(frame, "setHidden", plan, Vec::new(), env, Finish::default())
    }

    /// The `a` that is the element's hyperlink (CANVAS-EL-028).
    pub fn hyperlink_of(&self, node: NodeId) -> Option<NodeId> {
        let tree = &self.tree;
        let own_text = |n: NodeId| {
            tree.node(n).children.iter().any(|&c| {
                tree.text(c).is_some_and(|td| {
                    !td.text
                        .trim_matches(|c: char| c.is_ascii_whitespace())
                        .is_empty()
                })
            })
        };
        if tree.is_html(node, "a") {
            return Some(node);
        }
        let kids: Vec<NodeId> = tree.element_children(node).collect();
        if kids.len() == 1 && tree.is_html(kids[0], "a") && !own_text(node) {
            return Some(kids[0]);
        }
        if let Some(p) = tree.parent_element(node)
            && tree.is_html(p, "a")
            && tree.element_children(p).count() == 1
            && !own_text(p)
        {
            return Some(p);
        }
        let mut p = tree.parent_element(node);
        while let Some(x) = p {
            if tree.is_html(x, "a") {
                return Some(x);
            }
            p = tree.parent_element(x);
        }
        None
    }

    #[allow(clippy::option_option)]
    fn set_hyperlink(
        &mut self,
        frame: &str,
        nodes: &[NodeId],
        href: Option<&str>,
        target: Option<&Option<String>>,
        env: &mut Env,
    ) -> Result<Applied, HtmlError> {
        if let Some(h) = href {
            let c = h.chars().count();
            if c == 0 || c > limits::HREF_CHARS {
                return Err(HtmlError::invalid_value("href must be 1–2,048 characters"));
            }
        }
        let mut plan = self.plan();
        let mut done: Vec<NodeId> = Vec::new();
        for &n in nodes {
            let link = self.hyperlink_of(n);
            if let Some(a) = link {
                if done.contains(&a) {
                    continue;
                }
                done.push(a);
            }
            match (href, link) {
                (Some(h), Some(a)) => {
                    let mut changes = vec![("href".to_string(), Some(h.to_string()))];
                    if let Some(t) = target {
                        changes.push(("target".into(), t.clone()));
                    }
                    self.attr_changes(&mut plan, a, &changes);
                }
                (Some(h), None) => self.link_new(&mut plan, n, h, target)?,
                (None, Some(a)) if a == n => {
                    self.attr_changes(
                        &mut plan,
                        a,
                        &[("href".into(), None), ("target".into(), None)],
                    );
                }
                (None, Some(a)) => self.unwrap_plan(&mut plan, a)?,
                (None, None) => {}
            }
        }
        self.commit(
            frame,
            "setHyperlink",
            plan,
            Vec::new(),
            env,
            Finish::default(),
        )
    }

    #[allow(clippy::option_option)]
    fn link_new(
        &self,
        plan: &mut Plan,
        n: NodeId,
        href: &str,
        target: Option<&Option<String>>,
    ) -> Result<(), HtmlError> {
        let e = self.tree.el(n);
        let mut attrs = vec![("href".to_string(), href.to_string())];
        if let Some(Some(t)) = target {
            attrs.push(("target".into(), t.clone()));
        }
        let outer_svg = e.ns == Namespace::Svg
            && e.name == "svg"
            && self
                .tree
                .parent_element(n)
                .is_none_or(|p| self.tree.el(p).ns != Namespace::Svg);
        let replaced = e.ns == Namespace::Html
            && (is_void_element(e.ns, &e.name)
                || matches!(
                    e.name.as_str(),
                    "img" | "picture" | "video" | "canvas" | "iframe" | "object"
                ));
        if outer_svg || replaced {
            self.wrap_plan(plan, &[n], Namespace::Html, "a", &attrs);
            return Ok(());
        }
        if e.ns != Namespace::Html {
            return Err(HtmlError::invalid_structure(format!(
                "setHyperlink: {} is inside SVG or MathML; link its outer svg instead",
                self.id_of(n)
            )));
        }
        // The children move into a new link inside the element; links among them become spans.
        let start = self.tree.content_start(n);
        let end = self.tree.content_end(n).max(start);
        plan.splices.push(Splice {
            start,
            end: start,
            text: start_tag("a", &attrs),
        });
        plan.splices.push(Splice {
            start: end,
            end,
            text: "</a>".into(),
        });
        let link = plan.tree.add_element(
            Element::new(Namespace::Html, "a".into(), None, 0, 0, false),
            attrs.iter().map(|(k, v)| Attr {
                name: k.clone(),
                value: v.clone(),
                src: None,
                prefix: AttrPrefix::None,
            }),
        );
        let children = plan.tree.node(n).children.clone();
        for c in &children {
            plan.tree.detach(*c);
            let len = plan.tree.node(link).children.len();
            plan.tree.insert_at(link, len, *c);
        }
        plan.tree.insert_at(n, 0, link);
        let inner: Vec<NodeId> = self
            .tree
            .elements_from(n)
            .filter(|&d| d != n && self.tree.is_html(d, "a"))
            .collect();
        for a in inner {
            let el = self.tree.el(a);
            if let Some(t) = el.start {
                plan.splices.push(Splice {
                    start: t.span.start_usize() + 1,
                    end: t.span.start_usize() + 2,
                    text: "span".into(),
                });
            }
            if let Some(endt) = el.end() {
                plan.splices.push(Splice {
                    start: endt.start_usize() + 2,
                    end: endt.start_usize() + 3,
                    text: "span".into(),
                });
            }
            let drops: Vec<(String, Option<String>)> = self
                .tree
                .el_attrs(el)
                .iter()
                .filter(|x| LINK_ONLY.contains(&x.name.as_str()))
                .map(|x| (x.name.clone(), None))
                .collect();
            self.attr_changes(plan, a, &drops);
            plan.tree.el_mut(a).name = "span".into();
        }
        Ok(())
    }

    fn set_head_block(
        &mut self,
        frame: &str,
        html: Option<&str>,
        env: &mut Env,
    ) -> Result<Applied, HtmlError> {
        let Some(head) = self.tree.root_child("head") else {
            return Err(HtmlError::invalid_structure(
                "setHeadBlock: the frame has no head",
            ));
        };
        let existing = self.tree.element_children(head).find(|&c| {
            self.tree.is_html(c, "style") && self.tree.attr(c, "data-uo-carried").is_some()
        });
        let mut plan = self.plan();
        if let Some(markup) = html {
            op_html_size(markup)?;
            let ctx = self.fragment_context(head);
            let f = ident::parse(markup, Some(&ctx), env.budget)?;
            let tops = fragment_nodes(&f);
            let ok = tops.len() == 1
                && f.is_html(tops[0], "style")
                && f.attr(tops[0], "data-uo-carried").is_some();
            if !ok {
                return Err(HtmlError::invalid_value(
                    "setHeadBlock takes one <style data-uo-carried> element",
                ));
            }
            if markup.contains("data-uo-") {
                let s = ident::strip(markup, Some(&ctx), env.budget)?;
                if s.text != markup {
                    return Err(HtmlError::invalid_value(
                        "the carried block may not hold attributes a write never stores",
                    ));
                }
            }
            let mut ids = BTreeMap::new();
            if let Some(old) = existing {
                ids.insert(
                    f.elements_from(tops[0]).next().unwrap_or(tops[0]),
                    self.tree.el(old).id,
                );
                let r = self.tree.outer_range(old);
                let index = plan.tree.index_in_parent(head, old).unwrap_or(0);
                plan.tree.detach(old);
                for n in graft(&mut plan.tree, &f, &tops, &ids) {
                    plan.tree.insert_at(head, index, n);
                }
                plan.splices.push(Splice {
                    start: r.start,
                    end: r.end,
                    text: markup.to_string(),
                });
            } else {
                let at = self.head_end_offset(head);
                for n in graft(&mut plan.tree, &f, &tops, &ids) {
                    let len = plan.tree.node(head).children.len();
                    plan.tree.insert_at(head, len, n);
                }
                plan.splices.push(Splice {
                    start: at,
                    end: at,
                    text: markup.to_string(),
                });
            }
        } else {
            let Some(old) = existing else {
                return Ok(Applied::default());
            };
            let r = self.tree.outer_range(old);
            let src = self.source.as_bytes();
            let mut from = r.start;
            while from > 0 && is_space(src[from - 1]) {
                from -= 1;
            }
            let index = plan.tree.index_in_parent(head, old).unwrap_or(0);
            if from < r.start && index > 0 {
                let prev = plan.tree.node(head).children[index - 1];
                if let Some(td) = plan.tree.text_mut(prev) {
                    let kept = td.text.trim_end_matches([' ', '\t', '\n', '\x0c']).len();
                    td.text.truncate(kept);
                }
            }
            plan.tree.detach(old);
            plan.splices.push(Splice {
                start: from,
                end: r.end,
                text: String::new(),
            });
        }
        self.commit(
            frame,
            "setHeadBlock",
            plan,
            Vec::new(),
            env,
            Finish::default(),
        )
    }

    /// Where a new last child of the head is written.
    fn head_end_offset(&self, head: NodeId) -> usize {
        let e = self.tree.el(head);
        match e.end() {
            Some(end) => end.start_usize(),
            None => self
                .tree
                .content_end(head)
                .max(e.start.map_or(0, |t| t.span.end_usize())),
        }
    }

    /// Renames HTML ids in new HTML by `rename` (CANVAS-EL-029).
    fn rename_html_ids(
        &self,
        text: &str,
        ctx: &FragmentContext,
        rename: RenameIds,
        env: &mut Env,
    ) -> Result<(String, Vec<RenamedId>), HtmlError> {
        let mut taken = BTreeSet::new();
        self.rename_with(text, ctx, rename, &mut taken, env)
    }

    fn rename_with(
        &self,
        text: &str,
        ctx: &FragmentContext,
        rename: RenameIds,
        taken_extra: &mut BTreeSet<String>,
        env: &mut Env,
    ) -> Result<(String, Vec<RenamedId>), HtmlError> {
        if rename == RenameIds::None || !text.contains("id") {
            return Ok((text.to_string(), Vec::new()));
        }
        let f = ident::parse(text, Some(ctx), env.budget)?;
        let used: BTreeSet<String> = self
            .tree
            .elements()
            .filter_map(|n| self.tree.attr(n, "id").map(str::to_string))
            .collect();
        let mut map: BTreeMap<String, String> = BTreeMap::new();
        let mut renamed = Vec::new();
        let mut new_ids: Vec<String> = Vec::new();
        for n in f.elements() {
            if let Some(id) = f.attr(n, "id") {
                new_ids.push(id.to_string());
            }
        }
        for id in &new_ids {
            if id.is_empty() || map.contains_key(id) {
                continue;
            }
            if rename == RenameIds::Clashes && !used.contains(id) {
                continue;
            }
            let free = |c: &str| {
                !used.contains(c) && !taken_extra.contains(c) && !new_ids.iter().any(|x| x == c)
            };
            let mut to = format!("{id}-copy");
            let mut k = 2;
            while !free(&to) {
                to = format!("{id}-copy-{k}");
                k += 1;
            }
            taken_extra.insert(to.clone());
            renamed.push(RenamedId {
                from: id.clone(),
                to: to.clone(),
            });
            map.insert(id.clone(), to);
        }
        if map.is_empty() {
            return Ok((text.to_string(), Vec::new()));
        }
        let mut splices: Vec<Splice> = Vec::new();
        for n in f.elements() {
            let e = f.el(n);
            for a in f.el_attrs(e) {
                let Some(s) = a.src else { continue };
                let mut v = a.value.clone();
                if a.name == "id" {
                    if let Some(to) = map.get(&v) {
                        v.clone_from(to);
                    }
                } else if a.name == "href" || a.name == "xlink:href" {
                    if let Some(to) = v.strip_prefix('#').and_then(|x| map.get(x)) {
                        v = format!("#{to}");
                    }
                } else if ID_LISTS.contains(&a.name.as_str()) {
                    v = v
                        .split(|c: char| c.is_ascii_whitespace())
                        .filter(|t| !t.is_empty())
                        .map(|t| map.get(t).map_or(t, String::as_str))
                        .collect::<Vec<_>>()
                        .join(" ");
                    if v.split_whitespace().eq(a.value.split_whitespace()) {
                        v.clone_from(&a.value);
                    }
                }
                v = rename_url_refs(&v, &map);
                if v != a.value {
                    splices.push(Splice {
                        start: s.name_end as usize,
                        end: s.span.end_usize(),
                        text: format!("=\"{}\"", escape_attr(&v)),
                    });
                }
            }
            if e.is("style") {
                for &c in &f.node(n).children {
                    if let Some(td) = f.text(c) {
                        for &sp in &td.spans {
                            let raw = &text[sp.range()];
                            let new = rename_css_ids(raw, &map);
                            if new != raw {
                                splices.push(Splice {
                                    start: sp.start_usize(),
                                    end: sp.end_usize(),
                                    text: new,
                                });
                            }
                        }
                    }
                }
            }
        }
        let out = splice(text, &splices).unwrap_or_else(|| text.to_string());
        Ok((out, renamed))
    }

    /// Lazy form search for `countText`: builds each form only if earlier forms did not match.
    pub fn count_text(
        &self,
        find: &str,
        form: Form,
        ctx: Option<&super::forms::FormContext>,
        budget: &mut Budget,
    ) -> Result<(usize, Option<Form>), HtmlError> {
        if find.chars().count() > limits::REPLACE_TEXT_CHARS {
            return Err(HtmlError::too_large(
                "find takes at most 1,000,000 characters",
            ));
        }
        if find.is_empty() {
            return Err(HtmlError::invalid_value("find must not be empty"));
        }
        let mut order = vec![form];
        for f in [Form::Agent, Form::Source, Form::Render] {
            if !order.contains(&f) {
                order.push(f);
            }
        }
        let ctx = ctx.copied().map(|c| super::forms::FormContext {
            asset_urls: None,
            ..c
        });
        let mut built: Vec<(Form, String)> = Vec::with_capacity(3);
        for &f in &order {
            if f == Form::Source {
                let count = self.source.matches(find).count();
                if count > 0 {
                    return Ok((count, Some(f)));
                }
                built.push((f, self.source.clone()));
            } else {
                let text = self.form_text(f, true, ctx.as_ref()).text;
                let count = text.matches(find).count();
                if count > 0 {
                    return Ok((count, Some(f)));
                }
                built.push((f, text));
            }
        }
        for (f, t) in &built {
            if let Some((count, _, _)) = find_with_angles(t, find, budget)? {
                return Ok((count, Some(*f)));
            }
        }
        Ok((0, None))
    }

    /// Tries to find `find` directly in `self.source` without materializing `Form::Agent` when
    /// `find` mathematically cannot overlap an injected ` data-uo-id="eN"` attribute and no
    /// component instance collapse applies. Returns `Ok(Some((start, end)))` on a unique source
    /// match, `Err(text_ambiguous)` when ambiguous, or `Ok(None)` to fall back to lazy forms.
    fn try_find_agent_in_source(
        &self,
        find: &str,
        ctx: Option<&super::forms::FormContext>,
    ) -> Result<Option<(usize, usize)>, HtmlError> {
        let has_hook = ctx.and_then(|c| c.hook).is_some() && self.flags.may_have_instance();
        if has_hook || find.contains("data-uo-id") {
            return Ok(None);
        }
        let bytes = find.as_bytes();
        let is_id_attr_byte = |b: u8| {
            matches!(
                b,
                b' ' | b'-' | b'=' | b'"' | b'd' | b'a' | b't' | b'u' | b'o' | b'i' | b'e' | b'0'
                    ..=b'9'
            )
        };
        if is_id_attr_byte(bytes[0]) || is_id_attr_byte(bytes[bytes.len() - 1]) {
            return Ok(None);
        }
        let may_cross_attrs_end = find.contains('>') || find.contains('/');
        let mut count = 0usize;
        let mut first_match: Option<(usize, usize)> = None;
        for (s, _) in self.source.match_indices(find) {
            let e = s + find.len();
            if may_cross_attrs_end
                && self.tree.elements.iter().any(|el| {
                    el.start.is_some_and(|t| {
                        let ae = t.attrs_end as usize;
                        ae > s && ae < e
                    })
                })
            {
                continue;
            }
            count += 1;
            if first_match.is_none() {
                first_match = Some((s, e));
            }
        }
        if count > 1 {
            return Err(HtmlError::new(
                "text_ambiguous",
                format!(
                    "the text occurs {count} times in the agent form; include more around it so it occurs once"
                ),
            )
            .with_details(serde_json::json!({ "count": count })));
        }
        Ok(first_match)
    }

    /// Attempts to apply a localized `replaceText` match (`src_start..src_end` in `self.source`)
    /// through `try_fast_text_edit` when the changed substring lies strictly inside a single text
    /// child of an explicit normal HTML element.
    fn try_fast_replace_text_in_source(
        &mut self,
        frame: &str,
        src_start: usize,
        src_end: usize,
        replace: &str,
        env: &mut Env,
    ) -> Result<Option<Applied>, HtmlError> {
        if !self.tree.ark.is_empty() || replace.contains("data-uo-id") {
            return Ok(None);
        }
        let old_match = &self.source[src_start..src_end];
        if old_match == replace {
            return Ok(Some(Applied::default()));
        }
        let (cp, cs) = super::doc::common_ends(old_match, replace);
        let diff_start = src_start + cp;
        let diff_end = src_end - cs;
        let diff_rep = &replace[cp..replace.len() - cs];
        if diff_rep.contains('<') {
            return Ok(None);
        }
        // Find the single text node whose sole span covers `diff_start..diff_end`.
        let mut found: Option<(NodeId, NodeId, Span)> = None;
        for (i, node) in self.tree.nodes.iter().enumerate() {
            let NodeData::Text(ti) = node.data else {
                continue;
            };
            let td = &self.tree.texts[ti as usize];
            if td.spans.len() != 1 {
                continue;
            }
            let sp = td.spans[0];
            if sp.start_usize() <= diff_start && diff_end <= sp.end_usize() {
                let Some(parent) = node.parent else {
                    return Ok(None);
                };
                if !matches!(self.tree.node(parent).data, NodeData::Element(_)) {
                    return Ok(None);
                }
                found = Some((parent, i as NodeId, sp));
                break;
            }
        }
        let Some((parent, child, span)) = found else {
            return Ok(None);
        };
        let s0 = span.start_usize();
        let s1 = span.end_usize();
        let mut new_raw =
            String::with_capacity((s1 - s0) - (diff_end - diff_start) + diff_rep.len());
        new_raw.push_str(&self.source[s0..diff_start]);
        new_raw.push_str(diff_rep);
        new_raw.push_str(&self.source[diff_end..s1]);
        let Some(new_decoded) = decode_pure_text(&new_raw) else {
            return Ok(None);
        };
        self.try_fast_text_edit(
            frame,
            parent,
            child,
            TextMode::Normal,
            span,
            &new_decoded,
            &new_raw,
            env,
        )
    }

    #[allow(clippy::too_many_lines)]
    fn replace_text(
        &mut self,
        frame: &str,
        find: &str,
        replace: &str,
        form: Form,
        env: &mut Env,
    ) -> Result<Applied, HtmlError> {
        let fc = find.chars().count();
        if fc > limits::REPLACE_TEXT_CHARS || replace.chars().count() > limits::REPLACE_TEXT_CHARS {
            return Err(HtmlError::too_large(
                "find and replace take at most 1,000,000 characters each",
            ));
        }
        if fc == 0 {
            return Err(HtmlError::invalid_value("find must not be empty"));
        }
        check_balance(find, replace)?;
        let mut order = vec![form];
        for f in [Form::Agent, Form::Source, Form::Render] {
            if !order.contains(&f) {
                order.push(f);
            }
        }
        let ctx = env.forms.copied().map(|c| super::forms::FormContext {
            asset_urls: None,
            ..c
        });

        // Fast direct-source lookup for `Form::Agent` or `Form::Source` (avoids building 3x 3-4 MB forms).
        if form == Form::Agent
            && let Some((s, e)) = self.try_find_agent_in_source(find, ctx.as_ref())?
            && let Some(applied) =
                self.try_fast_replace_text_in_source(frame, s, e, replace, env)?
        {
            return Ok(applied);
        }
        if form == Form::Source {
            let count = self.source.matches(find).count();
            if count > 1 {
                return Err(HtmlError::new(
                    "text_ambiguous",
                    format!(
                        "the text occurs {count} times in the source form; include more around it so it occurs once"
                    ),
                )
                .with_details(serde_json::json!({ "count": count })));
            }
            if count == 1 {
                let s = self.source.find(find).unwrap_or(0);
                if let Some(applied) =
                    self.try_fast_replace_text_in_source(frame, s, s + find.len(), replace, env)?
                {
                    return Ok(applied);
                }
            }
        }

        // Lazy form evaluation: only materialize each form if earlier forms had no exact match.
        let mut built: Vec<(Form, super::forms::FormText)> = Vec::with_capacity(3);
        let mut found: Option<(Form, String, usize, usize)> = None;
        for &f in &order {
            if f == Form::Source {
                let count = self.source.matches(find).count();
                if count > 1 {
                    return Err(HtmlError::new(
                        "text_ambiguous",
                        format!("the text occurs {count} times in the {} form; include more around it so it occurs once", form_name(f)),
                    )
                    .with_details(serde_json::json!({ "count": count })));
                }
                if count == 1 {
                    let at = self.source.find(find).unwrap_or(0);
                    if let Some(applied) = self.try_fast_replace_text_in_source(
                        frame,
                        at,
                        at + find.len(),
                        replace,
                        env,
                    )? {
                        return Ok(applied);
                    }
                    found = Some((f, self.source.clone(), at, at + find.len()));
                    break;
                }
                built.push((
                    f,
                    super::forms::FormText {
                        text: self.source.clone(),
                        edits: Vec::new(),
                    },
                ));
            } else {
                let t = self.form_text(f, true, ctx.as_ref());
                let count = t.text.matches(find).count();
                if count > 1 {
                    return Err(HtmlError::new(
                        "text_ambiguous",
                        format!("the text occurs {count} times in the {} form; include more around it so it occurs once", form_name(f)),
                    )
                    .with_details(serde_json::json!({ "count": count })));
                }
                if count == 1 {
                    let at = t.text.find(find).unwrap_or(0);
                    found = Some((f, t.text, at, at + find.len()));
                    break;
                }
                built.push((f, t));
            }
        }
        if found.is_none() {
            for (f, t) in &built {
                if let Some((count, start, end)) = find_with_angles(&t.text, find, env.budget)? {
                    if count > 1 {
                        return Err(HtmlError::new(
                            "text_ambiguous",
                            format!(
                                "the text occurs {count} times in the {} form",
                                form_name(*f)
                            ),
                        )
                        .with_details(serde_json::json!({ "count": count })));
                    }
                    found = Some((*f, t.text.clone(), start, end));
                    break;
                }
            }
        }
        let Some((f, text, start, end)) = found else {
            return Err(HtmlError::new(
                "text_not_found",
                "the text is in none of the frame's forms; read the frame again and copy the text exactly",
            ));
        };
        if f == Form::Render {
            let (edits, _) = self.form_edits(Form::Render, true, ctx.as_ref());
            let ft = super::forms::FormText {
                text: text.clone(),
                edits,
            };
            if ft
                .supplied_ranges()
                .iter()
                .any(|r| start < r.end && end > r.start)
            {
                return Err(HtmlError::new(
                    "text_supplied",
                    "the text is in what the canvas supplies to the render form (tokens, fonts, component CSS); change those through their own operations",
                ));
            }
        }
        let new_text = format!("{}{}{}", &text[..start], replace, &text[end..]);
        let mut applied = self.write_document_sized(
            frame,
            &new_text,
            None,
            env,
            &WriteOptions {
                repair_escaped: false,
                check_locks: true,
                inline: InlineCheck::Whole,
                report_fresh: false,
            },
            false,
        )?;
        applied.issues.retain(|i| i.code != "supplied_block");
        Ok(applied)
    }
}

fn form_name(f: Form) -> &'static str {
    match f {
        Form::Source => "source",
        Form::Agent => "agent",
        Form::Render => "render",
    }
}

/// Verifies via the HTML5 tokenizer that `raw` tokenizes solely into non-empty text characters
/// (no tags, comments, `\r`, `\0`, or leading `\n`) and returns the decoded text.
pub(crate) fn decode_pure_text(raw: &str) -> Option<String> {
    if raw.is_empty() || raw.contains(['\r', '\0']) || raw.starts_with('\n') {
        return None;
    }
    let mut tok = super::tokenizer::Tokenizer::new(raw);
    let mut out = String::with_capacity(raw.len());
    loop {
        match tok.next_token() {
            super::tokenizer::Token::Chars { text, .. } => out.push_str(&text),
            super::tokenizer::Token::Eof { .. } => break,
            _ => return None,
        }
    }
    if out.is_empty() || out.contains(['\r', '\0']) || out.starts_with('\n') {
        return None;
    }
    Some(out)
}

/// `url(#x)` references renamed.
fn rename_url_refs(v: &str, map: &BTreeMap<String, String>) -> String {
    if !v.contains("url(") {
        return v.to_string();
    }
    let mut out = v.to_string();
    for (from, to) in map {
        for q in ["", "'", "\""] {
            out = out.replace(&format!("url({q}#{from}{q})"), &format!("url({q}#{to}{q})"));
        }
    }
    out
}

/// `url(#x)` and `#x` selectors in CSS text renamed.
fn rename_css_ids(css: &str, map: &BTreeMap<String, String>) -> String {
    let b = css.as_bytes();
    let mut out = String::with_capacity(css.len());
    let mut i = 0;
    let mut from = 0;
    let name_char = |c: u8| c.is_ascii_alphanumeric() || c == b'-' || c == b'_' || c >= 0x80;
    while i < b.len() {
        if b[i] == b'#' {
            let s = i + 1;
            let mut e = s;
            while e < b.len() && name_char(b[e]) {
                e += 1;
            }
            if let Some(to) = map.get(&css[s..e]) {
                out.push_str(&css[from..s]);
                out.push_str(to);
                from = e;
            }
            i = e.max(i + 1);
            continue;
        }
        i += 1;
    }
    out.push_str(&css[from..]);
    out
}

/// `find` with `&lt;` and `&gt;` in the text's quoted attribute values read as `<` and `>`,
/// and the other way round (doop `shared/attrAngles.ts`): `(count, start, end)` in `text`.
fn find_with_angles(
    text: &str,
    find: &str,
    budget: &mut Budget,
) -> Result<Option<(usize, usize, usize)>, HtmlError> {
    let has_escape = |s: &str| s.contains("&lt;") || s.contains("&gt;");
    // Only a match that takes in an angle bracket or its escape can differ from the plain one;
    // and with no escape in either, the text and both candidates are what was already searched.
    if !find.contains(['<', '>']) && !has_escape(find) || !has_escape(text) && !has_escape(find) {
        return Ok(None);
    }
    let tree = ident::parse(text, None, budget)?;
    let mut escapes: Vec<usize> = Vec::new();
    for n in tree.elements() {
        for a in tree.attrs(n) {
            let Some(s) = a.src else { continue };
            let Some(v) = s.value_span() else { continue };
            if s.quote_byte() == 0 {
                continue;
            }
            let raw = &text[v.range()];
            let mut k = 0;
            while let Some(p) = raw[k..].find('&') {
                let at = k + p;
                if raw[at..].starts_with("&lt;") || raw[at..].starts_with("&gt;") {
                    escapes.push(v.start_usize() + at);
                }
                k = at + 1;
            }
        }
    }
    crate::de::sort(&mut escapes);
    let mut unescaped = String::with_capacity(text.len());
    let mut from = 0;
    for &at in &escapes {
        unescaped.push_str(&text[from..at]);
        unescaped.push(if text[at..].starts_with("&lt;") {
            '<'
        } else {
            '>'
        });
        from = at + 4;
    }
    unescaped.push_str(&text[from..]);
    let to_source = |o: usize| {
        let mut before = 0;
        while before < escapes.len() && escapes[before] - 3 * before < o {
            before += 1;
        }
        o + 3 * before
    };
    for candidate in [
        find.to_string(),
        find.replace("&lt;", "<").replace("&gt;", ">"),
    ] {
        let count = unescaped.matches(candidate.as_str()).count();
        if count > 0
            && let Some(first) = unescaped.find(candidate.as_str())
        {
            return Ok(Some((
                count,
                to_source(first),
                to_source(first + candidate.len()),
            )));
        }
    }
    Ok(None)
}

/// Component use tags and `<template>` tags must stay paired (CANVAS-AGENT-015): the
/// replacement opens and closes as many more as `find` does, and never closes, from its start,
/// more than `find` closed by then.
fn check_balance(find: &str, replace: &str) -> Result<(), HtmlError> {
    for tag in ["uo-use", "template"] {
        // (opens minus closes at the end, the lowest that difference went)
        let depth = |s: &str| -> (i64, i64) {
            let lower = s.to_ascii_lowercase();
            let b = lower.as_bytes();
            let open = format!("<{tag}");
            let close = format!("</{tag}");
            let ends_name = |i: usize| {
                !b.get(i)
                    .is_some_and(|c| c.is_ascii_alphanumeric() || *c == b'-')
            };
            let (mut d, mut low) = (0i64, 0i64);
            let mut i = 0;
            while i < b.len() {
                // Byte-wise: `i` may sit inside a multi-byte character.
                if b[i..].starts_with(close.as_bytes()) && ends_name(i + close.len()) {
                    d -= 1;
                    low = low.min(d);
                    i += close.len();
                } else if b[i..].starts_with(open.as_bytes()) && ends_name(i + open.len()) {
                    let end = b[i..]
                        .iter()
                        .position(|&c| c == b'>')
                        .map_or(b.len(), |e| i + e);
                    let self_closing = tag == "uo-use" && end > 0 && b.get(end - 1) == Some(&b'/');
                    if !self_closing {
                        d += 1;
                    }
                    i += open.len();
                } else {
                    i += 1;
                }
            }
            (d, low)
        };
        let (fd, flow) = depth(find);
        let (rd, rlow) = depth(replace);
        if fd != rd || rlow < flow {
            return Err(HtmlError::invalid_structure(format!(
                "replaceText: the replacement must open and close <{tag}> tags as the found text does"
            )));
        }
    }
    Ok(())
}

/// Refuses markup the parser does not read as written (CANVAS-EL-014, CANVAS-EDIT-020): an
/// element it makes with no tag of its own, other than the table parts and document elements
/// the parser always adds, means the written nesting broke, as `<p><div>a</div></p>` does (the
/// stray `</p>` makes a second, empty `p`).
fn check_as_written(f: &Tree, tops: &[NodeId], what: &str, target: &str) -> Result<(), HtmlError> {
    for &top in tops {
        for n in f.elements_from(top) {
            let e = f.el(n);
            let structural = e.ns == Namespace::Html
                && matches!(
                    e.name.as_str(),
                    "html" | "head" | "body" | "tbody" | "tr" | "colgroup"
                );
            if e.implied() && !structural {
                return Err(HtmlError::invalid_structure(format!(
                    "{what}: the HTML for {target} does not parse as written: the parser makes an extra <{}>",
                    e.name
                )));
            }
        }
    }
    Ok(())
}
