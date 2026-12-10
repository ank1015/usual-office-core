//! The design systems in frames: component instances (CANVAS-COMP-015, -020 to -022, -027),
//! mains (CANVAS-COMP-002), marks moved by a rename (CANVAS-TOKEN-009), interactions
//! (CANVAS-PROTO-008, -010), each one `html::ComponentTree` pass per frame.

use std::collections::BTreeMap;
use std::sync::Arc;

use crate::apply::Tx;
use crate::change::{Cause, ChangeKind};
use crate::components::{
    self, ComponentOp, Components, Fragment, FrameMemory, InstancePlace, NodeData, Revise,
    WriteMain,
};
use crate::error::{Error, Result};
use crate::html::{self, ElementRef};
use crate::model::{Redo, Rewrite};
use crate::op::Op;
use crate::prototypes::{self, ProtoOp};
use crate::trees::{ReadTree, component_error, component_issue, has_instances, has_uses};

/// Whether a source holds interactions, by its text (no parse).
pub(crate) fn has_interactions(source: &str) -> bool {
    source.contains(prototypes::ATTR_ON) || source.contains(prototypes::ATTR_INTERACTIONS)
}

/// An element operation with its `<uo-use>` tags closed (CANVAS-COMP-010), and the
/// `unclosed_use` issues, when closing changed its markup.
fn close_op_uses(op: &html::ElementOp) -> Option<(html::ElementOp, Vec<components::Issue>)> {
    let mut op = op.clone();
    let (html::ElementOp::ReplaceChildren { html: markup, .. }
    | html::ElementOp::ReplaceElement { html: markup, .. }
    | html::ElementOp::InsertElements { html: markup, .. }
    | html::ElementOp::SetDocument {
        html: markup,
        ids: None,
        ..
    }) = &mut op
    else {
        return None;
    };
    let closed = components::close_uses(markup);
    if closed.html == *markup {
        return None;
    }
    *markup = closed.html;
    Some((op, closed.issues))
}

/// The markup an element operation writes.
fn written_text(op: &html::ElementOp) -> Option<&str> {
    match op {
        html::ElementOp::ReplaceChildren { html, .. }
        | html::ElementOp::ReplaceElement { html, .. }
        | html::ElementOp::InsertElements { html, .. }
        | html::ElementOp::SetDocument { html, .. } => Some(html),
        html::ElementOp::ReplaceText { replace, .. } => Some(replace),
        _ => None,
    }
}

/// Two passes over one document as one: `b` ran after `a`.
pub(crate) fn chain(a: html::Applied, b: html::Applied) -> html::Applied {
    if !b.changed {
        let mut a = a;
        a.issues.extend(b.issues);
        return a;
    }
    if !a.changed {
        let mut b = b;
        let mut issues = a.issues;
        issues.extend(b.issues);
        b.issues = issues;
        return b;
    }
    let mut changes = a.changes;
    crate::linked::merge_changes(&mut changes, &b.changes);
    let mut reverse = b.reverse;
    reverse.extend(a.reverse);
    let mut created = a.created;
    created.retain(|id| !b.changes.removed.contains(id));
    created.extend(b.created);
    let mut issues = a.issues;
    issues.extend(b.issues);
    html::Applied {
        reverse,
        created,
        changes,
        issues,
        changed: true,
    }
}

fn proto_error(e: &prototypes::Error) -> Error {
    Error::new(e.code(), e.message())
}

