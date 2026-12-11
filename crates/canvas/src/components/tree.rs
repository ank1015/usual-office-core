//! The component pipeline against a frame's element tree: reading instances, reconciling and
//! rendering them again in place (CANVAS-COMP-003, -009, -011, -015), expanding `<uo-use>`
//! (CANVAS-COMP-008), detaching (CANVAS-COMP-022), and making an unknown component's marker
//! plain markup.
//!
//! The engine's frame document implements [`ElementTree`]: seven calls over stable element ids.
//! Everything else is here, on [`Fragment`]s read from and written back to the tree.

use std::collections::BTreeMap;

use super::error::{Error, Issue};
use super::markup::{Fragment, NodeData};
use super::merge::strip_ids;
use super::model::{Components, USE_TAG, attr};
use super::render::{Ids, InstanceState, Renderer, read_marker};

/// One child of an element (or of the document) in an [`ElementTree`].
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum TreeChild {
    /// An element, by its id.
    Element(String),
    /// Text, decoded (the raw text of a `style` or `script`).
    Text(String),
    Comment(String),
}

/// What the component engine needs of a frame's element tree (CANVAS-EL). Element ids are the
/// tree's stable ids; `None` for a parent is the document itself.
///
/// Markup handed to [`insert`](ElementTree::insert) and [`replace`](ElementTree::replace) carries
/// `data-uo-id="<id>"` on elements that keep an existing element's identity (CANVAS-COMP-003,
/// CANVAS-COMP-008): the tree gives such an element that id when no other element in the tree
/// holds it after the call, else a new one, and never stores the attribute. Elements without it
/// get new ids.
pub trait ElementTree {
    /// An element's tag name in lower case, or `None` for an id the tree does not have.
    fn tag(&self, element: &str) -> Option<String>;
    /// An element's attributes in source order, values decoded.
    fn attributes(&self, element: &str) -> Vec<(String, String)>;
    /// The children of an element, or of the document when `parent` is `None`, in order.
    fn children(&self, parent: Option<&str>) -> Vec<TreeChild>;
    /// Sets an attribute (appended when new), or removes it with `None`.
    fn set_attribute(&mut self, element: &str, name: &str, value: Option<&str>);
    /// Parses `html` as content of `parent` and inserts it before the child node at `index`
    /// (at the end when `index` is the number of children). Returns the ids of the top-level
    /// elements inserted, in order.
    fn insert(&mut self, parent: Option<&str>, index: usize, html: &str) -> Vec<String>;
    /// Removes an element and everything below it.
    fn remove(&mut self, element: &str);
    /// Replaces an element and everything below it with `html`, parsed in the element's
    /// place. Returns the ids of the top-level elements put there, in order.
    fn replace(&mut self, element: &str, html: &str) -> Vec<String>;
    /// Whether an element carries attribute `name`.
    fn has_attr(&self, element: &str, name: &str) -> bool {
        self.attributes(element).iter().any(|(n, _)| n == name)
    }
    /// Value of attribute `name` on `element`, if present.
    fn attr(&self, element: &str, name: &str) -> Option<String> {
        self.attributes(element)
            .into_iter()
            .find(|(n, _)| n == name)
            .map(|(_, v)| v)
    }
    /// Whether `element`'s lowercase tag equals `tag`.
    fn tag_eq(&self, element: &str, tag: &str) -> bool {
        self.tag(element).as_deref() == Some(tag)
    }
    /// Whether `element` is a raw-text tag (`style`, `script`, etc.).
    fn is_raw_text(&self, element: &str) -> bool {
        self.tag(element)
            .is_some_and(|t| super::markup::is_raw_text(&t))
    }
    /// The element children of `parent` (or of the document when `None`), in order.
    fn element_children(&self, parent: Option<&str>) -> Vec<String> {
        self.children(parent)
            .into_iter()
            .filter_map(|c| match c {
                TreeChild::Element(id) => Some(id),
                _ => None,
            })
            .collect()
    }
}

