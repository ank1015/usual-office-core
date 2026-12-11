//! The frame document under the component engine: [`ComponentTree`] implements
//! [`ElementTree`](crate::components::ElementTree) over a [`FrameDoc`], every mutation one
//! write through the operation pipeline (parse stability, locks, limits, exact reverse), and
//! [`HtmlParser`] implements [`ParseHtml`](crate::components::ParseHtml) with this parser.

use std::collections::{BTreeMap, BTreeSet};
use std::sync::Arc;

use super::builder::{FragmentContext, parse_fragment};
use super::doc::{Env, Finish, FrameDoc, element_id};
use super::error::{HtmlError, Issue};
use super::ident::{self, fragment_nodes, parse_element_id};
use super::ops::Applied;
use super::tree::{DOCUMENT, Namespace, NodeData, NodeId, Tree};
use crate::components::{self, ElementTree, TreeChild};

/// This parser for the component engine: `html` read as the content of an element named
/// `context` (an HTML element, or `svg` / `math`).
#[derive(Debug, Clone, Copy, Default)]
pub struct HtmlParser;

impl components::ParseHtml for HtmlParser {
    fn parse_fragment(&self, html: &str, context: &str) -> components::Fragment {
        let ns = match context {
            "svg" => Namespace::Svg,
            "math" => Namespace::Mathml,
            _ => Namespace::Html,
        };
        let ctx = FragmentContext {
            ns,
            name: context.to_string(),
            html_integration: false,
            in_form: false,
            quirks: super::tree::Quirks::NoQuirks,
        };
        let tree = parse_fragment(html, &ctx);
        let mut out = components::Fragment::default();
        let mut stack: Vec<(NodeId, Option<usize>)> = fragment_nodes(&tree)
            .into_iter()
            .rev()
            .map(|n| (n, None))
            .collect();
        while let Some((n, parent)) = stack.pop() {
            let made = match &tree.node(n).data {
                NodeData::Element(ei) => {
                    let e = &tree.elements[*ei as usize];
                    Some(
                        out.element(
                            parent,
                            &e.name.to_ascii_lowercase(),
                            tree.el_attrs(e)
                                .iter()
                                .map(|a| (a.name.clone(), a.value.clone()))
                                .collect(),
                        ),
                    )
                }
                NodeData::Text(ti) => {
                    out.text(parent, &tree.texts[*ti as usize].text);
                    None
                }
                NodeData::Comment(c) => {
                    out.push(parent, components::NodeData::Comment(c.text.clone()));
                    None
                }
                _ => None,
            };
            if let Some(m) = made {
                for &c in tree.node(n).children.iter().rev() {
                    stack.push((c, Some(m)));
                }
            }
        }
        out
    }
}

/// A component pass over one frame: the component engine's [`ElementTree`] on a [`FrameDoc`].
///
/// Each mutation is one write through the operation pipeline, under the given [`Env`] (its
/// budget, frame lock and `consequential` flag: a component rewrite caused by another
/// operation is consequential, so locks do not refuse it). The first refusal is kept and every
/// later mutation is skipped; [`finish`](ComponentTree::finish) then undoes what the pass did
/// and returns that error, so a refused pass changes nothing. Otherwise `finish` returns one
/// [`Applied`] for the whole pass: a single guarded reverse ([`super::reverse_of`]), the net
/// element changes, the created ids and the issues.
///
/// Identity: an element of written markup carrying `data-uo-id="eN"` gets `eN` when `eN` was
/// issued in this frame and no element outside the replaced element holds it after the call
/// (and no earlier element of the same markup took it); every other element gets a new id.
/// The attribute is never stored.
pub struct ComponentTree<'d, 'e> {
    doc: &'d mut FrameDoc,
    frame: String,
    env: Env<'e>,
    /// The document before the first change (shared when supplied by caller, else cloned lazily).
    before: Option<Arc<FrameDoc>>,
    mutated: bool,
    issues: Vec<Issue>,
    error: Option<HtmlError>,
}

