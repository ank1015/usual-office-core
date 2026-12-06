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
            if let Some(d) = self.s.components.components.iter_mut().find(|d| d.id == id) {
                d.css = scoped.css;
            }
        }
    }

    /// The short forms a write left expanded into instances, keeping the ids of instances the
    /// write wrote back (CANVAS-COMP-027).
    pub(crate) fn expand_written(&mut self, frame: &str) -> Result<()> {
        let Some(f) = self.s.frame(frame) else {
            return Ok(());
        };
        if !has_uses(f.doc.source()) {
            return Ok(());
        }
        let components = self.s.components.clone();
        let cause = self.s.streams.get(frame).map(|_| Cause::Stream);
        self.tree_pass(frame, cause, true, &components, |tree, r, memory| {
            components::expand_uses_remembering(tree, r, memory);
            components::prune_memory(&*tree, memory);
        })?;
        Ok(())
    }

    /// An element operation with the component work of a write around it: the instances it
    /// may write back remembered first, its short forms expanded after (CANVAS-COMP-027).
    pub(crate) fn element_write(
        &mut self,
        frame: &str,
        forms: Option<&html::FormContext>,
        op: &html::ElementOp,
    ) -> Result<Option<crate::apply::Edited>> {
        let instances = self
            .s
            .frame(frame)
            .is_some_and(|f| has_instances(f.doc.source()));
        let components = self.s.components.clone();
        let mut memory: FrameMemory = self
            .s
            .memory
            .get(frame)
            .map(|m| (**m).clone())
            .unwrap_or_default();
        let mut issues = Vec::new();
        let edited = self.try_edit(frame, None, forms, |doc, env| {
            if instances {
                components::remember_instances(&ReadTree(doc), &mut memory);
            }
            let a = doc.apply(op, env)?;
            if !a.changed || !(has_uses(doc.source()) || instances) {
                return Ok(a);
            }
            let inner = html::Env {
                budget: &mut *env.budget,
                created: env.created,
                frame_locked: env.frame_locked,
                consequential: env.consequential,
                held: env.held,
                forms: env.forms,
            };
            let mut tree = html::ComponentTree::new(doc, frame, inner);
            let mut r = components::Renderer::new(&components, &html::HtmlParser);
            components::expand_uses_remembering(&mut tree, &mut r, &mut memory);
            components::prune_memory(&tree, &mut memory);
            issues = std::mem::take(&mut r.issues);
            Ok(chain(a, tree.finish()?))
        })?;
        for i in &issues {
            self.issue(component_issue(i, Some(frame)));
        }
        if edited.is_some() {
            if memory.is_empty() {
                self.s.memory.remove(frame);
            } else {
                self.s.memory.insert(frame.to_owned(), Arc::new(memory));
            }
        }
        Ok(edited)
    }

    fn writable(&mut self, frame: &str) -> Result<()> {
        let f = self
            .s
            .frame(frame)
            .ok_or_else(|| Error::not_found("frame", frame))?;
        if f.locked {
            return Err(Error::locked(frame));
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
                    let r: ElementRef = serde_json::from_value(element.clone())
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

    /// The interaction operations (CANVAS-PROTO-008): attributes on their element.
    pub fn interaction_op(&mut self, op: &ProtoOp) -> Result<()> {
        let frame = match op {
            ProtoOp::SetInteractions { frame, .. }
            | ProtoOp::AddInteraction { frame, .. }
            | ProtoOp::ChangeInteraction { frame, .. }
            | ProtoOp::RemoveInteraction { frame, .. }
            | ProtoOp::Connect { frame, .. }
            | ProtoOp::RestoreInteractionAttributes { frame, .. } => frame.clone(),
            ProtoOp::SetFlowStart { .. } => {
                return Err(Error::invalid("setFlowStart is a page operation"));
            }
        };
        let f = self
            .s
            .frame(&frame)
            .ok_or_else(|| Error::not_found("frame", &frame))?;
        let locked = f.locked;
        self.claim_source(&frame, false)?;
        let components = self.s.components.clone();
        let write = self
            .tree_pass(&frame, None, true, &components, |tree, _, _| {
                prototypes::apply_interaction_op(tree, op, locked)
            })?
            .map_err(|e| proto_error(&e))?;
        let page = self.s.frame(&frame).map(|f| f.page.clone());
        for c in &write.changes {
            let kind: ChangeKind = serde_json::from_value(serde_json::Value::from(c.kind))
                .map_err(|_| Error::invalid(format!("{} is not a change kind", c.kind)))?;
            let mut change = self.change(kind).frame(&frame).id(&c.id);
            change.page.clone_from(&page);
            self.record(change);
        }
        Ok(())
    }

    /// Points copied frames' interactions at the copies (CANVAS-PROTO-010). `map` gives each
    /// copied frame's copy.
    pub(crate) fn remap_targets(&mut self, map: &BTreeMap<String, String>) -> Result<()> {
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
        self.components_op(&ComponentOp::UpdateComponent {
            component: component.clone(),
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
            .position(|d| d.id == *component || d.name == *component)
            .ok_or_else(|| Error::not_found("component", component))?;
        let old = self.s.components.components[index].clone();
        if find.is_some() != replace.is_some() {
            return Err(Error::invalid("find and replace are given together"));
        }
        if let Some(head) = head
            && head.len() > components::MAX_HEAD
        {
            return Err(Error::invalid(format!(
                "a component has at most {} head tags",
                components::MAX_HEAD
            )));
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
        }
        for i in &issues {
            self.issue(component_issue(i, None));
        }
        let stamp = self.stamp();
        let before = self.s.components.clone();
        let def = &mut self.s.components.components[index];
        let render_rev = def.render_rev;
        let changed = def.revise(revise, &stamp);
        def.next_part = def.next_part.max(next_part);
        let id = def.id.clone();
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
