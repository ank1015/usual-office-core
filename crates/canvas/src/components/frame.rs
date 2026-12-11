//! Component work that writes a frame's element tree: `insertInstance` (CANVAS-COMP-020),
//! `changeInstances` (-021), `detachAllInstances` (-022), a main written from its template with
//! its source stylesheet (-002, -017, -019), instance marks moved by a rename (CANVAS-TOKEN-009),
//! and the agent form's collapse hook (-027). Following a changed definition is
//! [`propagate_remembering`](super::propagate_remembering).
//!
//! Each function takes one frame's tree and returns what the change records need. The frame's
//! reverse is the tree's own: `html::ComponentTree::finish` gives one `restoreHtml` for the
//! pass. Locks are the tree's too: run an operation's own writes with a non-consequential env,
//! and follow-ups (propagation, mains, marks) with a consequential one (CANVAS-COMP-015).

use std::cell::RefCell;
use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::error::{Error, Issue, code};
use super::fold::{Reset, fold_main};
use super::markup::{Fragment, NodeData, escape_attribute, is_raw_text, is_void};
use super::merge::parts_of;
use super::model::{ComponentDef, Components, PropKind, USE_TAG, attr, check_prop_value};
use super::render::{
    Ids, InstanceState, ParseHtml, PartOverride, Renderer, child_path, read_marker, table_parent,
};
use super::scope::{ComponentCss, MainCss, component_css};
use super::tree::{
    Detached, ElementTree, FrameMemory, Rerendered, TreeChild, ancestors, child_tagged, detach,
    head, instances, read_fragment, rerender_remembering, short_form_of, walk,
};

/// Where `insertInstance` puts an instance, relative to an element.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Where {
    Before,
    After,
    First,
    Last,
}

/// `insertInstance`'s `to`: `{ element, place }` (CANVAS-EL's place). The canvas resolves a
/// `{ new: n }` element reference to its id first.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct InstancePlace {
    pub element: String,
    pub place: Where,
}

impl InstancePlace {
    /// Reads `to` as the operation carries it.
    pub fn from_value(value: &Value) -> Result<Self, Error> {
        serde_json::from_str(&value.to_string()).map_err(|e| {
            Error::invalid(format!(
                "to is {{ element, place }}, place one of before, after, first, last: {e}"
            ))
        })
    }
}

/// What `insertInstance` did.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Inserted {
    /// The new instance's root: the first of the record's `elements.added`.
    pub element: String,
    pub issues: Vec<Issue>,
}

/// The parent and child-node index an element stands at (`None` parent: the document).
fn locate(tree: &dyn ElementTree, element: &str) -> Option<(Option<String>, usize)> {
    let mut stack: Vec<Option<String>> = vec![None];
    while let Some(parent) = stack.pop() {
        for (index, child) in tree.children(parent.as_deref()).into_iter().enumerate() {
            if let TreeChild::Element(id) = child {
                if id == element {
                    return Some((parent, index));
                }
                stack.push(Some(id));
            }
        }
    }
    None
}

/// The body, else `None`.
fn body(tree: &dyn ElementTree) -> Option<String> {
    let html = child_tagged(tree, None, "html")?;
    child_tagged(tree, Some(&html), "body")
}

/// The element and child index an instance goes to; refused outside the body.
fn place_of(tree: &dyn ElementTree, to: Option<&InstancePlace>) -> Result<(String, usize), Error> {
    let Some(to) = to else {
        let body = body(tree).ok_or_else(|| Error::invalid("the frame has no body"))?;
        let at = tree.children(Some(&body)).len();
        return Ok((body, at));
    };
    let tag = tree
        .tag(&to.element)
        .ok_or_else(|| Error::not_found_msg(format!("no element {} in this frame", to.element)))?;
    let (container, index) = match to.place {
        Where::First | Where::Last => {
            if is_void(&tag) || is_raw_text(&tag) || matches!(tag.as_str(), "textarea" | "title") {
                return Err(Error::invalid(format!(
                    "a <{tag}> holds no elements: place the instance before or after it"
                )));
            }
            let at = match to.place {
                Where::First => 0,
                _ => tree.children(Some(&to.element)).len(),
            };
            (to.element.clone(), at)
        }
        Where::Before | Where::After => {
            let (parent, at) = locate(tree, &to.element)
                .ok_or_else(|| Error::not_found_msg(format!("no element {}", to.element)))?;
            let parent = parent.ok_or_else(|| {
                Error::invalid("an instance goes in the body: place it at an element of the body")
            })?;
            (
                parent,
                if to.place == Where::Before {
                    at
                } else {
                    at + 1
                },
            )
        }
    };
    let in_body = tree.tag(&container).as_deref() == Some("body")
        || ancestors(tree, &container).iter().any(|(t, _)| t == "body");
    if !in_body {
        return Err(Error::invalid(
            "an instance goes in the body: place it at an element of the body",
        ));
    }
    Ok((container, index))
}