/// Reads an element and everything below it into a fragment, each element carrying its id as
/// `data-uo-id`. The element is `roots[0]`.
pub fn read_fragment(tree: &dyn ElementTree, element: &str) -> Fragment {
    let mut fragment = Fragment::default();
    let Some(tag) = tree.tag(element) else {
        return fragment;
    };
    let mut attrs = tree.attributes(element);
    attrs.retain(|(n, _)| n != attr::ID);
    attrs.push((attr::ID.to_owned(), element.to_owned()));
    let root = fragment.element(None, &tag, attrs);
    let mut stack = vec![(element.to_owned(), root)];
    while let Some((id, node)) = stack.pop() {
        for child in tree.children(Some(&id)) {
            match child {
                TreeChild::Text(text) => {
                    fragment.text(Some(node), &text);
                }
                TreeChild::Comment(text) => {
                    fragment.push(Some(node), NodeData::Comment(text));
                }
                TreeChild::Element(child) => {
                    let tag = tree.tag(&child).unwrap_or_default();
                    let mut attrs = tree.attributes(&child);
                    attrs.retain(|(n, _)| n != attr::ID);
                    attrs.push((attr::ID.to_owned(), child.clone()));
                    let copy = fragment.element(Some(node), &tag, attrs);
                    stack.push((child, copy));
                }
            }
        }
    }
    fragment
}

/// Walks every element id of the tree in document order without cloning attributes on non-matching
/// nodes. `visit(id, is_instance, inside_instance)` returns whether to descend into children.
pub(crate) fn walk_ids(tree: &dyn ElementTree, visit: &mut dyn FnMut(&str, bool, bool) -> bool) {
    let mut stack: Vec<(String, bool)> = tree
        .element_children(None)
        .into_iter()
        .rev()
        .map(|id| (id, false))
        .collect();
    while let Some((id, inside)) = stack.pop() {
        let is_instance = tree.has_attr(&id, attr::INSTANCE);
        if !visit(&id, is_instance, inside) {
            continue;
        }
        if tree.is_raw_text(&id) {
            continue;
        }
        for child in tree.element_children(Some(&id)).into_iter().rev() {
            stack.push((child, inside || is_instance));
        }
    }
}

/// Every element of the tree in document order, with whether it lies inside an instance.
#[allow(clippy::type_complexity)]
pub(crate) fn walk(
    tree: &dyn ElementTree,
    visit: &mut dyn FnMut(&str, &[(String, String)], bool) -> bool,
) {
    walk_ids(tree, &mut |id, _, inside| {
        let attrs = tree.attributes(id);
        visit(id, &attrs, inside)
    });
}

/// An instance in a frame.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct InstanceAt {
    /// Its root element's id: the instance's id.
    pub element: String,
    pub component: String,
    /// Its `data-uo-rev`.
    pub rev: u32,
    /// Inside another instance?
    pub nested: bool,
}

/// Every instance in the tree, in document order (CANVAS-COMP-027's `instances(frame)`).
pub fn instances(tree: &dyn ElementTree) -> Vec<InstanceAt> {
    let mut out = Vec::new();
    walk_ids(tree, &mut |id, is_instance, inside| {
        if is_instance && let Some(marker) = read_marker(&tree.attributes(id)) {
            out.push(InstanceAt {
                element: id.to_owned(),
                component: marker.component,
                rev: marker.rev,
                nested: inside,
            });
        }
        true
    });
    out
}

/// The outermost instances that follow their component: instances of an active component of
/// the tab, not inside another such instance. The markup of an instance of a deleted or unknown
/// component is looked into, since instances inside it still follow.
pub fn following(tree: &dyn ElementTree, components: &Components) -> Vec<String> {
    let mut out = Vec::new();
    walk_ids(tree, &mut |id, is_instance, _| {
        if !is_instance {
            return true;
        }
        let Some(marker) = read_marker(&tree.attributes(id)) else {
            return true;
        };
        if components
            .get(&marker.component)
            .is_some_and(|d| !d.is_deleted())
        {
            out.push(id.to_owned());
            return false;
        }
        true
    });
    out
}

