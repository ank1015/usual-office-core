//! The component, prototype and token work over a frame's element tree: a read-only tree for
//! reads, and one `html::ComponentTree` pass per frame for writes, whose reverse is the pass's
//! `restoreHtml` (CANVAS-COMP-015, CANVAS-PROTO-008, CANVAS-TOKEN-005).

use std::sync::Arc;

use crate::apply::Tx;
use crate::change::{Cause, Issue};
use crate::components::{self, Components, ElementTree, FrameMemory, Renderer, TreeChild};
use crate::error::{Error, Result};
use crate::html::{self, ComponentTree, DOCUMENT, Env, HtmlParser, NodeData};

/// A frame's parsed document as an element tree, for reads. Its writes change nothing: the
/// functions given it only read.
#[derive(Debug, Clone, Copy)]
pub struct ReadTree<'a>(pub &'a html::FrameDoc);

impl ElementTree for ReadTree<'_> {
    fn tag(&self, element: &str) -> Option<String> {
        let n = self.0.node(element).ok()?;
        Some(self.0.tree().el(n).name.to_ascii_lowercase())
    }

    fn attributes(&self, element: &str) -> Vec<(String, String)> {
        self.0.node(element).map_or_else(
            |_| Vec::new(),
            |n| {
                self.0
                    .tree()
                    .attrs(n)
                    .iter()
                    .map(|a| (a.name.clone(), a.value.clone()))
                    .collect()
            },
        )
    }

    fn children(&self, parent: Option<&str>) -> Vec<TreeChild> {
        let p = match parent {
            Some(id) => match self.0.node(id) {
                Ok(n) => n,
                Err(_) => return Vec::new(),
            },
            None => DOCUMENT,
        };
        let tree = self.0.tree();
        tree.node(p)
            .children
            .iter()
            .filter_map(|&c| match &tree.node(c).data {
                NodeData::Element(_) => Some(TreeChild::Element(self.0.id_of(c))),
                NodeData::Text(ti) => Some(TreeChild::Text(tree.texts[*ti as usize].text.clone())),
                NodeData::Comment(cm) => Some(TreeChild::Comment(cm.text.clone())),
                _ => None,
            })
            .collect()
    }

    fn set_attribute(&mut self, _: &str, _: &str, _: Option<&str>) {}

    fn insert(&mut self, _: Option<&str>, _: usize, _: &str) -> Vec<String> {
        Vec::new()
    }

    fn remove(&mut self, _: &str) {}

    fn replace(&mut self, _: &str, _: &str) -> Vec<String> {
        Vec::new()
    }

    fn has_attr(&self, element: &str, name: &str) -> bool {
        self.0
            .node(element)
            .is_ok_and(|n| self.0.tree().attr(n, name).is_some())
    }

    fn attr(&self, element: &str, name: &str) -> Option<String> {
        let n = self.0.node(element).ok()?;
        self.0.tree().attr(n, name).map(str::to_owned)
    }

    fn tag_eq(&self, element: &str, tag: &str) -> bool {
        self.0
            .node(element)
            .is_ok_and(|n| self.0.tree().el(n).name.eq_ignore_ascii_case(tag))
    }

    fn is_raw_text(&self, element: &str) -> bool {
        self.0.node(element).is_ok_and(|n| {
            let name = self.0.tree().el(n).name.as_str();
            name.eq_ignore_ascii_case("script")
                || name.eq_ignore_ascii_case("style")
                || name.eq_ignore_ascii_case("title")
                || name.eq_ignore_ascii_case("textarea")
                || name.eq_ignore_ascii_case("xmp")
        })
    }

    fn element_children(&self, parent: Option<&str>) -> Vec<String> {
        let p = match parent {
            Some(id) => match self.0.node(id) {
                Ok(n) => n,
                Err(_) => return Vec::new(),
            },
            None => DOCUMENT,
        };
        let tree = self.0.tree();
        tree.node(p)
            .children
            .iter()
            .filter_map(|&c| match &tree.node(c).data {
                NodeData::Element(_) => Some(self.0.id_of(c)),
                _ => None,
            })
            .collect()
    }
}

/// A component module error as the canvas's.
pub(crate) fn component_error(e: &components::Error) -> Error {
    Error::new(e.code(), e.message())
}

/// A component module issue as the canvas's, in a frame.
pub(crate) fn component_issue(i: &components::Issue, frame: Option<&str>) -> Issue {
    Issue {
        frame: i.frame.clone().or_else(|| frame.map(str::to_owned)),
        element: i.element.clone(),
        id: i.id.clone(),
        ..Issue::new(i.code, i.message.clone())
    }
}

/// Whether a frame's source holds component instances, by its text (no parse).
pub(crate) fn has_instances(source: &str) -> bool {
    // Attribute names are matched as the tag scan reads them: in any case.
    let needle = components::attr::INSTANCE.as_bytes();
    source.contains(components::attr::INSTANCE)
        || source
            .as_bytes()
            .windows(needle.len())
            .any(|w| w.eq_ignore_ascii_case(needle))
}

/// Whether a source holds `<uo-use>` short forms to expand, by its text (no parse).
pub(crate) fn has_uses(source: &str) -> bool {
    let bytes = source.as_bytes();
    bytes
        .windows(components::USE_TAG.len() + 1)
        .any(|w| w[0] == b'<' && w[1..].eq_ignore_ascii_case(components::USE_TAG.as_bytes()))
}

impl Tx<'_> {
    /// One pass over a frame's tree: `f` gets the tree, a renderer of `components` and the
    /// frame's instance memory. `cause` names a consequential pass (locks do not stop it); an
    /// operation's own writes have none. What it wrote is one change with one reverse; the
    /// renderer's issues are the batch's.
    pub(crate) fn tree_pass<R>(
        &mut self,
        frame: &str,
        cause: Option<Cause>,
        direct: bool,
        components: &Components,
        f: impl FnOnce(&mut ComponentTree<'_, '_>, &mut Renderer<'_>, &mut FrameMemory) -> R,
    ) -> Result<R> {
        let mut memory: FrameMemory = self
            .s
            .memory
            .remove(frame)
            .map(|m| Arc::try_unwrap(m).unwrap_or_else(|m| (*m).clone()))
            .unwrap_or_default();
        let mut out = None;
        let mut issues = Vec::new();
        let edited = self.try_edit_with_before(frame, cause, None, |before, doc, env| {
            let inner = Env {
                budget: &mut *env.budget,
                created: env.created,
                frame_locked: env.frame_locked,
                consequential: env.consequential,
                held: env.held,
                held_extra: env.held_extra,
                retired: env.retired,
                forms: env.forms,
                fresh: env.fresh.as_deref_mut(),
            };
            let mut tree = ComponentTree::with_before(doc, frame, inner, Arc::clone(before));
            let mut renderer = Renderer::new(components, &HtmlParser);
            out = Some(f(&mut tree, &mut renderer, &mut memory));
            issues = std::mem::take(&mut renderer.issues);
            tree.finish()
        });
        if !memory.is_empty() {
            self.s.memory.insert(frame.to_owned(), Arc::new(memory));
        }
        let edited = edited?;
        for i in &issues {
            self.issue(component_issue(i, Some(frame)));
        }
        if let Some(edited) = edited {
            self.commit_edit(frame, cause, direct, edited);
        }
        Ok(out.expect("the pass ran"))
    }
}