/// `insertInstance` (CANVAS-COMP-020): the instance rendered with `props` (checked as
/// CANVAS-COMP-006 checks them; `''` leaves a prop unset) at `to`, else last in the body.
/// `component` is an id or a name, as `<uo-use>` takes it.
pub fn insert_instance(
    tree: &mut dyn ElementTree,
    renderer: &mut Renderer<'_>,
    component: &str,
    props: Option<&BTreeMap<String, String>>,
    to: Option<&InstancePlace>,
) -> Result<Inserted, Error> {
    let components = renderer.components;
    let def = components
        .find(component)
        .ok_or_else(|| Error::not_found_msg(format!("no component {component}")))?;
    if def.is_deleted() {
        return Err(Error::new(
            code::DELETED,
            format!("{} is deleted; restore it to use it", def.name),
        ));
    }
    let mut state = InstanceState::default();
    for (name, value) in props.into_iter().flatten() {
        check_prop_value(def, name, value)?;
        if !value.is_empty() {
            state.props.insert(name.clone(), value.clone());
        }
    }
    let (parent, index) = place_of(&*tree, to)?;
    let start = renderer.issues.len();
    let mut out = Fragment::default();
    let root = renderer.render(
        &mut out,
        None,
        def.current(),
        &state,
        None,
        &mut Ids::default(),
    );
    let issues = renderer.issues.split_off(start);
    let Some(root) = root else {
        let why: Vec<&str> = issues.iter().map(|i| i.message.as_str()).collect();
        return Err(Error::invalid(format!(
            "{} renders nothing: {}",
            def.name,
            why.join("; ")
        )));
    };
    let element = tree
        .insert(Some(&parent), index, &out.outer_html(root))
        .into_iter()
        .next()
        .ok_or_else(|| Error::invalid("the frame refused the instance"))?;
    Ok(Inserted { element, issues })
}

/// One change of `changeInstances` (CANVAS-COMP-021).
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(deny_unknown_fields)]
pub struct InstanceChange {
    pub instance: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub props: Option<BTreeMap<String, String>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub overrides: Option<BTreeMap<String, PartOverride>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub reset: Option<Reset>,
    #[serde(default)]
    pub detach: bool,
}

impl InstanceChange {
    /// Reads one change as the operation carries it.
    pub fn from_value(value: &Value) -> Result<Self, Error> {
        serde_json::from_str(&value.to_string()).map_err(|e| {
            Error::invalid(format!(
                "a change is {{ instance, props?, overrides?, reset?, detach? }}: {e}"
            ))
        })
    }
}

/// What `changeInstances` did.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct ChangedInstances {
    /// Instances rendered again, innermost first (`written` says whether markup changed).
    pub rendered: Vec<Rerendered>,
    pub detached: Vec<Detached>,
    pub issues: Vec<Issue>,
}