/// What [`rerender`] did with one instance.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Rerendered {
    /// The instance's root id (kept).
    pub element: String,
    /// Was its markup written? An instance whose rendering did not change is not.
    pub written: bool,
}

/// Reconciles an instance with its markup and renders it again at the current revision, in
/// place (CANVAS-COMP-011 steps 1–6). Ids follow paths of part keys (CANVAS-COMP-003); the
/// markup is written only when it changes.
///
/// An instance of a deleted component is left alone (CANVAS-COMP-024). A marker naming a
/// component the tab lacks makes the element plain markup, with `unknown_component`. `None`
/// when the element is no instance.
pub fn rerender(
    tree: &mut dyn ElementTree,
    renderer: &mut Renderer<'_>,
    element: &str,
) -> Option<Rerendered> {
    rerender_inner(tree, renderer, element, None, None)
}

/// [`rerender`], with `change` applied to the reconciled state before rendering: how
/// `changeInstances` sets props and overrides or resets parts (CANVAS-COMP-021). Nothing is
/// changed for an instance of a deleted component (the canvas refuses those with `deleted`).
pub fn rerender_with(
    tree: &mut dyn ElementTree,
    renderer: &mut Renderer<'_>,
    element: &str,
    change: impl FnOnce(&mut InstanceState),
) -> Option<Rerendered> {
    let mut change = Some(change);
    rerender_inner(
        tree,
        renderer,
        element,
        None,
        Some(&mut |s| {
            if let Some(f) = change.take() {
                f(s);
            }
        }),
    )
}

/// The element ids an instance's elements had, by path of part keys from its root (see
/// [`child_path`](super::child_path)): what [`rerender_remembering`] reads and adds to.
pub type IdMemory = BTreeMap<String, String>;

/// A frame's id memory: one [`IdMemory`] per instance, by the instance's root id.
pub type FrameMemory = BTreeMap<String, IdMemory>;

/// [`rerender_with`], giving an element the template brings back the id it had at that path
/// (CANVAS-COMP-005: a condition that holds again, a part shown again by a reset).
///
/// An element left out of a render is removed with its id (CANVAS-COMP-003), so the canvas
/// keeps the ids for it: one [`IdMemory`] per instance, keyed by the instance's root id, held in
/// memory beside the frame's element tree (element ids are never stored in a source, so it does
/// not go in the file). This call reads it for paths the instance does not hold now, and adds
/// every path the instance held before and holds after the render, so ids of elements left out
/// stay in it. An id remembered is given back only when no element of the tree holds it then
/// ([`ElementTree::replace`]'s rule). The canvas drops an instance's memory when the instance
/// is removed or its frame is read again from its source.
pub fn rerender_remembering(
    tree: &mut dyn ElementTree,
    renderer: &mut Renderer<'_>,
    element: &str,
    memory: &mut IdMemory,
    change: impl FnOnce(&mut InstanceState),
) -> Option<Rerendered> {
    let mut change = Some(change);
    rerender_inner(
        tree,
        renderer,
        element,
        Some(memory),
        Some(&mut |s| {
            if let Some(f) = change.take() {
                f(s);
            }
        }),
    )
}

