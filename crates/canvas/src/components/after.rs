//! What a batch's writes to a frame do to components, in the same batch (CANVAS-COMP-002, -011,
//! -013, PROTO-008): instance edits become overrides, edited mains fold into their definitions,
//! a removed main leaves `main: null`, a marked element is made the main again when the
//! component has none, and a copy of a main is made an instance.

use std::collections::{BTreeMap, HashMap};

use super::error::Issue;
use super::fold::fold_main;
use super::frame::variant_attrs;
use super::model::{ComponentDef, Components, MainRef, Revise, attr};
use super::ops::ComponentOp;
use super::render::{ParseHtml, Renderer, read_marker};
use super::scope::{MainCss, component_css};
use super::tree::{
    ElementTree, FrameMemory, Rerendered, TreeChild, ancestors, propagate_remembering,
    read_fragment, rerender_remembering,
};
use super::write::{MarkerFate, marker_fate};
use crate::tokens::Stamp;

/// What [`reconcile_after_write`] did.
#[derive(Debug, Clone, Default)]
#[cfg_attr(test, derive(PartialEq))]
pub struct AfterWrite {
    /// Components whose definitions changed (a fold, a CSS edit, `main` set or cleared), in
    /// order: the canvas returns `component.changed` for each.
    pub changed: Vec<String>,
    /// Components whose rendering changed (`renderRev` moved). This frame's instances of them
    /// are rendered already; the canvas calls
    /// [`propagate_remembering`](super::propagate_remembering) with them on every other frame
    /// that holds instances, in the same batch.
    pub propagate: Vec<String>,
    /// Mains folded into their definitions (their element ids).
    pub folded: Vec<String>,
    /// Elements that carried a main marker and were made instances (copies of a main, mains of
    /// library components).
    pub instances_made: Vec<String>,
    /// Instances rendered again (edited ones, made ones, and followers of a fold in this frame).
    pub rendered: Vec<Rerendered>,
    /// The reverse: each changed definition put back as it was. Add it to the batch's reverse.
    pub reverse: Vec<ComponentOp>,
    pub issues: Vec<Issue>,
}

/// The frame's elements, read once: parents, tags and attributes, in document order.
struct Scan {
    ids: Vec<String>,
    parent: Vec<Option<usize>>,
    tag: Vec<String>,
    attrs: Vec<Vec<(String, String)>>,
    /// Inside an instance (not counting itself)?
    inside: Vec<bool>,
    at: HashMap<String, usize>,
}

impl Scan {
    fn of(tree: &dyn ElementTree) -> Scan {
        let mut scan = Scan {
            ids: Vec::new(),
            parent: Vec::new(),
            tag: Vec::new(),
            attrs: Vec::new(),
            inside: Vec::new(),
            at: HashMap::new(),
        };
        let mut stack: Vec<(String, Option<usize>)> = element_children(tree, None)
            .into_iter()
            .rev()
            .map(|id| (id, None))
            .collect();
        while let Some((id, parent)) = stack.pop() {
            let index = scan.ids.len();
            let tag = tree.tag(&id).unwrap_or_default();
            let attrs = tree.attributes(&id);
            let inside = parent.is_some_and(|p| scan.inside[p] || scan.is_instance(p));
            scan.at.insert(id.clone(), index);
            scan.ids.push(id.clone());
            scan.parent.push(parent);
            scan.inside.push(inside);
            scan.attrs.push(attrs);
            let raw = super::markup::is_raw_text(&tag);
            scan.tag.push(tag);
            if !raw {
                for child in element_children(tree, Some(&id)).into_iter().rev() {
                    stack.push((child, Some(index)));
                }
            }
        }
        scan
    }

    fn attr(&self, index: usize, name: &str) -> Option<&str> {
        self.attrs[index]
            .iter()
            .find(|(n, _)| n == name)
            .map(|(_, v)| v.as_str())
    }

    fn is_instance(&self, index: usize) -> bool {
        self.attr(index, attr::INSTANCE).is_some()
    }

    /// The component an element is a main candidate of: it carries the main marker, is no
    /// instance and is not inside one.
    fn main_of(&self, index: usize) -> Option<&str> {
        if self.inside[index] || self.is_instance(index) {
            return None;
        }
        self.attr(index, attr::COMPONENT)
    }

    /// Itself and the elements it sits in, nearest first.
    fn up(&self, index: usize) -> impl Iterator<Item = usize> + '_ {
        std::iter::successors(Some(index), |&i| self.parent[i])
    }
}

fn element_children(tree: &dyn ElementTree, parent: Option<&str>) -> Vec<String> {
    tree.children(parent)
        .into_iter()
        .filter_map(|c| match c {
            TreeChild::Element(id) => Some(id),
            TreeChild::Text(_) | TreeChild::Comment(_) => None,
        })
        .collect()
}

/// Definitions as they were before this call first changed them.
#[derive(Default)]
struct Before {
    defs: BTreeMap<String, (Option<u32>, ComponentDef)>,
    order: Vec<String>,
}