/// `changeInstances` (CANVAS-COMP-021) on one frame: every change checked first (an unknown
/// instance `not_found`; an instance of a deleted or unknown component takes only `detach`,
/// `deleted` otherwise; props as CANVAS-COMP-006; override keys must be the template's parts),
/// then applied innermost first. Detached instances leave the frame's memory.
pub fn change_instances(
    tree: &mut dyn ElementTree,
    renderer: &mut Renderer<'_>,
    changes: &[Value],
    memory: &mut FrameMemory,
) -> Result<ChangedInstances, Error> {
    let components = renderer.components;
    let mut checked: Vec<(InstanceChange, usize)> = Vec::new();
    for value in changes {
        let change = InstanceChange::from_value(value)?;
        if checked.iter().any(|(c, _)| c.instance == change.instance) {
            return Err(Error::invalid(format!(
                "the changes name the instance {} twice: make them one change",
                change.instance
            )));
        }
        let marker = tree
            .tag(&change.instance)
            .and_then(|_| read_marker(&tree.attributes(&change.instance)))
            .ok_or_else(|| {
                Error::not_found_msg(format!("no instance {} in this frame", change.instance))
            })?;
        if !change.detach {
            let def = components.get(&marker.component).ok_or_else(|| {
                Error::not_found_msg(format!(
                    "no component {}: the instance can only be detached",
                    marker.component
                ))
            })?;
            if def.is_deleted() {
                return Err(Error::new(
                    code::DELETED,
                    format!(
                        "{} is deleted: its instances take only detach; restore it to change them",
                        def.name
                    ),
                ));
            }
            for (name, value) in change.props.iter().flatten() {
                check_prop_value(def, name, value)?;
            }
            if let Some(overrides) = &change.overrides {
                let template = renderer.template(&def.template);
                let parts = parts_of(&template);
                for key in overrides.keys() {
                    if !parts.contains_key(key) {
                        let keys: Vec<&str> = parts.keys().map(String::as_str).collect();
                        return Err(Error::not_found_msg(format!(
                            "{} has no part {key}; its parts are {}",
                            def.name,
                            keys.join(", ")
                        )));
                    }
                }
            }
        }
        let depth = ancestors(&*tree, &change.instance)
            .iter()
            .filter(|(_, attrs)| attrs.iter().any(|(n, _)| n == attr::INSTANCE))
            .count();
        checked.push((change, depth));
    }
    // Innermost first; in the order given among equals.
    crate::de::sort_by_key(&mut checked, |c| std::cmp::Reverse(c.1));
    let start = renderer.issues.len();
    let mut out = ChangedInstances::default();
    for (change, _) in checked {
        if change.detach {
            out.detached
                .push(detach(tree, components, &change.instance)?);
            memory.remove(&change.instance);
            continue;
        }
        let kept = memory.entry(change.instance.clone()).or_default();
        let done = rerender_remembering(tree, renderer, &change.instance, kept, |state| {
            state.change(
                change.props.as_ref(),
                change.overrides.as_ref(),
                change.reset.as_ref(),
            );
        });
        out.rendered.extend(done);
    }
    out.issues = renderer.issues.split_off(start);
    Ok(out)
}

/// `detachAllInstances` (CANVAS-COMP-022) on one frame: every instance of the component
/// (an id or a name), innermost first; returned in document order. The canvas calls it for
/// every frame of the tab in one batch. A deleted component's instances detach too.
pub fn detach_all_instances(
    tree: &mut dyn ElementTree,
    components: &Components,
    component: &str,
    memory: &mut FrameMemory,
) -> Result<Vec<Detached>, Error> {
    let def = components
        .find(component)
        .ok_or_else(|| Error::not_found_msg(format!("no component {component}")))?;
    let mut out = Vec::new();
    for at in instances(&*tree).into_iter().rev() {
        if at.component == def.id {
            out.push(detach(tree, components, &at.element)?);
            memory.remove(&at.element);
        }
    }
    out.reverse();
    Ok(out)
}

/// The main's markup from the template (CANVAS-COMP-002, -013): every template element as
/// written (keys, bindings, conditions, slots), `<uo-use>` written out as the instance, the
/// root marked `data-uo-component`. Elements whose path `ids` knows keep their ids; the root
/// gets `root_id`.
fn main_fragment(
    renderer: &mut Renderer<'_>,
    def: &ComponentDef,
    root_id: Option<&str>,
    ids: &mut Ids,
) -> Option<(Fragment, usize)> {
    let template = renderer.template(&def.template);
    let &source_root = template.roots.first()?;
    let mut out = Fragment::default();
    let root_path = child_path("", &template, source_root, 0);
    let root = out.element(
        None,
        template.tag(source_root)?,
        template.attrs(source_root).to_vec(),
    );
    out.set_attr(root, attr::COMPONENT, Some(&def.id));
    match root_id {
        Some(id) => {
            ids.take(id);
            out.set_attr(root, attr::ID, Some(id));
        }
        None => ids.assign(&mut out, root, &root_path),
    }
    let within = vec![def.id.clone()];
    let mut work = vec![(source_root, root, root_path)];
    while let Some((from, to, path)) = work.pop() {
        let mut pending = Vec::new();
        for &child in &template.nodes[from].children {
            match &template.nodes[child].data {
                NodeData::Text(text) => {
                    out.text(Some(to), text);
                }
                NodeData::Comment(text) => {
                    out.push(Some(to), NodeData::Comment(text.clone()));
                }
                NodeData::Element { tag, attrs } => {
                    if tag == USE_TAG {
                        renderer.render_use(
                            &mut out,
                            to,
                            &template,
                            child,
                            None,
                            template.attr(child, attr::PART),
                            &path,
                            within.clone(),
                            1,
                            ids,
                        );
                        continue;
                    }
                    let index = out.element_children(to).len();
                    let el = out.element(Some(to), tag, attrs.clone());
                    let child_path = match template.attr(child, attr::PART) {
                        Some(key) => format!("{path}/{key}"),
                        None => format!("{path}/#{index}"),
                    };
                    ids.assign(&mut out, el, &child_path);
                    pending.push((child, el, child_path));
                }
            }
        }
        work.extend(pending.into_iter().rev());
    }
    Some((out, root))
}