fn rerender_inner(
    tree: &mut dyn ElementTree,
    renderer: &mut Renderer<'_>,
    element: &str,
    memory: Option<&mut IdMemory>,
    change: Option<&mut dyn FnMut(&mut InstanceState)>,
) -> Option<Rerendered> {
    let fragment = read_fragment(tree, element);
    let root = *fragment.roots.first()?;
    let marker = read_marker(fragment.attrs(root))?;
    let components = renderer.components;
    let Some(def) = components.get(&marker.component) else {
        strip_instance(tree, element, None);
        renderer.issues.push(Issue::new(
            "unknown_component",
            format!(
                "this tab has no component {}; its instance was made plain markup",
                marker.component
            ),
        ));
        return Some(Rerendered {
            element: element.to_owned(),
            written: true,
        });
    };
    let unchanged = Rerendered {
        element: element.to_owned(),
        written: false,
    };
    if def.is_deleted() {
        return Some(unchanged);
    }
    let mut merged = renderer.reconcile(&fragment, root)?;
    if let Some(change) = change {
        change(&mut merged.state);
    }
    merged.state = std::mem::take(&mut merged.state).clean();
    let mut ids = Ids::of(&fragment, root);
    if let Some(memory) = &memory {
        let held: Vec<String> = ids.by_path.values().cloned().collect();
        for (path, id) in memory.iter() {
            if !ids.by_path.contains_key(path) && !held.contains(id) {
                ids.by_path.insert(path.clone(), id.clone());
            }
        }
    }
    let mut out = Fragment::default();
    let Some(new_root) = renderer.render(
        &mut out,
        None,
        def.current(),
        &merged.state,
        Some(element),
        &mut ids,
    ) else {
        return Some(unchanged);
    };
    if let Some(memory) = memory {
        // What it held before, then what it holds now.
        memory.extend(Ids::of(&fragment, root).by_path);
        memory.extend(Ids::of(&out, new_root).by_path);
    }
    // Ids go last on each element, as the tree reads them, so an unchanged instance compares
    // equal wherever its slot content carried them.
    for el in out.descendants(new_root) {
        if let Some(id) = out.attr(el, attr::ID).map(str::to_owned) {
            out.set_attr(el, attr::ID, None);
            out.set_attr(el, attr::ID, Some(&id));
        }
    }
    let markup = out.outer_html(new_root);
    if markup == fragment.outer_html(root) {
        return Some(unchanged);
    }
    let put = tree.replace(element, &markup);
    Some(Rerendered {
        element: put.into_iter().next().unwrap_or_else(|| element.to_owned()),
        written: true,
    })
}

/// Renders again, in place, every instance that follows one of `changed` or a component built
/// from one of them (CANVAS-COMP-015), through its outermost following instance. Returns those
/// rendered, written or not.
pub fn propagate(
    tree: &mut dyn ElementTree,
    renderer: &mut Renderer<'_>,
    changed: &[String],
) -> Vec<Rerendered> {
    propagate_inner(tree, renderer, changed, None)
}

/// [`propagate`] with the frame's id memory (see [`rerender_remembering`]): what the canvas
/// calls, so that an element a change leaves out and a later change brings back gets its id
/// again (CANVAS-COMP-005).
pub fn propagate_remembering(
    tree: &mut dyn ElementTree,
    renderer: &mut Renderer<'_>,
    changed: &[String],
    memory: &mut FrameMemory,
) -> Vec<Rerendered> {
    propagate_inner(tree, renderer, changed, Some(memory))
}

fn propagate_inner(
    tree: &mut dyn ElementTree,
    renderer: &mut Renderer<'_>,
    changed: &[String],
    mut memory: Option<&mut FrameMemory>,
) -> Vec<Rerendered> {
    let components = renderer.components;
    let affected: Vec<String> = components
        .active()
        .filter(|d| {
            components
                .closure(&d.id)
                .iter()
                .any(|c| changed.contains(c))
        })
        .map(|d| d.id.clone())
        .collect();
    if affected.is_empty() {
        return Vec::new();
    }
    let mut out = Vec::new();
    for element in following(&*tree, components) {
        let fragment = read_fragment(&*tree, &element);
        let touches = fragment.roots.first().is_some_and(|&root| {
            fragment.descendants(root).into_iter().any(|el| {
                fragment
                    .attr(el, attr::INSTANCE)
                    .is_some_and(|c| affected.iter().any(|a| a == c))
            })
        });
        if !touches {
            continue;
        }
        let done = match memory.as_deref_mut() {
            Some(memory) => {
                let kept = memory.entry(element.clone()).or_default();
                rerender_remembering(tree, renderer, &element, kept, |_| {})
            }
            None => rerender(tree, renderer, &element),
        };
        out.extend(done);
    }
    out
}

/// Expands every `<uo-use>` in the tree into the instance written out in full
/// (CANVAS-COMP-008), outermost first: one naming an unknown or deleted component is removed with
/// `unknown_component` or `deleted_component`. A `data-uo-id` on the `<uo-use>` keeps that
/// element's identity for the instance root. Returns the new instance roots.
pub fn expand_uses(tree: &mut dyn ElementTree, renderer: &mut Renderer<'_>) -> Vec<String> {
    expand_inner(tree, renderer, None)
}