impl Tx<'_> {
    /// Records a consequential pass on a streaming frame's stream, to run when it ends
    /// (CANVAS-AGENT-020). Returns whether it was deferred.
    fn defer(&mut self, frame: &str, cause: Cause, redo: Redo) -> bool {
        let Some(stream) = self.s.streams.get_mut(frame) else {
            return false;
        };
        if !stream
            .pending
            .iter()
            .any(|p| p.redo.as_ref() == Some(&redo))
        {
            stream.pending.push(Rewrite {
                cause,
                rename: None,
                redo: Some(redo),
                run: Arc::new(|_, _| Ok(html::Applied::default())),
            });
        }
        true
    }

    /// Runs a deferred pass when its stream ends.
    pub(crate) fn redo(&mut self, frame: &str, cause: Cause, redo: &Redo) -> Result<()> {
        let components = self.s.components.clone();
        match redo {
            Redo::Link(link) => {
                let Some(l) = self.s.links.iter().find(|l| l.id == *link).cloned() else {
                    return Ok(());
                };
                let run = crate::linked::link_rewrite(frame, l).run;
                self.edit_doc(frame, Some(cause), false, None, |doc, env| run(doc, env))?;
            }
            Redo::Propagate(ids) => {
                self.tree_pass(frame, Some(cause), false, &components, |tree, r, memory| {
                    components::propagate_remembering(tree, r, ids, memory)
                })?;
            }
            Redo::SyncMain(id) => {
                if let Some(def) = components.get(id) {
                    let sync =
                        self.tree_pass(frame, Some(cause), false, &components, |tree, r, _| {
                            components::sync_main(tree, r, def)
                        })?;
                    for i in &sync.issues {
                        self.issue(component_issue(i, Some(frame)));
                    }
                }
            }
            Redo::Marks(id, from, to) => {
                self.tree_pass(frame, Some(cause), false, &components, |tree, _, _| {
                    components::move_marks(tree, id, *from, *to)
                })?;
            }
        }
        Ok(())
    }

    /// The frames holding instances, by the marker (no parse).
    fn instance_frames(&self) -> Vec<String> {
        self.s
            .frames_in_order()
            .filter(|f| has_instances(f.doc.source()))
            .map(|f| f.id.clone())
            .collect()
    }

    /// Moves a component's instance marks from one render revision to another in every frame
    /// (CANVAS-TOKEN-009), consequentially.
    pub(crate) fn move_marks(&mut self, id: &str, from: u32, to: u32, cause: Cause) -> Result<()> {
        if from == to {
            return Ok(());
        }
        for frame in self.instance_frames() {
            let redo = Redo::Marks(id.to_owned(), from, to);
            if !self.defer(&frame, cause, redo.clone()) {
                self.redo(&frame, cause, &redo)?;
            }
        }
        Ok(())
    }

    /// What follows a change of definitions (CANVAS-COMP-015): the instances of `propagate`
    /// rendered again in every frame, and the mains of `propagate` and `restyle` brought up to
    /// their definitions, consequentially.
    pub(crate) fn follow_components(
        &mut self,
        propagate: &[String],
        restyle: &[String],
        cause: Cause,
    ) -> Result<()> {
        if !propagate.is_empty() {
            for frame in self.instance_frames() {
                let redo = Redo::Propagate(propagate.to_vec());
                if !self.defer(&frame, cause, redo.clone()) {
                    self.redo(&frame, cause, &redo)?;
                }
            }
        }
        let mut seen: Vec<&String> = Vec::new();
        for id in propagate.iter().chain(restyle) {
            if seen.contains(&id) {
                continue;
            }
            seen.push(id);
            let Some(main) = self.s.components.get(id).and_then(|d| d.main.clone()) else {
                continue;
            };
            if self.s.frame(&main.frame).is_none() {
                continue;
            }
            let redo = Redo::SyncMain(id.clone());
            if !self.defer(&main.frame, cause, redo.clone()) {
                self.redo(&main.frame, cause, &redo)?;
            }
        }
        Ok(())
    }

    /// Sets `css` from `rawCss` for the components whose `rawCss` alone changed (CANVAS-COMP-014):
    /// scoped against the main, or against the template written as one.
    pub(crate) fn rescope(&mut self, before: &Components) {
        let ids: Vec<String> = self
            .s
            .components
            .components
            .iter()
            .filter(|d| {
                before
                    .get(&d.id)
                    .is_some_and(|b| b.raw_css != d.raw_css && b.css == d.css)
            })
            .map(|d| d.id.clone())
            .collect();
        for id in ids {
            let def = self.s.components.get(&id).expect("listed").clone();
            let mut scoped = None;
            if let Some(main) = &def.main {
                let mut meter = self.s.meter();
                if let Ok((_, d)) = self.s.read_doc(&main.frame, &mut meter) {
                    scoped = components::scoped_css(&ReadTree(d), &def);
                }
            }
            let scoped = scoped.unwrap_or_else(|| {
                let mut r = components::Renderer::new(&self.s.components, &html::HtmlParser);
                components::scoped_css_from_template(&mut r, &def)
            });
            for i in &scoped.issues {
                self.issue(component_issue(i, None));
            }
            if let Some(d) = Arc::make_mut(&mut self.s.components)
                .components
                .iter_mut()
                .find(|d| d.id == id)
            {
                d.css = scoped.css;
            }
        }
    }

    /// The short forms a write left expanded into instances, keeping the ids of instances the
    /// write wrote back (CANVAS-COMP-027); then the frame's mains reconciled (CANVAS-COMP-002):
    /// for a new frame and a stream's end, which write the whole document.
    pub(crate) fn expand_written(&mut self, frame: &str) -> Result<()> {
        let Some(f) = self.s.frame(frame) else {
            return Ok(());
        };
        let uses = has_uses(f.doc.source());
        let mains = self.has_mains(frame, f.doc.source());
        if !uses && !mains {
            return Ok(());
        }
        let components = self.s.components.clone();
        let cause = self.s.streams.get(frame).map(|_| Cause::Stream);
        if uses {
            self.tree_pass(frame, cause, true, &components, |tree, r, memory| {
                components::expand_uses_remembering(tree, r, memory);
                components::prune_memory(&*tree, memory);
            })?;
        }
        if !mains || self.writing_main {
            return Ok(());
        }
        // The whole document was written: its mains and source styles are the written elements.
        let written: Vec<String> = {
            let mut meter = self.s.meter();
            let (_, d) = self.s.read_doc(frame, &mut meter)?;
            let t = d.tree();
            t.elements()
                .filter(|&n| {
                    let e = t.el(n);
                    e.attr(components::attr::COMPONENT).is_some()
                        || e.attr(components::attr::COMPONENT_SOURCE).is_some()
                })
                .map(|n| d.id_of(n))
                .collect()
        };
        let mut next = (*self.s.components).clone();
        let stamp = self.stamp();
        let after = self.tree_pass(frame, cause, true, &components, |tree, _, memory| {
            components::reconcile_after_write(
                tree,
                frame,
                &written,
                &mut next,
                &html::HtmlParser,
                &stamp,
                memory,
            )
        })?;
        self.s.components = Arc::new(next);
        self.after_reconcile(frame, after, Vec::new())
    }

    /// Whether a frame may hold a main to reconcile: a main marker in its source, or a
    /// component whose main is recorded there.
    fn has_mains(&self, frame: &str, source: &str) -> bool {
        source.contains(components::attr::COMPONENT)
            || self
                .s
                .components
                .components
                .iter()
                .any(|d| d.main.as_ref().is_some_and(|m| m.frame == frame))
    }

    /// What reconciling a frame after a write did, put in the batch: the definitions it changed
    /// (`component.changed`, their reverse), its issues, the detached stylesheets it swept, and
    /// the instances of the components whose rendering changed rendered again in every other
    /// frame (CANVAS-COMP-002, -015, -022).
    fn after_reconcile(
        &mut self,
        frame: &str,
        after: components::AfterWrite,
        swept: Vec<components::SweptSheet>,
    ) -> Result<()> {
        for i in &after.issues {
            self.issue(component_issue(i, Some(frame)));
        }
        let mut changed = after.changed;
        for sheet in swept {
            if self.s.components.get(&sheet.component).is_some()
                && !changed.contains(&sheet.component)
            {
                changed.push(sheet.component);
            }
        }
        for id in &changed {
            self.record(self.change(ChangeKind::ComponentChanged).id(id));
        }
        self.undo_all(after.reverse.into_iter().map(Op::Components).collect());
        if after.propagate.is_empty() {
            return Ok(());
        }
        let others: Vec<String> = self
            .instance_frames()
            .into_iter()
            .filter(|f| f != frame)
            .collect();
        for other in others {
            let redo = Redo::Propagate(after.propagate.clone());
            if !self.defer(&other, Cause::Component, redo.clone()) {
                self.redo(&other, Cause::Component, &redo)?;
            }
        }
        Ok(())
    }

    /// An element operation with the component work of a write around it (CANVAS-COMP-002,
    /// -010, -011, -027, -029): `<uo-use>` tags closed and the components it names adopted from
    /// the supplied libraries before it; the instances it may write back remembered first; its
    /// short forms expanded after; then, in the same pass, its instance edits made overrides, its
    /// main edits folded, mains removed, found again or copied reconciled, and detached
    /// stylesheets no element uses swept. Reverse forms (`restoreHtml`, `setDocument` with ids)
    /// are taken as they are: the batch they undo carries its definitions back itself.
    #[allow(clippy::too_many_lines)] // the work before, in and after the write
    pub(crate) fn element_write(
        &mut self,
        frame: &str,
        forms: Option<&html::FormContext>,
        op: &html::ElementOp,
    ) -> Result<Option<crate::apply::Edited>> {
        let reverse_form = matches!(
            op,
            html::ElementOp::RestoreHtml { .. }
                | html::ElementOp::RestoreRegion { .. }
                | html::ElementOp::RestoreAttributes { .. }
                | html::ElementOp::SetDocument { ids: Some(_), .. }
        );
        let mut closed = None;
        if !reverse_form {
            if let Some((op, issues)) = close_op_uses(op) {
                for i in &issues {
                    self.issue(component_issue(i, Some(frame)));
                }
                closed = Some(op);
            }
            if let Some(text) = written_text(closed.as_ref().unwrap_or(op)) {
                let resolved = components::resolve_uses(
                    &self.s.components,
                    &Arc::clone(&self.s.libraries),
                    text,
                );
                for i in &resolved.issues {
                    self.issue(component_issue(i, Some(frame)));
                }
                for adopt in &resolved.adopt {
                    self.components_op(adopt)?;
                }
            }
        }
        let op = closed.as_ref().unwrap_or(op);
        let op_has_uses = written_text(op).is_some_and(has_uses);
        let instances = self
            .s
            .frame(frame)
            .is_some_and(|f| has_instances(f.doc.source()));
        let recorded_main = self
            .s
            .components
            .components
            .iter()
            .any(|d| d.main.as_ref().is_some_and(|m| m.frame == frame));
        let components = Arc::clone(&self.s.components);
        let mut next_components: Option<Components> = None;
        let stamp = self.stamp();
        let mut memory: Option<FrameMemory> = None;
        let existing_memory = self.s.memory.get(frame).cloned();
        let mut issues = Vec::new();
        let mut after = None;
        let mut swept = Vec::new();
        let mut passes_changed = false;
        let edited = self.try_edit(frame, None, forms, |doc, env| {
            if instances && op_has_uses {
                let mem = memory.get_or_insert_with(|| {
                    existing_memory
                        .as_ref()
                        .map(|m| (**m).clone())
                        .unwrap_or_default()
                });
                components::remember_instances(&ReadTree(doc), mem);
            }
            let mut a = doc.apply(op, env)?;
            // A reverse puts back exactly what was there: the passes after it are its own.
            if !a.changed || reverse_form {
                return Ok(a);
            }
            let source = doc.source();
            let uses = has_uses(source);
            let has_inst_now = has_instances(source);
            let has_comp_attr = source.contains(components::attr::COMPONENT);
            let has_detached_css = source.contains(components::attr::DETACHED_CSS);
            let any_reconcile_surface =
                instances || recorded_main || has_inst_now || has_comp_attr || has_detached_css;
            if !uses && !any_reconcile_surface {
                return Ok(a);
            }
            if uses {
                let inner = html::Env {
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
                let mem = memory.get_or_insert_with(|| {
                    existing_memory
                        .as_ref()
                        .map(|m| (**m).clone())
                        .unwrap_or_default()
                });
                let mut tree = html::ComponentTree::new(doc, frame, inner);
                let mut r = components::Renderer::new(&components, &html::HtmlParser);
                components::expand_uses_remembering(&mut tree, &mut r, mem);
                issues = std::mem::take(&mut r.issues);
                let expanded = tree.finish()?;
                if expanded.changed {
                    passes_changed = true;
                }
                a = chain(a, expanded);
            }
            let source = doc.source();
            let has_detached_css = source.contains(components::attr::DETACHED_CSS);
            let has_comp_attr = source.contains(components::attr::COMPONENT);
            // Fast path: if no main is on this frame, no element was removed, no detached CSS
            // exists, and none of the written elements lie inside a component instance, component
            // reconciliation cannot change anything.
            let written_in_instance = || -> bool {
                let t = doc.tree();
                a.created
                    .iter()
                    .chain(&a.changes.added)
                    .chain(&a.changes.changed)
                    .any(|id| {
                        let Ok(mut node) = doc.node(id) else {
                            return false;
                        };
                        loop {
                            if t.el(node).attr(components::attr::INSTANCE).is_some() {
                                return true;
                            }
                            let Some(p) = t.parent_element(node) else {
                                return false;
                            };
                            node = p;
                        }
                    })
            };
            let need_reconcile = recorded_main
                || has_comp_attr
                || (instances && !a.changes.removed.is_empty())
                || (has_instances(source) && written_in_instance());
            if !need_reconcile && !has_detached_css {
                if let Some(mem) = memory.as_mut() {
                    components::prune_memory(&ReadTree(doc), mem);
                }
                return Ok(a);
            }
            let mut written: Vec<String> = Vec::new();
            if need_reconcile {
                written.clone_from(&a.created);
                for id in a.changes.added.iter().chain(&a.changes.changed) {
                    if !written.contains(id) {
                        written.push(id.clone());
                    }
                }
            }
            // What the write brings about is consequential: locks do not stop it.
            let inner = html::Env {
                budget: &mut *env.budget,
                created: env.created,
                frame_locked: env.frame_locked,
                consequential: true,
                held: env.held,
                held_extra: env.held_extra,
                retired: env.retired,
                forms: env.forms,
                fresh: env.fresh.as_deref_mut(),
            };
            let mut tree = html::ComponentTree::new(doc, frame, inner);
            if need_reconcile {
                let next = next_components.get_or_insert_with(|| (*components).clone());
                let mem = memory.get_or_insert_with(|| {
                    existing_memory
                        .as_ref()
                        .map(|m| (**m).clone())
                        .unwrap_or_default()
                });
                after = Some(components::reconcile_after_write(
                    &mut tree,
                    frame,
                    &written,
                    next,
                    &html::HtmlParser,
                    &stamp,
                    mem,
                ));
            }
            if has_detached_css {
                swept = components::sweep_detached_css(&mut tree);
            }
            if let Some(mem) = memory.as_mut() {
                components::prune_memory(&tree, mem);
            }
            let pass2 = tree.finish()?;
            if pass2.changed {
                passes_changed = true;
            }
            Ok(chain(a, pass2))
        })?;
        for i in &issues {
            self.issue(component_issue(i, Some(frame)));
        }
        // The passes' reverses are each guarded against the state the step before left: the
        // write and its passes are undone as one, against the state they all left.
        let mut edited = edited;
        if passes_changed
            && let Some(e) = edited.as_mut()
            && !matches!(op, html::ElementOp::SetDocument { .. })
        {
            e.applied.reverse = vec![html::reverse_of(frame, &e.before, &e.doc)];
        }
        if edited.is_some() {
            if let Some(memory) = memory {
                if memory.is_empty() {
                    self.s.memory.remove(frame);
                } else {
                    self.s.memory.insert(frame.to_owned(), Arc::new(memory));
                }
            }
            if let Some(after) = after {
                if let Some(next) = next_components
                    && (!after.changed.is_empty() || !after.reverse.is_empty())
                {
                    self.s.components = Arc::new(next);
                }
                // The other frames follow once this frame's write is in.
                let propagate = after.propagate.clone();
                self.after_reconcile(
                    frame,
                    components::AfterWrite {
                        propagate: Vec::new(),
                        ..after
                    },
                    swept,
                )?;
                self.follow_written.extend(propagate);
            } else if !swept.is_empty() {
                self.after_reconcile(frame, components::AfterWrite::default(), swept)?;
            }
        }
        Ok(edited)
    }

    /// The instances of the components an element write folded, rendered again in every frame
    /// but `frame`, after its write is in (CANVAS-COMP-015).
    pub(crate) fn follow_write(&mut self, frame: &str) -> Result<()> {
        let propagate = std::mem::take(&mut self.follow_written);
        if propagate.is_empty() {
            return Ok(());
        }
        self.after_reconcile(
            frame,
            components::AfterWrite {
                propagate,
                ..components::AfterWrite::default()
            },
            Vec::new(),
        )
    }

    fn writable(&mut self, frame: &str) -> Result<()> {
        let f = self
            .s
            .frame(frame)
            .ok_or_else(|| Error::not_found("frame", frame))?;
        if f.locked {
            return Err(crate::error::locked_frame(frame));
        }
        self.claim_source(frame, false)
    }

    /// `insertInstance` (CANVAS-COMP-020).
    pub fn insert_instance(
        &mut self,
        frame: &str,
        component: &str,
        props: Option<&BTreeMap<String, String>>,
        to: Option<&serde_json::Value>,
    ) -> Result<()> {
        self.writable(frame)?;
        let place = match to {
            None => None,
            Some(to) => {
                // A `{ new: n }` element is resolved to its id first.
                let mut to = to.clone();
                if let Some(element) = to.get("element").filter(|e| !e.is_string()) {
                    let r: ElementRef = serde_json::from_str(&element.to_string())
                        .map_err(|e| Error::invalid(format!("to.element: {e}")))?;
                    let created = self.created_ids(frame);
                    let mut meter = self.s.meter();
                    let (_, d) = self.s.read_doc(frame, &mut meter)?;
                    let node = d.resolve(&r, &created)?;
                    to["element"] = serde_json::Value::String(d.id_of(node));
                }
                Some(InstancePlace::from_value(&to).map_err(|e| component_error(&e))?)
            }
        };
        let components = self.s.components.clone();
        let inserted = self
            .tree_pass(frame, None, true, &components, |tree, r, _| {
                components::insert_instance(tree, r, component, props, place.as_ref())
            })?
            .map_err(|e| component_error(&e))?;
        for i in &inserted.issues {
            self.issue(component_issue(i, Some(frame)));
        }
        Ok(())
    }

    /// `changeInstances` (CANVAS-COMP-021).
    pub fn change_instances(&mut self, frame: &str, changes: &[serde_json::Value]) -> Result<()> {
        self.writable(frame)?;
        let components = self.s.components.clone();
        let done = self
            .tree_pass(frame, None, true, &components, |tree, r, memory| {
                components::change_instances(tree, r, changes, memory)
            })?
            .map_err(|e| component_error(&e))?;
        for i in &done.issues {
            self.issue(component_issue(i, Some(frame)));
        }
        Ok(())
    }

    /// `detachAllInstances` (CANVAS-COMP-022), in every frame of the tab.
    pub fn detach_all_instances(&mut self, component: &str) -> Result<()> {
        let components = self.s.components.clone();
        let def = components
            .find(component)
            .ok_or_else(|| Error::not_found("component", component))?;
        for frame in self.instance_frames() {
            let f = self.s.frame(&frame).expect("listed");
            if !f
                .doc
                .tags()
                .iter()
                .any(|t| t.attr(components::attr::INSTANCE) == Some(def.id.as_str()))
            {
                continue;
            }
            self.writable(&frame)?;
            self.tree_pass(&frame, None, true, &components, |tree, _, memory| {
                components::detach_all_instances(tree, &components, component, memory)
            })?
            .map_err(|e| component_error(&e))?;
        }
        Ok(())
    }

    /// The interaction operations (CANVAS-PROTO-008): attributes on their element. In the same
    /// pass, an interaction written on a main folds into its component, which carries it to the
    /// instances, and one written inside an instance becomes that instance's override
    /// (CANVAS-COMP-010, -013). The reverse form is taken as it is: the batch it undoes carries
    /// its definitions back itself.
    pub fn interaction_op(&mut self, op: &ProtoOp) -> Result<()> {
        let (frame, element) = match op {
            ProtoOp::SetInteractions { frame, element, .. }
            | ProtoOp::AddInteraction { frame, element, .. }
            | ProtoOp::ChangeInteraction { frame, element, .. }
            | ProtoOp::RemoveInteraction { frame, element, .. }
            | ProtoOp::Connect { frame, element, .. }
            | ProtoOp::RestoreInteractionAttributes { frame, element, .. } => {
                (frame.clone(), element.clone())
            }
            ProtoOp::SetFlowStart { .. } => {
                return Err(Error::invalid("setFlowStart is a page operation"));
            }
        };
        let f = self
            .s
            .frame(&frame)
            .ok_or_else(|| Error::not_found("frame", &frame))?;
        let locked = f.locked;
        let reconcile = !matches!(op, ProtoOp::RestoreInteractionAttributes { .. })
            && (has_instances(f.doc.source()) || self.has_mains(&frame, f.doc.source()));
        self.claim_source(&frame, false)?;
        let components = Arc::clone(&self.s.components);
        let mut next = (*components).clone();
        let stamp = self.stamp();
        let (write, after) = self
            .tree_pass(&frame, None, true, &components, |tree, _, memory| {
                let write = prototypes::apply_interaction_op(tree, op, locked)?;
                let after = (reconcile && !write.set.is_empty()).then(|| {
                    components::reconcile_after_write(
                        tree,
                        &frame,
                        std::slice::from_ref(&element),
                        &mut next,
                        &html::HtmlParser,
                        &stamp,
                        memory,
                    )
                });
                Ok((write, after))
            })?
            .map_err(|e| proto_error(&e))?;
        if let Some(after) = after {
            self.s.components = Arc::new(next);
            self.after_reconcile(&frame, after, Vec::new())?;
        }
        let page = self.s.frame(&frame).map(|f| f.page.clone());
        for c in &write.changes {
            let kind = ChangeKind::parse(c.kind)
                .ok_or_else(|| Error::invalid(format!("{} is not a change kind", c.kind)))?;
            let mut change = self.change(kind).frame(&frame).id(&c.id);
            change.page.clone_from(&page);
            self.record(change);
        }
        Ok(())
    }

    /// Points copied frames' interactions at the copies (CANVAS-PROTO-010). `map` gives each
    /// copied frame's copy.
    /// A copied main is made an instance (CANVAS-COMP-002) first.
    pub(crate) fn remap_targets(&mut self, map: &BTreeMap<String, String>) -> Result<()> {
        for copy in map.values() {
            if !self
                .s
                .frame(copy)
                .is_some_and(|f| f.doc.source().contains(components::attr::COMPONENT))
            {
                continue;
            }
            let components = Arc::clone(&self.s.components);
            let mut next = (*components).clone();
            let stamp = self.stamp();
            let after = self.tree_pass(
                copy,
                Some(Cause::Component),
                false,
                &components,
                |tree, _, memory| {
                    components::reconcile_after_write(
                        tree,
                        copy,
                        &[],
                        &mut next,
                        &html::HtmlParser,
                        &stamp,
                        memory,
                    )
                },
            )?;
            self.s.components = Arc::new(next);
            self.after_reconcile(copy, after, Vec::new())?;
        }
        let components = self.s.components.clone();
        for copy in map.values() {
            if !self
                .s
                .frame(copy)
                .is_some_and(|f| has_interactions(f.doc.source()))
            {
                continue;
            }
            // spec: the remap is a consequential write of the duplicate (locks do not stop
            // it); a copy is a new frame, so its cause is never recorded.
            self.tree_pass(
                copy,
                Some(Cause::Component),
                false,
                &components,
                |tree, _, _| prototypes::remap_frame_targets(tree, |id| map.get(id).cloned()),
            )?;
        }
        Ok(())
    }

    /// The batch's write diagnostics besides `unknown_token` (CANVAS-AGENT-024): `asset_missing`
    /// and `hardcoded_token_value` for the HTML it wrote, `unknown_link` and `missing_target`
    /// for the frames it wrote.
    pub(crate) fn write_issues(&mut self, written: &[String]) {
        let written_html = std::mem::take(&mut self.written_html);
        let mut missing: Vec<(String, String)> = Vec::new();
        for (frame, html) in &written_html {
            for asset in crate::doc::asset_refs(html) {
                if self.s.asset(&asset).is_none()
                    && !missing.iter().any(|(f, a)| f == frame && *a == asset)
                {
                    missing.push((frame.clone(), asset));
                }
            }
        }
        for (frame, asset) in missing {
            self.issue(crate::change::Issue {
                frame: Some(frame),
                id: Some(asset.clone()),
                ..crate::change::Issue::new(
                    "asset_missing",
                    format!("asset:{asset} names no asset of this canvas"),
                )
            });
        }
        let pairs: Vec<(&str, &str)> = written_html
            .iter()
            .map(|(f, h)| (f.as_str(), h.as_str()))
            .collect();
        for h in crate::tokens::hardcoded_token_values(&self.s.tokens, &pairs) {
            self.issue(crate::change::Issue {
                frame: Some(h.frame),
                id: Some(h.token),
                ..crate::change::Issue::new(crate::tokens::HardcodedValue::CODE, h.message)
            });
        }
        let mut found = Vec::new();
        {
            let mut meter = self.s.meter();
            for frame in written {
                let Some(f) = self.s.frame(frame) else {
                    continue;
                };
                let links = f.doc.source().contains(crate::linked::ATTR);
                let wired = has_interactions(f.doc.source());
                if !links && !wired {
                    continue;
                }
                let Ok(d) = f.doc.get(&mut meter.budget) else {
                    continue;
                };
                if links {
                    for (n, link) in crate::linked::linked(d) {
                        if !self.s.links.iter().any(|l| l.id == link) {
                            found.push(crate::change::Issue {
                                frame: Some(frame.clone()),
                                element: Some(d.id_of(n)),
                                id: Some(link.clone()),
                                ..crate::change::Issue::new(
                                    "unknown_link",
                                    format!("data-uo-link names no link {link:?} of this canvas"),
                                )
                            });
                        }
                    }
                }
                if wired {
                    for w in prototypes::wired_elements(&ReadTree(d)) {
                        for target in prototypes::missing_targets(&w.interactions, |id| {
                            self.s.frame(id).is_some()
                        }) {
                            found.push(crate::change::Issue {
                                frame: Some(frame.clone()),
                                element: Some(w.element.clone()),
                                id: Some(target.clone()),
                                ..crate::change::Issue::new(
                                    "missing_target",
                                    format!(
                                        "an interaction targets {target:?}, no frame of this canvas"
                                    ),
                                )
                            });
                        }
                    }
                }
            }
        }
        for issue in found {
            self.issue(issue);
        }
    }

    /// `updateComponent` with `props`, `html`, `find` + `replace`, `css`, `head` or `main`
    /// (CANVAS-COMP-019): the name, description, code and the checks are the module's; the
    /// template is folded (CANVAS-COMP-013) as one new revision, which every instance and the main
    /// then follow (CANVAS-COMP-015).
    // spec: the template is folded from the new text and the main is then written from the
    // definition, rather than the main being written first and folded back; the result is the
    // same main and template.
    #[allow(clippy::too_many_lines)] // the checks, the template, the revision, the main
    pub(crate) fn update_component(&mut self, op: &ComponentOp) -> Result<()> {
        let ComponentOp::UpdateComponent {
            component,
            name,
            description,
            code,
            props,
            html,
            find,
            replace,
            css,
            head,
            expected_rev,
            main,
        } = op
        else {
            return Err(Error::invalid("not updateComponent"));
        };
        // The component is found once, by id or name, and kept by id: a rename in the same
        // operation does not lose it.
        let id = self
            .s
            .components
            .find(component)
            .map(|d| d.id.clone())
            .ok_or_else(|| Error::not_found("component", component))?;
        if let Some(head) = head {
            components::check_head(head).map_err(|e| component_error(&e))?;
        }
        self.components_op(&ComponentOp::UpdateComponent {
            component: id.clone(),
            name: name.clone(),
            description: description.clone(),
            code: code.clone(),
            props: None,
            html: None,
            find: None,
            replace: None,
            css: None,
            head: None,
            expected_rev: *expected_rev,
            main: None,
        })?;
        let index = self
            .s
            .components
            .components
            .iter()
            .position(|d| d.id == id)
            .ok_or_else(|| Error::not_found("component", component))?;
        let old = self.s.components.components[index].clone();
        if find.is_some() != replace.is_some() {
            return Err(Error::invalid("find and replace are given together"));
        }
        for prop in props.iter().flatten() {
            components::check_prop(prop).map_err(|e| component_error(&e))?;
        }
        let mut template = html.clone().unwrap_or_else(|| old.template.clone());
        if let (Some(find), Some(replace)) = (find, replace) {
            let count = if find.is_empty() {
                0
            } else {
                template.matches(find.as_str()).count()
            };
            if count == 0 {
                let in_css = !find.is_empty() && old.raw_css.contains(find.as_str());
                return Err(Error::new(
                    "not_found",
                    format!(
                        "{find:?} is not in the template of {}{}",
                        old.name,
                        if in_css {
                            "; it is in its CSS, so give css"
                        } else {
                            ""
                        }
                    ),
                ));
            }
            if count > 1 {
                return Err(Error::invalid(format!(
                    "{find:?} is in the template of {} {count} times; include more around it so \
                     it occurs once",
                    old.name
                )));
            }
            template = template.replacen(find.as_str(), replace, 1);
        }
        let declared = props.clone().unwrap_or_else(|| old.props.clone());
        let mut revise = Revise {
            raw_css: css.clone(),
            head: head.clone(),
            ..Revise::default()
        };
        let mut next_part = old.next_part;
        let mut issues = Vec::new();
        if template != old.template || props.is_some() {
            let mut renderer = components::Renderer::new(&self.s.components, &html::HtmlParser);
            let parsed = renderer.template(&template);
            let (mut fragment, root) = one_root(&parsed);
            if html.is_some() {
                let before = renderer.template(&old.template);
                issues.extend(components::align_rewrite(
                    &before,
                    &mut fragment,
                    root,
                    &declared,
                ));
            }
            // Keys the old template used are never handed out again.
            let def = components::ComponentDef {
                props: declared,
                next_part: old
                    .next_part
                    .max(components::max_part_key(&old.template).saturating_add(1)),
                ..old.clone()
            };
            let folded = components::fold_main(&mut renderer, &fragment, root, &def);
            issues.extend(folded.issues);
            revise.template = folded.revise.template;
            revise.props = folded.revise.props;
            revise.slots = folded.revise.slots;
            next_part = folded.next_part;
            if let Some(template) = &revise.template {
                self.s
                    .components
                    .check_nesting(&id, template)
                    .map_err(|e| component_error(&e))?;
            }
        }
        for i in &issues {
            self.issue(component_issue(i, None));
        }
        let stamp = self.stamp();
        let before = Arc::clone(&self.s.components);
        let def = &mut Arc::make_mut(&mut self.s.components).components[index];
        let render_rev = def.render_rev;
        let changed = def.revise(revise, &stamp);
        def.next_part = def.next_part.max(next_part);
        let renders = def.render_rev != render_rev;
        let has_main = def.main.is_some();
        if changed {
            self.record(self.change(ChangeKind::ComponentChanged).id(&id));
            self.undo(Op::Components(ComponentOp::PutComponent {
                component: id.clone(),
                value: Some(Box::new(old)),
                index: u32::try_from(index).ok(),
            }));
            self.rescope(&before);
        }
        if let Some(place) = main
            && !has_main
        {
            self.write_main(&WriteMain {
                component: id.clone(),
                place: place.clone(),
            })?;
        }
        if !changed {
            return Ok(());
        }
        let ids = vec![id];
        if renders {
            self.follow_components(&ids, &[], Cause::Component)
        } else {
            self.follow_components(&[], &ids, Cause::Component)
        }
    }
}

/// A template's one root element: itself, or (several, or text beside it) all of them wrapped in
/// a `<div>`, as CANVAS-COMP-017 places HTML.
pub(crate) fn one_root(parsed: &Fragment) -> (Fragment, usize) {
    let mut elements = Vec::new();
    let mut other = false;
    for &r in &parsed.roots {
        match &parsed.nodes[r].data {
            NodeData::Element { .. } => elements.push(r),
            NodeData::Text(t) if t.trim().is_empty() => {}
            _ => other = true,
        }
    }
    if let [root] = elements[..]
        && !other
    {
        return (parsed.clone(), root);
    }
    let mut wrapped = Fragment::default();
    let div = wrapped.element(None, "div", Vec::new());
    for &r in &parsed.roots {
        wrapped.copy_from(parsed, r, Some(div));
    }
    (wrapped, div)
}