impl std::fmt::Debug for ComponentTree<'_, '_> {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("ComponentTree")
            .field("frame", &self.frame)
            .field("mutated", &self.mutated)
            .field("error", &self.error)
            .finish_non_exhaustive()
    }
}

impl<'d, 'e> ComponentTree<'d, 'e> {
    pub fn new(doc: &'d mut FrameDoc, frame: &str, env: Env<'e>) -> Self {
        ComponentTree {
            doc,
            frame: frame.to_string(),
            env,
            before: None,
            mutated: false,
            issues: Vec::new(),
            error: None,
        }
    }

    /// Starts a component pass sharing an already-held snapshot of `doc` before the pass,
    /// avoiding a second `FrameDoc::clone()`.
    pub fn with_before(
        doc: &'d mut FrameDoc,
        frame: &str,
        env: Env<'e>,
        before: Arc<FrameDoc>,
    ) -> Self {
        ComponentTree {
            doc,
            frame: frame.to_string(),
            env,
            before: Some(before),
            mutated: false,
            issues: Vec::new(),
            error: None,
        }
    }

    /// The document as it stands.
    pub fn doc(&self) -> &FrameDoc {
        self.doc
    }

    /// The first refusal so far.
    pub fn error(&self) -> Option<&HtmlError> {
        self.error.as_ref()
    }

    /// Ends the pass: what it did, or its first refusal with the document as before.
    ///
    /// # Errors
    ///
    /// The first refusal of a mutation (`locked`, `invalid_structure`, `too_large`, …).
    pub fn finish(self) -> Result<Applied, HtmlError> {
        if !self.mutated {
            return match self.error {
                Some(e) => Err(e),
                None => Ok(Applied {
                    issues: self.issues,
                    ..Applied::default()
                }),
            };
        }
        let before = self.before.expect("captured before first mutation");
        if let Some(e) = self.error {
            *self.doc = (*before).clone();
            return Err(e);
        }
        if self.doc.source == before.source
            && self.doc.element_id_runs() == before.element_id_runs()
        {
            return Ok(Applied {
                issues: self.issues,
                ..Applied::default()
            });
        }
        let reverse = super::undo::reverse_of(&self.frame, &before, self.doc);
        let changes = super::doc::element_changes(&before, self.doc);
        let created = changes.added.clone();
        Ok(Applied {
            reverse: vec![reverse],
            created,
            changes,
            issues: self.issues,
            changed: true,
            edit_size: None,
            retired: Vec::new(),
        })
    }

    fn node(&self, id: &str) -> Option<NodeId> {
        self.doc.node(id).ok()
    }

    /// Runs one write, keeping its result or its refusal.
    fn step(
        &mut self,
        f: impl FnOnce(&mut FrameDoc, &str, &mut Env) -> Result<Applied, HtmlError>,
    ) -> Vec<String> {
        if self.error.is_some() {
            return Vec::new();
        }
        let lazy_before = self.before.is_none().then(|| Arc::new(self.doc.clone()));
        match f(self.doc, &self.frame, &mut self.env) {
            Ok(a) => {
                if a.changed {
                    self.mutated = true;
                    if self.before.is_none() {
                        self.before = lazy_before;
                    }
                }
                self.issues.extend(a.issues);
                a.created
            }
            Err(e) => {
                self.error = Some(e);
                Vec::new()
            }
        }
    }
}

impl ElementTree for ComponentTree<'_, '_> {
    fn tag(&self, element: &str) -> Option<String> {
        let n = self.node(element)?;
        Some(self.doc.tree.el(n).name.to_ascii_lowercase())
    }

    fn attributes(&self, element: &str) -> Vec<(String, String)> {
        self.node(element).map_or_else(Vec::new, |n| {
            self.doc
                .tree
                .attrs(n)
                .iter()
                .map(|a| (a.name.clone(), a.value.clone()))
                .collect()
        })
    }