/// [`expand_uses`] with the frame's id memory: a `<uo-use>` that keeps an instance's root id
/// (`data-uo-id`, as the agent form writes it) gives the instance's elements the ids they had
/// by path, so writing the agent form back unchanged keeps every id (CANVAS-EL-010,
/// CANVAS-COMP-003). [`remember_instances`] fills the memory before the write.
pub fn expand_uses_remembering(
    tree: &mut dyn ElementTree,
    renderer: &mut Renderer<'_>,
    memory: &mut FrameMemory,
) -> Vec<String> {
    expand_inner(tree, renderer, Some(memory))
}

/// Adds the ids every instance of the tree holds, by path, to the frame's memory: what the
/// canvas calls before a write that may replace instances with `<uo-use>` (the agent form).
pub fn remember_instances(tree: &dyn ElementTree, memory: &mut FrameMemory) {
    for at in instances(tree) {
        let fragment = read_fragment(tree, &at.element);
        if let Some(&root) = fragment.roots.first() {
            memory
                .entry(at.element)
                .or_default()
                .extend(Ids::of(&fragment, root).by_path);
        }
    }
}

/// Drops the memory of instances the tree no longer holds.
pub fn prune_memory(tree: &dyn ElementTree, memory: &mut FrameMemory) {
    memory.retain(|root, _| tree.has_attr(root, attr::INSTANCE));
}

#[allow(clippy::similar_names)]
fn expand_inner(
    tree: &mut dyn ElementTree,
    renderer: &mut Renderer<'_>,
    mut memory: Option<&mut FrameMemory>,
) -> Vec<String> {
    let mut uses: Vec<String> = Vec::new();
    {
        let tree: &dyn ElementTree = tree;
        walk_ids(tree, &mut |id, _, _| {
            if tree.tag_eq(id, USE_TAG) {
                uses.push(id.to_owned());
                return false;
            }
            true
        });
    }
    let mut out = Vec::new();
    for element in uses {
        let fragment = read_fragment(&*tree, &element);
        let Some(&root) = fragment.roots.first() else {
            continue;
        };
        let reference = fragment
            .attr(root, "component")
            .unwrap_or_default()
            .to_owned();
        let components = renderer.components;
        let Some(def) = components.find(&reference) else {
            renderer.issues.push(Issue::new(
                "unknown_component",
                format!(
                    "no component {reference:?} on this tab or in its libraries; that <uo-use> was \
                     left out"
                ),
            ));
            tree.remove(&element);
            continue;
        };
        if def.is_deleted() {
            renderer.issues.push(
                Issue::new(
                    "deleted_component",
                    format!(
                        "{} is deleted; restore it to use it. That <uo-use> was left out",
                        def.name
                    ),
                )
                .about(&def.id),
            );
            tree.remove(&element);
            continue;
        }
        // The tree's own id for the root, unless the writer named one to keep.
        let keep = tree
            .attributes(&element)
            .into_iter()
            .find(|(n, _)| n == attr::ID)
            .map_or(element.clone(), |(_, v)| v);
        let state = renderer.state_from_use(&fragment, root, def.current());
        let mut ids = Ids::default();
        if let Some(kept) = memory.as_deref_mut().and_then(|m| m.get(&keep)) {
            ids.by_path.clone_from(kept);
        }
        let mut rendered = Fragment::default();
        let Some(new_root) = renderer.render(
            &mut rendered,
            None,
            def.current(),
            &state,
            Some(&keep),
            &mut ids,
        ) else {
            tree.remove(&element);
            continue;
        };
        let put = tree.replace(&element, &rendered.outer_html(new_root));
        out.extend(put.into_iter().take(1));
    }
    out
}

/// The short form of an instance for the agent form (CANVAS-COMP-027): a `<uo-use>` with its
/// props, part overrides and slot content. `None` when the element is no instance.
pub fn short_form(
    tree: &dyn ElementTree,
    renderer: &mut Renderer<'_>,
    element: &str,
) -> Option<String> {
    short_form_of(renderer, &read_fragment(tree, element))
}