/// Markup of a table part placed inside the table markup it needs (CANVAS-COMP-017).
fn in_table(tag: &str, markup: String) -> String {
    let mut out = markup;
    let mut tag = tag.to_owned();
    while let Some(parent) = table_parent(&tag) {
        out = format!("<{parent}>{out}</{parent}>");
        parent.clone_into(&mut tag);
    }
    out
}

/// `<style data-uo-component-source="<id>">rawCss</style>` (CANVAS-COMP-002).
pub fn source_style(def: &ComponentDef) -> String {
    format!(
        "<style {}=\"{}\">{}</style>",
        attr::COMPONENT_SOURCE,
        escape_attribute(&def.id),
        style_text(def)
    )
}

fn style_text(def: &ComponentDef) -> String {
    super::markup::escape_style_text(&def.raw_css)
}

/// The document of a new frame holding a component's main (CANVAS-COMP-017, and the mains
/// CANVAS-COMP-019, -024, -031 and -032 write): the component's head tags and its source style in
/// the head, the body `margin:0;padding:24px;background:transparent`, the main inside the table
/// markup a table part needs. Issues are the nested instances' (`unknown_component`, …).
pub fn main_document(
    renderer: &mut Renderer<'_>,
    def: &ComponentDef,
) -> Result<(String, Vec<Issue>), Error> {
    let start = renderer.issues.len();
    let (fragment, root) =
        main_fragment(renderer, def, None, &mut Ids::default()).ok_or_else(|| {
            Error::invalid(format!("{} has no markup to write a main from", def.name))
        })?;
    let main = in_table(
        fragment.tag(root).unwrap_or_default(),
        fragment.outer_html(root),
    );
    let mut html = String::from("<!DOCTYPE html><html><head>");
    for tag in &def.head {
        html.push_str(tag);
    }
    html.push_str(&source_style(def));
    html.push_str("</head><body style=\"margin:0;padding:24px;background:transparent\">");
    html.push_str(&main);
    html.push_str("</body></html>");
    Ok((html, renderer.issues.split_off(start)))
}

/// The element of the tree that is the component's main: the first carrying its marker, not
/// inside an instance (CANVAS-COMP-002).
pub fn find_main(tree: &dyn ElementTree, component: &str) -> Option<String> {
    let mut found = None;
    walk(tree, &mut |id, attrs, inside| {
        if found.is_some() {
            return false;
        }
        if !inside
            && !attrs.iter().any(|(n, _)| n == attr::INSTANCE)
            && attrs
                .iter()
                .any(|(n, v)| n == attr::COMPONENT && v == component)
        {
            found = Some(id.to_owned());
            return false;
        }
        true
    });
    found
}

/// What [`sync_main`] did.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct MainSync {
    /// The main's element, when this frame holds it.
    pub main: Option<String>,
    /// Its markup was written again from the template.
    pub main_written: bool,
    /// The `data-uo-component-source` style was written (or added).
    pub style_written: bool,
    pub issues: Vec<Issue>,
}