    fn children(&self, parent: Option<&str>) -> Vec<TreeChild> {
        let p = match parent {
            Some(id) => match self.node(id) {
                Some(n) => n,
                None => return Vec::new(),
            },
            None => DOCUMENT,
        };
        let tree = &self.doc.tree;
        tree.node(p)
            .children
            .iter()
            .filter_map(|&c| match &tree.node(c).data {
                NodeData::Element(ei) => Some(TreeChild::Element(element_id(
                    tree.elements[*ei as usize].id,
                ))),
                NodeData::Text(ti) => Some(TreeChild::Text(tree.texts[*ti as usize].text.clone())),
                NodeData::Comment(c) => Some(TreeChild::Comment(c.text.clone())),
                _ => None,
            })
            .collect()
    }

    fn set_attribute(&mut self, element: &str, name: &str, value: Option<&str>) {
        let element = element.to_string();
        self.step(|doc, frame, env| {
            let n = doc.node(&element)?;
            doc.component_set_attribute(frame, n, name, value, env)
        });
    }

    fn insert(&mut self, parent: Option<&str>, index: usize, html: &str) -> Vec<String> {
        let parent = parent.map(str::to_string);
        self.step(|doc, frame, env| {
            let p = match &parent {
                Some(id) => doc.node(id)?,
                None => {
                    return Err(HtmlError::invalid_structure(
                        "components insert into elements, not the document",
                    ));
                }
            };
            doc.component_insert(frame, p, index, html, env)
        })
    }

    fn remove(&mut self, element: &str) {
        let element = element.to_string();
        self.step(|doc, frame, env| {
            let n = doc.node(&element)?;
            doc.component_remove(frame, n, env)
        });
    }

    fn replace(&mut self, element: &str, html: &str) -> Vec<String> {
        let element = element.to_string();
        self.step(|doc, frame, env| {
            let n = doc.node(&element)?;
            doc.component_replace(frame, n, html, env)
        })
    }

    fn has_attr(&self, element: &str, name: &str) -> bool {
        self.node(element)
            .is_some_and(|n| self.doc.tree.attr(n, name).is_some())
    }

    fn attr(&self, element: &str, name: &str) -> Option<String> {
        let n = self.node(element)?;
        self.doc.tree.attr(n, name).map(str::to_owned)
    }

    fn tag_eq(&self, element: &str, tag: &str) -> bool {
        self.node(element)
            .is_some_and(|n| self.doc.tree.el(n).name.eq_ignore_ascii_case(tag))
    }

    fn is_raw_text(&self, element: &str) -> bool {
        self.node(element).is_some_and(|n| {
            let name = self.doc.tree.el(n).name.as_str();
            name.eq_ignore_ascii_case("script")
                || name.eq_ignore_ascii_case("style")
                || name.eq_ignore_ascii_case("title")
                || name.eq_ignore_ascii_case("textarea")
                || name.eq_ignore_ascii_case("xmp")
        })
    }

    fn element_children(&self, parent: Option<&str>) -> Vec<String> {
        let p = match parent {
            Some(id) => match self.node(id) {
                Some(n) => n,
                None => return Vec::new(),
            },
            None => DOCUMENT,
        };
        let tree = &self.doc.tree;
        tree.node(p)
            .children
            .iter()
            .filter_map(|&c| match &tree.node(c).data {
                NodeData::Element(ei) => Some(element_id(tree.elements[*ei as usize].id)),
                _ => None,
            })
            .collect()
    }
}

impl FrameDoc {
    /// The ids written markup claims: `eN` for a claim when it was issued and is not held by
    /// an element outside `freed` (nor claimed earlier); 0 otherwise.
    fn claimed_ids(
        &self,
        f: &Tree,
        elements: &[NodeId],
        claims: &BTreeMap<usize, String>,
        freed: &BTreeSet<u32>,
    ) -> BTreeMap<NodeId, u32> {
        let mut taken = BTreeSet::new();
        let mut out = BTreeMap::new();
        for &el in elements {
            let Some(t) = f.el(el).start else { continue };
            let Some(id) = claims
                .get(&t.span.start_usize())
                .and_then(|c| parse_element_id(c))
            else {
                continue;
            };
            let held = self.by_id.contains_key(&id) && !freed.contains(&id);
            if self.issued(id) && !held && taken.insert(id) {
                out.insert(el, id);
            }
        }
        out
    }
}