/// [`short_form`] of an instance read into a fragment (its root at `roots[0]`).
pub fn short_form_of(renderer: &mut Renderer<'_>, fragment: &Fragment) -> Option<String> {
    let root = *fragment.roots.first()?;
    let marker = read_marker(fragment.attrs(root))?;
    let mut markup = strip_ids(&renderer.use_markup(fragment, root, 0));
    // An outermost instance's root holds its own template's root key, which is no part of an
    // outer template: the short form leaves it out.
    if let Some(key) = fragment.attr(root, attr::PART)
        && let Some(def) = renderer.components.get(&marker.component)
    {
        let template = renderer.template(&def.template);
        let own = template
            .roots
            .first()
            .and_then(|&r| template.attr(r, attr::PART));
        if own == Some(key) {
            let written = format!(
                " {}=\"{}\"",
                attr::PART,
                super::markup::escape_attribute(key)
            );
            let end = markup.find('>').unwrap_or(markup.len());
            if let Some(at) = markup[..end].find(&written) {
                markup.replace_range(at..at + written.len(), "");
            }
        }
    }
    Some(markup)
}

/// Takes an instance's marker off its root and the part keys off its own elements (not those
/// inside instances nested in it, which stay instances); `mark` becomes the root's
/// `data-uo-detached-from`.
pub(crate) fn strip_instance(tree: &mut dyn ElementTree, element: &str, mark: Option<&str>) {
    for name in [
        attr::INSTANCE,
        attr::REV,
        attr::PROPS,
        attr::OVERRIDES,
        attr::PART,
    ] {
        tree.set_attribute(element, name, None);
    }
    if let Some(mark) = mark {
        tree.set_attribute(element, attr::DETACHED_FROM, Some(mark));
    }
    let mut stack: Vec<String> = element_children(tree, element);
    while let Some(id) = stack.pop() {
        if tree.has_attr(&id, attr::PART) {
            tree.set_attribute(&id, attr::PART, None);
        }
        if tree.has_attr(&id, attr::INSTANCE) {
            continue;
        }
        stack.extend(element_children(tree, &id));
    }
}

pub(crate) fn element_children(tree: &dyn ElementTree, parent: &str) -> Vec<String> {
    tree.element_children(Some(parent))
}

/// The first element child with this tag.
pub(crate) fn child_tagged(
    tree: &dyn ElementTree,
    parent: Option<&str>,
    tag: &str,
) -> Option<String> {
    tree.element_children(parent)
        .into_iter()
        .find(|id| tree.tag_eq(id, tag))
}

/// The frame's `<head>`.
pub fn head(tree: &dyn ElementTree) -> Option<String> {
    let html = child_tagged(tree, None, "html")?;
    child_tagged(tree, Some(&html), "head")
}

/// What [`detach`] did.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Detached {
    /// `<component id>.<rev>`, the root's `data-uo-detached-from`.
    pub mark: String,
    /// The detached stylesheet's element id, when this detach added it.
    pub stylesheet: Option<String>,
}