/// Brings a component's main in this frame up to its definition, when the definition changed
/// other than by folding the main (`restoreComponentVersion`, `updateComponent { find, replace }`
/// or `{ css }` or `{ head }`, a fold of another main): the main is written again from the
/// template when the template it stands for differs (elements keep their ids by path), and the
/// source style's text becomes `rawCss` (CANVAS-COMP-002). The main is written only when its
/// markup stands for one of the definition's kept revisions: any other markup (unkeyed
/// elements, an edit [`reconcile_after_write`](super::reconcile_after_write) has not folded) is
/// never overwritten. Nothing happens when the frame has no main of it.
///
/// spec: a main behind by more than the kept revisions is not written again.
pub fn sync_main(
    tree: &mut dyn ElementTree,
    renderer: &mut Renderer<'_>,
    def: &ComponentDef,
) -> MainSync {
    let mut out = MainSync::default();
    let Some(main) = find_main(&*tree, &def.id) else {
        return out;
    };
    let fragment = read_fragment(&*tree, &main);
    let Some(&root) = fragment.roots.first() else {
        return out;
    };
    let start = renderer.issues.len();
    let folded = fold_main(renderer, &fragment, root, def);
    let mut element = main.clone();
    // The main stands for a kept revision's template, so it is behind its definition; any other
    // markup is an edit not folded yet, which is never overwritten.
    let behind = folded
        .revise
        .template
        .as_deref()
        .is_some_and(|t| t != def.template && def.revisions.iter().any(|r| r.template == t));
    if folded.keys.is_empty() && behind {
        let mut ids = Ids::of(&fragment, root);
        if let Some((written, new_root)) = main_fragment(renderer, def, Some(&main), &mut ids) {
            let markup = written.outer_html(new_root);
            if markup != fragment.outer_html(root) {
                if let Some(put) = tree.replace(&main, &markup).into_iter().next() {
                    element = put;
                }
                out.main_written = true;
            }
        }
    }
    out.issues = renderer.issues.split_off(start);
    out.main = Some(element);
    out.style_written = sync_source_style(tree, def);
    out
}

/// The source style's text made `rawCss`, the style added at the end of the head when missing.
fn sync_source_style(tree: &mut dyn ElementTree, def: &ComponentDef) -> bool {
    let mut found = None;
    {
        let tree: &dyn ElementTree = tree;
        walk(tree, &mut |id, attrs, _| {
            if found.is_none()
                && tree.tag(id).as_deref() == Some("style")
                && attrs
                    .iter()
                    .any(|(n, v)| n == attr::COMPONENT_SOURCE && *v == def.id)
            {
                found = Some(id.to_owned());
            }
            found.is_none()
        });
    }
    let wanted = style_text(def);
    if let Some(style) = found {
        let text: String = tree
            .children(Some(&style))
            .into_iter()
            .filter_map(|c| match c {
                TreeChild::Text(t) => Some(t),
                _ => None,
            })
            .collect();
        if text == wanted {
            return false;
        }
        let markup = format!(
            "<style {}=\"{}\" {}=\"{}\">{wanted}</style>",
            attr::COMPONENT_SOURCE,
            escape_attribute(&def.id),
            attr::ID,
            escape_attribute(&style)
        );
        tree.replace(&style, &markup);
        true
    } else {
        let Some(head) = head(&*tree) else {
            return false;
        };
        let at = tree.children(Some(&head)).len();
        tree.insert(Some(&head), at, &source_style(def));
        true
    }
}

pub(crate) fn variant_attrs(def: &ComponentDef) -> Vec<String> {
    def.props
        .iter()
        .filter(|p| p.kind == PropKind::Enum)
        .map(|p| format!("data-{}", p.name))
        .collect()
}

/// The component's `css` scoped again from its `rawCss` against its main in this frame
/// (CANVAS-COMP-014): what the canvas sets as `css` when an operation changed `rawCss` alone
/// (`restoreComponentVersion`, a restyle). `None` when the frame holds no main of it.
pub fn scoped_css(tree: &dyn ElementTree, def: &ComponentDef) -> Option<ComponentCss> {
    let main = find_main(tree, &def.id)?;
    let fragment = read_fragment(tree, &main);
    let root = *fragment.roots.first()?;
    let above = ancestors(tree, &main);
    let variants = variant_attrs(def);
    Some(component_css(
        &def.id,
        &MainCss {
            fragment: &fragment,
            root,
            ancestors: &above,
            variant_attrs: &variants,
        },
        "",
        &def.raw_css,
    ))
}

/// [`scoped_css`] for a component with no main: scoped against its template written as a main.
pub fn scoped_css_from_template(renderer: &mut Renderer<'_>, def: &ComponentDef) -> ComponentCss {
    let variants = variant_attrs(def);
    let start = renderer.issues.len();
    let made = main_fragment(renderer, def, None, &mut Ids::default());
    renderer.issues.truncate(start);
    match made {
        Some((fragment, root)) => component_css(
            &def.id,
            &MainCss {
                fragment: &fragment,
                root,
                ancestors: &[],
                variant_attrs: &variants,
            },
            "",
            &def.raw_css,
        ),
        None => ComponentCss {
            css: String::new(),
            raw_css: def.raw_css.clone(),
            issues: Vec::new(),
        },
    }
}

