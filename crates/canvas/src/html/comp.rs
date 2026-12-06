//! The frame document under the component engine: [`ComponentTree`] implements
//! [`ElementTree`](crate::components::ElementTree) over a [`FrameDoc`], every mutation one
//! write through the operation pipeline (parse stability, locks, limits, exact reverse), and
//! [`HtmlParser`] implements [`ParseHtml`](crate::components::ParseHtml) with this parser.

use std::collections::{BTreeMap, BTreeSet};

use super::builder::{FragmentContext, parse_fragment};
use super::doc::{Env, Finish, FrameDoc, common_ends, element_id};
use super::error::{HtmlError, Issue};
use super::ident::{self, fragment_nodes, parse_element_id};
use super::ops::{Applied, ElementChanges, ElementOp, ElementRef, SourceEdit};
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
                NodeData::Element(e) => Some(
                    out.element(
                        parent,
                        &e.name.to_ascii_lowercase(),
                        e.attrs
                            .iter()
                            .map(|a| (a.name.clone(), a.value.clone()))
                            .collect(),
                    ),
                ),
                NodeData::Text { text, .. } => {
                    out.text(parent, text);
                    None
                }
                NodeData::Comment { text, .. } => {
                    out.push(parent, components::NodeData::Comment(text.clone()));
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
/// [`Applied`] for the whole pass: a single `restoreHtml` reverse, the net element changes, the
/// created ids and the issues.
///
/// Identity: an element of written markup carrying `data-uo-id="eN"` gets `eN` when `eN` was
/// issued in this frame and no element outside the replaced element holds it after the call
/// (and no earlier element of the same markup took it); every other element gets a new id.
/// The attribute is never stored.
pub struct ComponentTree<'d, 'e> {
    doc: &'d mut FrameDoc,
    frame: String,
    env: Env<'e>,
    /// The source and ids before the first change.
    before: Option<(String, Vec<[u32; 2]>)>,
    changes: ElementChanges,
    issues: Vec<Issue>,
    error: Option<HtmlError>,
}

impl std::fmt::Debug for ComponentTree<'_, '_> {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("ComponentTree")
            .field("frame", &self.frame)
            .field("changes", &self.changes)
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
            changes: ElementChanges::default(),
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
        let Some((source, runs)) = self.before else {
            return match self.error {
                Some(e) => Err(e),
                None => Ok(Applied {
                    issues: self.issues,
                    ..Applied::default()
                }),
            };
        };
        let unchanged = self.doc.source == source && self.doc.element_id_runs() == runs;
        let (prefix, suffix) = common_ends(&self.doc.source, &source);
        let reverse = ElementOp::RestoreHtml {
            frame: self.frame.clone(),
            edits: vec![SourceEdit {
                offset: prefix,
                length: self.doc.source.len() - prefix - suffix,
                text: source[prefix..source.len() - suffix].to_string(),
            }],
            ids: runs,
        };
        if let Some(e) = self.error {
            let mut env = Env::new(self.env.budget);
            env.consequential = true;
            self.doc
                .apply(&reverse, &mut env)
                .expect("undoing a component pass applies");
            return Err(e);
        }
        if unchanged {
            return Ok(Applied {
                issues: self.issues,
                ..Applied::default()
            });
        }
        let order: Vec<String> = self
            .doc
            .tree
            .elements()
            .map(|n| self.doc.id_of(n))
            .collect();
        let added: BTreeSet<&String> = self.changes.added.iter().collect();
        let created = order.into_iter().filter(|id| added.contains(id)).collect();
        Ok(Applied {
            reverse: vec![reverse],
            created,
            changes: self.changes,
            issues: self.issues,
            changed: true,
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
        let before = (self.doc.source.clone(), self.doc.element_id_runs());
        match f(self.doc, &self.frame, &mut self.env) {
            Ok(a) => {
                if a.changed && self.before.is_none() {
                    self.before = Some(before);
                }
                self.issues.extend(a.issues);
                merge_changes(&mut self.changes, &a.changes);
                a.created
            }
            Err(e) => {
                self.error = Some(e);
                Vec::new()
            }
        }
    }
}

/// Folds one step's changes into a pass's net changes.
fn merge_changes(net: &mut ElementChanges, step: &ElementChanges) {
    for id in &step.removed {
        if let Some(i) = net.added.iter().position(|x| x == id) {
            net.added.remove(i);
        } else if !net.removed.contains(id) {
            net.changed.retain(|x| x != id);
            net.removed.push(id.clone());
        }
    }
    for id in &step.added {
        if let Some(i) = net.removed.iter().position(|x| x == id) {
            net.removed.remove(i);
            if !net.changed.contains(id) {
                net.changed.push(id.clone());
            }
        } else if !net.added.contains(id) {
            net.added.push(id.clone());
        }
    }
    for id in &step.changed {
        if !net.added.contains(id) && !net.changed.contains(id) {
            net.changed.push(id.clone());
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
                .el(n)
                .attrs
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
                NodeData::Element(e) => Some(TreeChild::Element(element_id(e.id))),
                NodeData::Text { text, .. } => Some(TreeChild::Text(text.clone())),
                NodeData::Comment { text, .. } => Some(TreeChild::Comment(text.clone())),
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
            doc.apply(
                &ElementOp::RemoveElements {
                    frame: frame.to_string(),
                    elements: vec![ElementRef::Id(element)],
                },
                env,
            )
        });
    }

    fn replace(&mut self, element: &str, html: &str) -> Vec<String> {
        let element = element.to_string();
        self.step(|doc, frame, env| {
            let n = doc.node(&element)?;
            doc.component_replace(frame, n, html, env)
        })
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
            let Some(t) = &f.el(el).start else { continue };
            let Some(id) = claims.get(&t.span.start).and_then(|c| parse_element_id(c)) else {
                continue;
            };
            let held = self.by_id.contains_key(&id) && !freed.contains(&id);
            if id < self.next_id && !held && taken.insert(id) {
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
        self.set_attribute_owned(frame, node, name, value, env)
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
        let f = ident::parse(&stripped.text, Some(&ctx), env.budget)?;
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
        let f = ident::parse(&stripped.text, Some(&ctx), env.budget)?;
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
                ..Finish::default()
            },
            stripped.issues,
        )
    }
}