impl Before {
    fn touch(&mut self, components: &Components, id: &str) {
        if self.defs.contains_key(id) {
            return;
        }
        if let Some(index) = components.components.iter().position(|d| d.id == id) {
            let def = components.components[index].clone();
            self.defs
                .insert(id.to_owned(), (u32::try_from(index).ok(), def));
            self.order.push(id.to_owned());
        }
    }
}

/// Reconciles a frame after a batch wrote it, in the same batch. The canvas calls it for every
/// frame a batch's element writes changed, after the write (and after the write's `<uo-use>`
/// tags are expanded), with `written` the ids of the elements the write changed or created, on
/// a [`ComponentTree`](crate::html::ComponentTree) with `env.consequential` set. In order:
///
/// 1. Each written element inside an instance renders that instance (its outermost following
///    one) again, so that its edits become overrides (CANVAS-COMP-011, PROTO-008); a pasted
///    instance rendered at an older revision is merged.
/// 2. Each definition whose main was in this frame and is gone (removed, or its marker removed)
///    gets `main: null`. An element carrying the marker of a component with no main becomes its
///    main again (undo, paste, version restore) and is folded. A copy of a main, and a main of a
///    library component, are made instances; their differences become overrides
///    (CANVAS-COMP-002). A marker of an unknown or deleted component is left as markup.
/// 3. Each main with a written element in it (or its `data-uo-component-source` style written)
///    folds into its definition as one new revision (CANVAS-COMP-013): new elements and copies
///    get fresh part keys, the template, props and slots are taken, the style's text becomes
///    `rawCss` scoped as `css`.
/// 4. This frame's instances of every component whose rendering changed are rendered again.
///
/// `memory` is the frame's id memory (CANVAS-COMP-005). The definitions in `components` are
/// changed in place; [`AfterWrite::reverse`] puts them back.
#[allow(clippy::too_many_lines, clippy::too_many_arguments)] // the four steps in order
pub fn reconcile_after_write(
    tree: &mut dyn ElementTree,
    frame: &str,
    written: &[String],
    components: &mut Components,
    parser: &dyn ParseHtml,
    stamp: &Stamp,
    memory: &mut FrameMemory,
) -> AfterWrite {
    let mut out = AfterWrite::default();
    let mut before = Before::default();
    let scan = Scan::of(&*tree);
    let written: Vec<usize> = written
        .iter()
        .filter_map(|w| scan.at.get(w).copied())
        .collect();

    // Mains a written element is in, and source styles written, by component.
    let mut touched: Vec<String> = Vec::new();
    let mut styled: Vec<(String, String)> = Vec::new();
    for &w in &written {
        if let Some(main) = scan.up(w).find(|&i| scan.main_of(i).is_some())
            && !touched.contains(&scan.ids[main])
        {
            touched.push(scan.ids[main].clone());
        }
        if scan.tag[w] == "style"
            && let Some(component) = scan.attr(w, attr::COMPONENT_SOURCE)
            && !styled.iter().any(|(c, _)| c == component)
        {
            styled.push((component.to_owned(), scan.ids[w].clone()));
        }
    }

    // 1. Instances with written elements, through their outermost following instance.
    let mut edited: Vec<String> = Vec::new();
    for &w in &written {
        let mut target = None;
        for i in scan.up(w) {
            let Some(marker) = read_marker(&scan.attrs[i]) else {
                continue;
            };
            match components.get(&marker.component) {
                Some(def) if !def.is_deleted() => target = Some(i),
                // An unknown component's marker is made plain markup by the render.
                None if target.is_none() => target = Some(i),
                _ => {}
            }
        }
        if let Some(i) = target
            && !edited.contains(&scan.ids[i])
        {
            edited.push(scan.ids[i].clone());
        }
    }
    if !edited.is_empty() {
        let mut r = Renderer::new(&*components, parser);
        for element in &edited {
            let ids = memory.entry(element.clone()).or_default();
            if let Some(done) = rerender_remembering(tree, &mut r, element, ids, |_| {}) {
                out.rendered.push(done);
            }
        }
        out.issues.append(&mut r.issues);
    }

    // 2. Mains: gone, found again, or copies.
    let scan = if edited.is_empty() {
        scan
    } else {
        Scan::of(&*tree)
    };
    let mut candidates: Vec<(String, Vec<usize>)> = Vec::new();
    for i in 0..scan.ids.len() {
        if let Some(component) = scan.main_of(i) {
            match candidates.iter_mut().find(|(c, _)| c == component) {
                Some((_, list)) => list.push(i),
                None => candidates.push((component.to_owned(), vec![i])),
            }
        }
    }
    let gone: Vec<String> = components
        .components
        .iter()
        .filter(|d| !d.is_deleted())
        .filter(|d| {
            d.main.as_ref().is_some_and(|m| {
                m.frame == frame
                    && scan
                        .at
                        .get(&m.element)
                        .is_none_or(|&i| scan.main_of(i) != Some(d.id.as_str()))
            })
        })
        .map(|d| d.id.clone())
        .collect();
    for id in &gone {
        before.touch(components, id);
        if let Some(def) = components.get_mut(id) {
            def.main = None;
        }
    }
    let mut make_instances: Vec<(String, String)> = Vec::new();
    let mut fold: Vec<(String, String)> = Vec::new();
    for (component, list) in &candidates {
        for &i in list {
            let at = MainRef {
                frame: frame.to_owned(),
                element: scan.ids[i].clone(),
            };
            match marker_fate(components, component, &at) {
                MarkerFate::Main => {
                    let def = components
                        .get(component)
                        .expect("a main's component is known");
                    if def.main.is_none() {
                        before.touch(components, component);
                        if let Some(def) = components.get_mut(component) {
                            def.main = Some(at.clone());
                        }
                        fold.push((component.clone(), at.element));
                    } else if touched.contains(&at.element) {
                        fold.push((component.clone(), at.element));
                    }
                }
                MarkerFate::Instance => make_instances.push((component.clone(), at.element)),
                MarkerFate::Plain => {}
            }
        }
    }
    // A written source style folds with its main.
    for (component, _) in &styled {
        if let Some(main) = components
            .get(component)
            .filter(|d| !d.is_deleted() && !d.is_library())
            .and_then(|d| d.main.as_ref())
            .filter(|m| m.frame == frame)
            && !fold.iter().any(|(c, _)| c == component)
        {
            fold.push((component.clone(), main.element.clone()));
        }
    }
    if !make_instances.is_empty() {
        let mut r = Renderer::new(&*components, parser);
        for (component, element) in &make_instances {
            let Some(def) = components.get(component) else {
                continue;
            };
            // Template-only attributes go: an instance's markup never carries them.
            for i in scan.at.get(element).map_or(0, |&i| i)..scan.ids.len() {
                if !scan.up(i).any(|a| scan.ids[a] == *element) {
                    break;
                }
                for name in [attr::PROP, attr::IF, attr::SLOT, attr::SLOT_SUGGEST] {
                    if scan.attr(i, name).is_some() {
                        tree.set_attribute(&scan.ids[i], name, None);
                    }
                }
            }
            tree.set_attribute(element, attr::COMPONENT, None);
            tree.set_attribute(element, attr::INSTANCE, Some(component));
            tree.set_attribute(element, attr::REV, Some(&def.render_rev.to_string()));
            let ids = memory.entry(element.clone()).or_default();
            if let Some(done) = rerender_remembering(tree, &mut r, element, ids, |_| {}) {
                out.instances_made.push(done.element.clone());
                out.rendered.push(done);
            }
        }
        out.issues.append(&mut r.issues);
    }

    // 3. Fold the mains.
    for (component, element) in &fold {
        let Some(def) = components.get(component) else {
            continue;
        };
        let fragment = read_fragment(&*tree, element);
        let Some(&root) = fragment.roots.first() else {
            continue;
        };
        let mut r = Renderer::new(&*components, parser);
        let folded = fold_main(&mut r, &fragment, root, def);
        out.issues.append(&mut r.issues);
        out.issues.extend(folded.issues.iter().cloned());
        let mut revise = folded.revise.clone();
        if let Some((_, style)) = styled.iter().find(|(c, _)| c == component) {
            let text: String = tree
                .children(Some(style))
                .into_iter()
                .filter_map(|c| match c {
                    TreeChild::Text(t) => Some(t),
                    _ => None,
                })
                .collect();
            if text != def.raw_css {
                let above = ancestors(&*tree, element);
                let variants = variant_attrs(def);
                let css = component_css(
                    component,
                    &MainCss {
                        fragment: &fragment,
                        root,
                        ancestors: &above,
                        variant_attrs: &variants,
                    },
                    "",
                    &text,
                );
                out.issues
                    .extend(css.issues.into_iter().map(|i| i.about(component)));
                revise = Revise {
                    css: Some(css.css),
                    raw_css: Some(css.raw_css),
                    ..revise
                };
            }
        }
        for (id, key) in &folded.keys {
            tree.set_attribute(id, attr::PART, Some(key));
        }
        before.touch(components, component);
        let Some(def) = components.get_mut(component) else {
            continue;
        };
        let render_rev = def.render_rev;
        def.revise(revise, stamp);
        def.next_part = def.next_part.max(folded.next_part);
        if def.render_rev != render_rev && !out.propagate.contains(component) {
            out.propagate.push(component.clone());
        }
        out.folded.push(element.clone());
    }

    // 4. This frame's followers.
    if !out.propagate.is_empty() {
        let mut r = Renderer::new(&*components, parser);
        let done = propagate_remembering(tree, &mut r, &out.propagate, memory);
        out.rendered.extend(done);
        out.issues.append(&mut r.issues);
    }

    for id in before.order {
        let (index, old) = before.defs.remove(&id).expect("touched");
        if components.get(&id) != Some(&old) {
            out.changed.push(id.clone());
            out.reverse.push(ComponentOp::PutComponent {
                component: id,
                value: Some(Box::new(old)),
                index,
            });
        }
    }
    for issue in &mut out.issues {
        if issue.frame.is_none() {
            issue.frame = Some(frame.to_owned());
        }
    }
    out
}