/// Moves the marks of a component's instances from revision `from` to `to`: after a token or
/// theme rename rewrote both the frames' sources and the template (CANVAS-TOKEN-009), so the
/// renamed markup is not read as overrides. Returns the instances moved.
///
/// spec: only instances marked with the revision the rename started from move; an instance
/// marked older keeps its mark and is reconciled against the revision it names.
pub fn move_marks(tree: &mut dyn ElementTree, component: &str, from: u32, to: u32) -> Vec<String> {
    if from == to {
        return Vec::new();
    }
    let moved: Vec<String> = instances(&*tree)
        .into_iter()
        .filter(|at| at.component == component && at.rev == from)
        .map(|at| at.element)
        .collect();
    let rev = to.to_string();
    for element in &moved {
        tree.set_attribute(element, attr::REV, Some(&rev));
    }
    moved
}

/// An element of a frame document and everything below it, as a fragment whose elements carry
/// their ids as `data-uo-id` (as [`read_fragment`] reads a tree).
fn doc_fragment(doc: &crate::html::FrameDoc, node: crate::html::NodeId) -> Fragment {
    use crate::html::NodeData as Html;
    let tree = doc.tree();
    let mut out = Fragment::default();
    let mut stack: Vec<(crate::html::NodeId, Option<usize>)> = vec![(node, None)];
    while let Some((n, parent)) = stack.pop() {
        match &tree.node(n).data {
            Html::Element(ei) => {
                let e = &tree.elements[*ei as usize];
                let mut attrs: Vec<(String, String)> = tree
                    .el_attrs(e)
                    .iter()
                    .filter(|a| a.name != attr::ID)
                    .map(|a| (a.name.clone(), a.value.clone()))
                    .collect();
                attrs.push((attr::ID.to_owned(), crate::html::element_id(e.id)));
                let made = out.element(parent, &e.name.to_ascii_lowercase(), attrs);
                for &c in tree.node(n).children.iter().rev() {
                    stack.push((c, Some(made)));
                }
            }
            Html::Text(ti) => {
                out.text(parent, &tree.texts[*ti as usize].text);
            }
            Html::Comment(cm) => {
                out.push(parent, NodeData::Comment(cm.text.clone()));
            }
            _ => {}
        }
    }
    out
}

/// The agent form's hook (CANVAS-COMP-027, CANVAS-EL-010): an outermost instance of an active
/// component is written as its `<uo-use>`, carrying the root's `data-uo-id` (when the form has
/// ids) so a write of the
/// form back keeps the instance (with [`remember_instances`](super::remember_instances) before
/// the write and [`expand_uses_remembering`](super::expand_uses_remembering) after it, every
/// element of it keeps its id). Instances of deleted or unknown components are written out.
pub struct InstanceCollapse<'a> {
    renderer: RefCell<Renderer<'a>>,
}

impl std::fmt::Debug for InstanceCollapse<'_> {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("InstanceCollapse").finish_non_exhaustive()
    }
}

impl<'a> InstanceCollapse<'a> {
    pub fn new(components: &'a Components, parser: &'a dyn ParseHtml) -> Self {
        InstanceCollapse {
            renderer: RefCell::new(Renderer::new(components, parser)),
        }
    }
}

impl crate::html::AgentHook for InstanceCollapse<'_> {
    fn collapse(
        &self,
        doc: &crate::html::FrameDoc,
        element: crate::html::NodeId,
        ids: bool,
    ) -> Option<String> {
        if !doc.tree().is_element(element) {
            return None;
        }
        let component = doc.tree().attr(element, attr::INSTANCE)?;
        let mut renderer = self.renderer.borrow_mut();
        if renderer
            .components
            .get(component)
            .is_none_or(ComponentDef::is_deleted)
        {
            return None;
        }
        let markup = short_form_of(&mut renderer, &doc_fragment(doc, element))?;
        renderer.issues.clear();
        if !ids {
            return Some(markup);
        }
        let id = escape_attribute(&doc.id_of(element));
        Some(markup.replacen(
            &format!("<{USE_TAG}"),
            &format!("<{USE_TAG} {}=\"{id}\"", attr::ID),
            1,
        ))
    }
}