/// An element and its subtree's elements, by node.
fn subtree_elements(f: &Tree, tops: &[NodeId]) -> Vec<NodeId> {
    tops.iter()
        .flat_map(|&t| f.elements_from(t).collect::<Vec<_>>())
        .collect()
}

impl FrameDoc {
    /// `setAttribute` without the canvas-owned refusal: the component engine writes its own
    /// `data-uo-*` attributes.
    pub(crate) fn component_set_attribute(
        &mut self,
        frame: &str,
        node: NodeId,
        name: &str,
        value: Option<&str>,
        env: &mut Env,
    ) -> Result<Applied, HtmlError> {
        self.set_attribute_owned(
            frame,
            node,
            name,
            value,
            env,
            Finish {
                skip_reverse: true,
                skip_changes: true,
                ..Finish::default()
            },
        )
    }

    /// Removes one element in a component pass without computing per-step reverse/changes.
    pub(crate) fn component_remove(
        &mut self,
        frame: &str,
        node: NodeId,
        env: &mut Env,
    ) -> Result<Applied, HtmlError> {
        self.remove_elements_with(
            frame,
            &[node],
            env,
            Finish {
                skip_reverse: true,
                skip_changes: true,
                ..Finish::default()
            },
        )
    }

    /// Parses `html` in `parent` and puts it before the child node at `index`.
    pub(crate) fn component_insert(
        &mut self,
        frame: &str,
        parent: NodeId,
        index: usize,
        html: &str,
        env: &mut Env,
    ) -> Result<Applied, HtmlError> {
        let ctx = self.fragment_context(parent);
        let stripped = ident::strip(html, Some(&ctx), env.budget)?;
        let f = match stripped.tree {
            Some(tree) => tree,
            None => ident::parse(&stripped.text, Some(&ctx), env.budget)?,
        };
        let tops = fragment_nodes(&f);
        let elements = subtree_elements(&f, &tops);
        let ids = self.claimed_ids(&f, &elements, &stripped.claims, &BTreeSet::new());
        self.insert_parsed(
            frame,
            parent,
            index,
            &stripped.text,
            &f,
            &tops,
            &ids,
            env,
            stripped.issues,
            Finish {
                skip_reverse: true,
                skip_changes: true,
                ..Finish::default()
            },
        )
    }

    /// Replaces `node` with `html`, parsed in its parent; ids by claim only.
    pub(crate) fn component_replace(
        &mut self,
        frame: &str,
        node: NodeId,
        html: &str,
        env: &mut Env,
    ) -> Result<Applied, HtmlError> {
        let freed: BTreeSet<u32> = self
            .tree
            .elements_from(node)
            .map(|n| self.tree.el(n).id)
            .collect();
        let Some(parent) = self.tree.parent_element(node) else {
            return Err(HtmlError::invalid_structure("the root cannot be replaced"));
        };
        let ctx = self.fragment_context(parent);
        let stripped = ident::strip(html, Some(&ctx), env.budget)?;
        let f = match stripped.tree {
            Some(tree) => tree,
            None => ident::parse(&stripped.text, Some(&ctx), env.budget)?,
        };
        let tops = fragment_nodes(&f);
        let elements = subtree_elements(&f, &tops);
        let ids = self.claimed_ids(&f, &elements, &stripped.claims, &freed);
        self.replace_parsed(
            frame,
            node,
            &stripped.text,
            &f,
            &tops,
            &ids,
            env,
            Finish {
                region: Some(freed),
                skip_reverse: true,
                skip_changes: true,
                ..Finish::default()
            },
            stripped.issues,
        )
    }
}