/// Detaches an instance (CANVAS-COMP-022): it keeps its look and ids as plain markup, marked
/// `data-uo-detached-from`; the frame's head gets the frozen, re-scoped copy of the component's
/// CSS once per mark, and the component's head tags as its own.
///
/// spec: the mark's revision is the component's `rev` (not the instance's `renderRev`), since
/// the stylesheet it freezes changes with `rev`.
pub fn detach(
    tree: &mut dyn ElementTree,
    components: &Components,
    element: &str,
) -> Result<Detached, Error> {
    if tree.tag(element).is_none() {
        return Err(Error::not_found_msg(format!("no element {element}")));
    }
    let Some(marker) = read_marker(&tree.attributes(element)) else {
        return Err(Error::invalid(format!("{element} is not an instance")));
    };
    let def = components.get(&marker.component);
    let mark = format!("{}.{}", marker.component, def.map_or(marker.rev, |d| d.rev));
    strip_instance(tree, element, Some(&mark));
    let mut stylesheet = None;
    if let (Some(def), Some(head)) = (def, head(tree)) {
        let existing: Vec<String> = element_children(tree, &head);
        let has_sheet = existing.iter().any(|id| {
            tree.attributes(id)
                .iter()
                .any(|(n, v)| n == attr::DETACHED_CSS && *v == mark)
        });
        if !has_sheet {
            // Own head tags first, as the frame's own, when it lacks them.
            let own: Vec<String> = existing
                .iter()
                .map(|id| strip_ids(&read_fragment(&*tree, id).html()))
                .collect();
            for tag in &def.head {
                if !own.iter().any(|o| o == tag) {
                    let at = tree.children(Some(&head)).len();
                    tree.insert(Some(&head), at, tag);
                }
            }
            if !def.css.trim().is_empty() {
                let scoped = def.css.replace(
                    &format!("[{}=\"{}\"]", attr::INSTANCE, marker.component),
                    &format!("[{}=\"{mark}\"]", attr::DETACHED_FROM),
                );
                let at = tree.children(Some(&head)).len();
                let sheet = format!(
                    "<style {}=\"{mark}\">{}</style>",
                    attr::DETACHED_CSS,
                    super::markup::escape_style_text(&scoped)
                );
                stylesheet = tree.insert(Some(&head), at, &sheet).into_iter().next();
            }
        }
    }
    Ok(Detached { mark, stylesheet })
}

/// A detached stylesheet [`sweep_detached_css`] removed.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SweptSheet {
    /// The removed `<style>` element's id.
    pub element: String,
    /// Its mark, `<component id>.<rev>`.
    pub mark: String,
    /// The component the mark names: the canvas returns `component.changed` for it.
    pub component: String,
    /// The revision the mark names (`None` when the mark has no number).
    pub rev: Option<u32>,
}

/// Removes the detached stylesheets no element of the frame carries the mark of any more
/// (CANVAS-COMP-022). Returns what it removed.
pub fn sweep_detached_css(tree: &mut dyn ElementTree) -> Vec<SweptSheet> {
    let mut marks: Vec<String> = Vec::new();
    let mut sheets: Vec<(String, String)> = Vec::new();
    walk_ids(&*tree, &mut |id, _, _| {
        if let Some(value) = tree.attr(id, attr::DETACHED_FROM)
            && !marks.contains(&value)
        {
            marks.push(value);
        }
        if let Some(value) = tree.attr(id, attr::DETACHED_CSS) {
            sheets.push((id.to_owned(), value));
        }
        true
    });
    let mut removed = Vec::new();
    for (id, mark) in sheets {
        if !marks.contains(&mark) {
            tree.remove(&id);
            let (component, rev) = match mark.rsplit_once('.') {
                Some((component, rev)) if rev.parse::<u32>().is_ok() => {
                    (component.to_owned(), rev.parse().ok())
                }
                _ => (mark.clone(), None),
            };
            removed.push(SweptSheet {
                element: id,
                mark,
                component,
                rev,
            });
        }
    }
    removed
}

/// The elements an element sits in, nearest first, with their attributes (for
/// [`MainCss`](super::MainCss)). Empty for an element the tree does not have.
pub fn ancestors(tree: &dyn ElementTree, element: &str) -> Vec<super::Ancestor> {
    // Depth-first from the document, each entry with the path of ids above it.
    let mut stack: Vec<(String, usize)> = Vec::new();
    let mut path: Vec<String> = Vec::new();
    for child in tree.element_children(None).into_iter().rev() {
        stack.push((child, 0));
    }
    while let Some((id, depth)) = stack.pop() {
        path.truncate(depth);
        if id == element {
            return path
                .iter()
                .rev()
                .map(|a| (tree.tag(a).unwrap_or_default(), tree.attributes(a)))
                .collect();
        }
        path.push(id.clone());
        for child in tree.element_children(Some(&id)).into_iter().rev() {
            stack.push((child, depth + 1));
        }
    }
    Vec::new()
}
