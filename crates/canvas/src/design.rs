//! The design-system modules wired into the canvas: token and theme operations
//! (CANVAS-TOKEN), the component operations that change only definitions and the publication
//! (CANVAS-COMP), and the reads of both, and of prototype flows, that need no element tree.
//!
//! The modules decide; this file gives them the canvas's state, turns what they return into
//! change records, reverses and issues, and carries renames through frame sources.
//! SEAM (phase 2b, with the element tree): `setTheme`, instances (insert, change, detach,
//! propagation, `restyle`), mains folded from frames, interaction attributes, `createComponent`
//! and `updateComponent` with markup.

use std::sync::Arc;

use serde::{Deserialize, Serialize};

use crate::apply::Tx;
use crate::change::{Cause, ChangeKind, Issue};
use crate::components::{
    self, ComponentDef, ComponentOp, LibraryUpdate, MainPlace, MainRef, PublishEntry, Revise,
    Revision, Status, WriteMain,
};
use crate::error::{Error, Result};
use crate::html;
use crate::model::{Rewrite, State};
use crate::op::{CanvasOp, Op};
use crate::prototypes::{self, FlowFrame, FlowPage, FlowStart, Interaction, ProtoOp, Prototype};
use crate::tokens::{self, Stamp, Theme, Token, TokenKind, TokenOp};
use crate::trees::ReadTree;
use crate::util::check_id;

fn token_error(e: &tokens::Error) -> Error {
    Error::new(e.code(), e.message())
}

fn component_error(e: &components::Error) -> Error {
    Error::new(e.code(), e.message())
}

/// Where a written main's frame goes, and its size.
#[derive(Debug, Clone, Copy, Default)]
pub(crate) struct MainFrame {
    pub x: Option<f64>,
    pub y: Option<f64>,
    pub width: Option<f64>,
    pub height: Option<f64>,
}

fn kind(name: &str) -> Result<ChangeKind> {
    ChangeKind::parse(name).ok_or_else(|| Error::invalid(format!("{name} is not a change kind")))
}

/// All component instance counts across all frames in one pass: `component_id -> (instances, frames)`.
fn all_instance_markers(state: &State) -> std::collections::HashMap<String, (usize, usize)> {
    let mut totals: std::collections::HashMap<String, (usize, usize)> =
        std::collections::HashMap::new();
    let mut per_frame: std::collections::HashMap<String, usize> = std::collections::HashMap::new();
    for frame in state.frames_in_order() {
        let src = frame.doc.source();
        if !crate::trees::has_instances(src) {
            continue;
        }
        per_frame.clear();
        for tag in frame.doc.tags() {
            if let Some(comp) = tag.attr(components::attr::INSTANCE) {
                *per_frame.entry(comp.to_owned()).or_insert(0) += 1;
            }
        }
        for (comp, count) in per_frame.drain() {
            let entry = totals.entry(comp).or_insert((0, 0));
            entry.0 += count;
            entry.1 += 1;
        }
    }
    totals
}

impl Tx<'_> {
    pub(crate) fn stamp(&self) -> Stamp {
        #[allow(clippy::cast_precision_loss)]
        Stamp {
            by: self.cx.author.name.clone(),
            at: self.cx.at as f64,
        }
    }

    // CANVAS-TOKEN-006, -007, -009, -010, -015.
    pub fn tokens_op(&mut self, op: &TokenOp) -> Result<()> {
        match op {
            TokenOp::SetTheme { frame, .. } => {
                let f = self
                    .s
                    .frame(frame)
                    .ok_or_else(|| Error::not_found("frame", frame))?;
                if f.locked {
                    return Err(Error::locked(frame));
                }
            }
            TokenOp::CreateToken { id, .. } | TokenOp::CreateTheme { id, .. } => {
                check_id(id)?;
                if self.s.id_in_use(id) {
                    return Err(Error::duplicate_id(id));
                }
            }
            _ => {}
        }
        let stamp = self.stamp();
        let applied = tokens::apply(Arc::make_mut(&mut self.s.tokens), op, &stamp)
            .map_err(|e| token_error(&e))?;
        for c in &applied.changes {
            let mut change = self.change(kind(c.kind)?).id(&c.id);
            if !c.fields.is_empty() {
                change = change.fields(c.fields.iter().map(|f| (*f).to_owned()).collect());
            }
            self.record(change);
        }
        self.undo_all(applied.reverse.into_iter().map(Op::Tokens).collect());
        if let Some(rewrite) = applied.rewrite {
            self.carry_rename(&rewrite)?;
        }
        if let Some(write) = applied.set_theme {
            self.claim_source(&write.frame, false)?;
            let components = self.s.components.clone();
            self.tree_pass(&write.frame, None, true, &components, |tree, _, _| {
                tokens::set_theme(tree, &write)
            })?
            .map_err(|e| token_error(&e))?;
        }
        Ok(())
    }

    /// A token or theme rename, through every frame's source and every own active component's
    /// template and CSS, in this batch (CANVAS-TOKEN-007, -009). It reaches locked frames.
    fn carry_rename(&mut self, rename: &tokens::Rewrite) -> Result<()> {
        let cause = match rename {
            tokens::Rewrite::Token { .. } => Cause::Token,
            tokens::Rewrite::Theme { .. } => Cause::Theme,
        };
        let frames: Vec<String> = self.s.frames_in_order().map(|f| f.id.clone()).collect();
        for frame in frames {
            // A rename that makes a frame too large, or past the batch's parse budget, refuses
            // the batch.
            self.rename_in_frame(&frame, rename).map_err(|e| {
                if e.code() == "too_large" {
                    e
                } else {
                    Error::too_large(format!(
                        "the rename cannot be carried through frame {frame}: {}",
                        e.message()
                    ))
                }
            })?;
        }
        let stamp = self.stamp();
        let ids: Vec<String> = self
            .s
            .components
            .active()
            .filter(|d| !d.is_library())
            .map(|d| d.id.clone())
            .collect();
        for id in ids {
            let def = Arc::make_mut(&mut self.s.components)
                .components
                .iter_mut()
                .find(|d| d.id == id)
                .expect("listed above");
            let template = rename.apply(&def.template);
            let css = rename.apply(&def.css);
            let raw_css = rename.apply(&def.raw_css);
            if template.is_none() && css.is_none() && raw_css.is_none() {
                continue;
            }
            let old = def.clone();
            def.revise(
                Revise {
                    template,
                    css,
                    raw_css,
                    ..Revise::default()
                },
                &stamp,
            );
            let (from, to) = (old.render_rev, def.render_rev);
            // The component's instances' marks move with the new revision, so that they do not
            // take the rename as overrides (CANVAS-TOKEN-009).
            self.move_marks(&id, from, to, cause)?;
            let change = self.change(ChangeKind::ComponentChanged).id(&id);
            self.record(change);
            self.undo(Op::Components(ComponentOp::PutComponent {
                component: id,
                value: Some(Box::new(old)),
                index: None,
            }));
        }
        Ok(())
    }

    /// `restoreSource`: a consequential rewrite's source put back by the html module's guarded
    /// restore (`conflict` when the region changed since), with the rewrite's cause, and only
    /// what the inline-data rule lets in (CANVAS-AGENT-021).
    pub fn restore_source(
        &mut self,
        frame: &str,
        restore: html::ElementOp,
        cause: Cause,
    ) -> Result<()> {
        self.s
            .frame(frame)
            .ok_or_else(|| Error::not_found("frame", frame))?;
        if !matches!(
            cause,
            Cause::Token | Cause::Theme | Cause::Component | Cause::Library | Cause::Link
        ) {
            return Err(Error::invalid(
                "restoreSource puts back a token, theme, component, library or link rewrite",
            ));
        }
        let Some(added) = crate::apply::restored_texts(&restore).map(|t| t.concat()) else {
            return Err(Error::invalid(
                "restoreSource carries a restoreRegion or restoreAttributes",
            ));
        };
        if restore.frame() != frame {
            return Err(Error::invalid("restoreSource restores its own frame"));
        }
        self.rewrite(
            frame,
            Rewrite {
                cause,
                rename: None,
                redo: None,
                run: Arc::new(move |doc, env| {
                    let extra = env.held_extra.map(|f| f());
                    let mut held: Vec<&str> = vec![doc.source()];
                    held.extend_from_slice(env.held);
                    if let Some(extra) = extra.as_ref() {
                        held.extend(extra.iter().map(String::as_str));
                    }
                    held.extend_from_slice(env.retired);
                    html::check_inline_data(&added, held.as_slice())?;
                    doc.apply(&restore, env)
                }),
            },
        )
    }

    /// `renameInFrame`, the reverse of a rename that waited for a stream. While the stream is
    /// open, the rename it undoes must be the last one waiting there (`conflict` otherwise), and
    /// is taken off. Once the stream has ended the names are renamed back in the source.
    // spec: after the stream, the names follow the token back wherever the frame uses them (the
    // same batch renames the token back), as a consequential rewrite; its own reverse is guarded
    // `restoreSource`.
    pub fn rename_back_in_frame(&mut self, frame: &str, rename: &tokens::Rewrite) -> Result<()> {
        self.s
            .frame(frame)
            .ok_or_else(|| Error::not_found("frame", frame))?;
        if let Some(stream) = self.s.streams.get(frame) {
            let forward = opposite(rename);
            if stream
                .pending
                .last()
                .is_none_or(|p| p.rename.as_ref() != Some(&forward))
            {
                return Err(Error::conflict(
                    "the rename this undoes is not the last one waiting for the frame's stream",
                ));
            }
        }
        self.rename_in_frame(frame, rename)
    }

    /// A token or theme rename in one frame's source (CANVAS-TOKEN-007, -009): made now, or,
    /// while the frame streams, recorded on the stream (CANVAS-AGENT-020). Its reverse is the
    /// opposite rename, so undoing it works whether or not the stream has ended by then; a
    /// rename recorded on a stream and undone before the stream ends leaves nothing recorded.
    pub fn rename_in_frame(&mut self, frame: &str, rename: &tokens::Rewrite) -> Result<()> {
        let unchanged = rename
            .apply(
                self.s
                    .frame(frame)
                    .ok_or_else(|| Error::not_found("frame", frame))?
                    .doc
                    .source(),
            )
            .is_none();
        let cause = match rename {
            tokens::Rewrite::Token { .. } => Cause::Token,
            tokens::Rewrite::Theme { .. } => Cause::Theme,
        };
        let opposite = opposite(rename);
        if let Some(stream) = self.s.streams.get_mut(frame) {
            if stream
                .pending
                .last()
                .is_some_and(|p| p.rename.as_ref() == Some(&opposite))
            {
                stream.pending.pop();
            } else {
                stream.pending.push(text_rename(rename.clone(), cause));
            }
            self.undo(CanvasOp::RenameInFrame {
                frame: frame.to_owned(),
                rename: opposite,
            });
            return Ok(());
        }
        if unchanged {
            return Ok(());
        }
        let rewrite = text_rename(rename.clone(), cause);
        self.edit_doc(frame, Some(cause), false, None, |doc, env| {
            (rewrite.run)(doc, env)
        })?;
        Ok(())
    }

    // CANVAS-COMP-019, -023, -024, -012, -028 to -032.
    pub fn components_op(&mut self, op: &ComponentOp) -> Result<()> {
        match op {
            ComponentOp::InsertInstance {
                frame,
                component,
                props,
                to,
            } => return self.insert_instance(frame, component, props.as_ref(), to.as_ref()),
            ComponentOp::ChangeInstances { frame, changes } => {
                return self.change_instances(frame, changes);
            }
            ComponentOp::DetachAllInstances { component } => {
                return self.detach_all_instances(component);
            }
            ComponentOp::CreateComponent { .. } => return self.create_component(op),
            ComponentOp::UpdateComponent {
                props,
                html,
                find,
                replace,
                css,
                head,
                main,
                ..
            } if props.is_some()
                || html.is_some()
                || find.is_some()
                || replace.is_some()
                || css.is_some()
                || head.is_some()
                || main.is_some() =>
            {
                return self.update_component(op);
            }
            _ => {}
        }
        if let ComponentOp::PutComponent {
            component,
            value: Some(value),
            ..
        } = op
        {
            // The inline-data rule (CANVAS-AGENT-021) holds for a definition put back too.
            let mut held: Vec<&str> = self
                .s
                .components
                .get(component)
                .map(|d| vec![d.template.as_str(), d.css.as_str(), d.raw_css.as_str()])
                .unwrap_or_default();
            // And what the definition held earlier this session.
            held.extend(self.s.retired.component(component));
            let mut text = format!("{}{}{}", value.template, value.css, value.raw_css);
            for tag in &value.head {
                text.push_str(tag);
            }
            html::check_inline_data(&text, held.as_slice())?;
        }
        let cause = match op {
            ComponentOp::UseLibraryComponent { .. } | ComponentOp::PullLibrary { .. } => {
                Cause::Library
            }
            _ => Cause::Component,
        };
        let stamp = self.stamp();
        let mut next = (*self.s.components).clone();
        let libraries = Arc::clone(&self.s.libraries);
        let ctx = components::Context {
            stamp: &stamp,
            tokens: &self.s.tokens,
            libraries: &libraries,
        };
        let applied = components::apply(&mut next, op, &ctx).map_err(|e| component_error(&e))?;
        // Ids the operation adds are unique in the whole canvas (README).
        for def in &next.components {
            if self.s.components.get(&def.id).is_none() && self.s.id_in_use(&def.id) {
                return Err(Error::duplicate_id(&def.id));
            }
        }
        let before = std::mem::replace(&mut self.s.components, Arc::new(next));
        // A reverse batch carries the frames' own reverses: putting a definition back follows
        // nothing (spec: the follow-ups of CANVAS-COMP-015 are the forward operation's).
        let reverse = matches!(
            op,
            ComponentOp::PutComponent { .. } | ComponentOp::PutPublication { .. }
        );
        if !reverse {
            self.rescope(&before);
        }
        for c in &applied.changes {
            let mut change = self.change(kind(c.kind)?);
            if !c.id.is_empty() {
                change = change.id(&c.id);
            }
            self.record(change);
        }
        for i in &applied.issues {
            self.issue(Issue {
                frame: i.frame.clone(),
                element: i.element.clone(),
                id: i.id.clone(),
                ..Issue::new(i.code, i.message.clone())
            });
        }
        self.undo_all(applied.reverse.into_iter().map(Op::Components).collect());
        for token_op in &applied.token_ops {
            self.tokens_op(token_op)?;
        }
        for (tab, asset) in &applied.assets {
            if self.s.asset(asset).is_some() {
                continue;
            }
            let supplied = self
                .s
                .library_assets
                .iter()
                .find(|a| a.tab == *tab && a.id == *asset)
                .cloned();
            if let Some(a) = supplied {
                self.add_asset(
                    &a.id,
                    &a.name,
                    &a.mime,
                    &crate::op::Bytes::Data(a.bytes),
                    a.font.map(Into::into),
                    None,
                )?;
            } else {
                // spec: a library asset `setLibraries` did not supply, and an asset an import
                // names that the batch did not add with `addAsset` before it, is reported, not
                // copied.
                self.issue(Issue {
                    id: Some(asset.clone()),
                    ..Issue::new(
                        "asset_not_copied",
                        format!(
                            "asset {asset} is named by the component but this canvas does not \
                             have it; add it with addAsset"
                        ),
                    )
                });
            }
        }
        for main in &applied.write_mains {
            self.write_main(main)?;
        }
        if reverse {
            return Ok(());
        }
        self.follow_components(&applied.propagate, &applied.restyle, cause)
    }

    /// A main written from a definition, in a new frame (CANVAS-COMP-024, -031, -032).
    pub(crate) fn write_main(&mut self, main: &WriteMain) -> Result<()> {
        self.write_main_at(main, &MainFrame::default())
    }

    /// [`write_main`](Self::write_main) with the new frame's place and size: `width` × `height`
    /// (480 × 240 by default, CANVAS-COMP-017) at `x`, `y`.
    pub(crate) fn write_main_at(&mut self, main: &WriteMain, at: &MainFrame) -> Result<()> {
        let def = self
            .s
            .components
            .get(&main.component)
            .expect("the module names its own components")
            .clone();
        let page = self.main_page(&main.place)?;
        let id = &def.id;
        let (html, issues) = {
            let mut renderer = components::Renderer::new(&self.s.components, &html::HtmlParser);
            components::main_document(&mut renderer, &def).map_err(|e| component_error(&e))?
        };
        for i in &issues {
            self.issue(crate::trees::component_issue(i, Some(&main.place.frame)));
        }
        self.writing_main = true;
        let added = self.add_frame(CanvasOp::AddFrame {
            id: main.place.frame.clone(),
            page,
            name: Some(def.name.clone()),
            x: at.x,
            y: at.y,
            width: Some(at.width.unwrap_or(480.0)),
            height: Some(at.height.unwrap_or(240.0)),
            rotation: None,
            hidden: None,
            locked: None,
            standalone: None,
            html: Some(html),
            index: None,
        });
        self.writing_main = false;
        added?;
        let doc = self
            .s
            .frame(&main.place.frame)
            .expect("just added")
            .doc
            .get(&mut self.meter.budget)?;
        let element = components::find_main(&ReadTree(doc), id);
        let def = Arc::make_mut(&mut self.s.components)
            .components
            .iter_mut()
            .find(|d| d.id == *id)
            .expect("found above");
        def.main = element.map(|element| MainRef {
            frame: main.place.frame.clone(),
            element,
        });
        Ok(())
    }

    /// The page a written main goes on: the one named when it exists; else the page named
    /// "Components"; else the named page, made as "Components".
    // spec: with no `page`, the page named "Components" (ignoring case); with none, the
    // operation is refused with invalid_value. A `page` naming a new page while a Components
    // page exists goes on that page, so that a tab keeps one Components page.
    fn main_page(&mut self, place: &MainPlace) -> Result<String> {
        let components_page = self
            .s
            .pages
            .iter()
            .find(|p| p.page.name.eq_ignore_ascii_case("Components"))
            .map(|p| p.page.id.clone());
        if let Some(page) = &place.page {
            if self.s.page(page).is_some() {
                return Ok(page.clone());
            }
            if let Some(existing) = components_page {
                return Ok(existing);
            }
            self.add_page(page, Some("Components".to_owned()), None)?;
            return Ok(page.clone());
        }
        components_page.ok_or_else(|| {
            Error::invalid("there is no Components page: give main.page, the id of a page to make")
        })
    }

    /// `setFlowStart` (CANVAS-PROTO-009, CANVAS-MODEL-006), as the prototypes module decides it.
    pub fn flow_start_op(&mut self, page: &str, frame: Option<String>) -> Result<()> {
        let slot = self
            .s
            .page(page)
            .ok_or_else(|| Error::not_found("page", page))?;
        if let Some(frame) = &frame
            && self.s.frame(frame).is_none()
        {
            return Err(Error::not_found("frame", frame));
        }
        let current = slot.page.flow_start.clone();
        let on_page: Vec<&str> = slot.stack.iter().map(String::as_str).collect();
        let op = ProtoOp::SetFlowStart {
            page: page.into(),
            frame,
        };
        let write = prototypes::set_flow_start(&op, current.as_deref(), &on_page)
            .map_err(|e| Error::new(e.code(), e.message()))?;
        if write.changes.is_empty() {
            return Ok(());
        }
        self.s.page_mut(page).expect("found").page.flow_start = write.flow_start;
        let change = self.change(ChangeKind::FlowChanged).page(page);
        self.record(change);
        self.undo(CanvasOp::SetFlowStart {
            page: page.into(),
            frame: current,
        });
        Ok(())
    }

    /// `unknown_token` for each `var(--x)` a written source names that is no token, at most 10
    /// per batch (CANVAS-TOKEN-015).
    pub fn unknown_token_issues(&mut self, frames: &[String]) {
        let mut found: Vec<(String, String)> = Vec::new();
        for frame in frames {
            let Some(f) = self.s.frame(frame) else {
                continue;
            };
            for name in self.s.tokens.unknown_tokens(f.doc.source()) {
                if found.len() < tokens::MAX_ISSUES && !found.iter().any(|(_, n)| *n == name) {
                    found.push((frame.clone(), name));
                }
            }
        }
        for (frame, name) in found {
            self.issue(Issue {
                frame: Some(frame),
                ..Issue::new(
                    "unknown_token",
                    format!("var({name}) names no token of this canvas"),
                )
            });
        }
    }
}

/// The opposite of a rename.
fn opposite(rename: &tokens::Rewrite) -> tokens::Rewrite {
    match rename {
        tokens::Rewrite::Token { from, to } => tokens::Rewrite::Token {
            from: to.clone(),
            to: from.clone(),
        },
        tokens::Rewrite::Theme { from, to } => tokens::Rewrite::Theme {
            from: to.clone(),
            to: from.clone(),
        },
    }
}

/// A rename as a rewrite of a frame's source text, keeping every element's id.
fn text_rename(rename: tokens::Rewrite, cause: Cause) -> Rewrite {
    Rewrite {
        cause,
        rename: Some(rename.clone()),
        redo: None,
        run: Arc::new(move |doc, env| {
            let Some(new) = rename.apply(doc.source()) else {
                return Ok(html::Applied::default());
            };
            replace_source(doc, &new, env)
        }),
    }
}

/// Rewrites a document's whole source as a consequential change: the ids stay where the tree
/// keeps its shape (`restoreHtml`), else identity follows CANVAS-EL-007.
pub(crate) fn replace_source(
    doc: &mut html::FrameDoc,
    new: &str,
    env: &mut html::Env,
) -> Result<html::Applied, html::HtmlError> {
    let edit = crate::apply::source_edit(doc.source(), new);
    let restore = html::ElementOp::RestoreHtml {
        frame: String::new(),
        edits: vec![edit],
        ids: doc.element_id_runs(),
    };
    let mut trial = doc.clone();
    match trial.apply(&restore, env) {
        Ok(applied) => {
            *doc = trial;
            Ok(applied)
        }
        Err(_) => doc.write_document(
            "",
            new,
            None,
            env,
            &html::WriteOptions {
                repair_escaped: false,
                check_locks: false,
                inline: html::InlineCheck::Skip,
                report_fresh: false,
            },
        ),
    }
}

// Reads.

/// `tokenUsage(name)`: the frames and components that name a token (CANVAS-TOKEN-011).
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Canvas"))]
pub struct TokenUsage {
    pub frames: Vec<TokenFrameUse>,
    pub components: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Canvas"))]
pub struct TokenFrameUse {
    pub frame: String,
    pub page: String,
}

/// `tokens({ kinds?, namePattern? })`.
#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Canvas"))]
#[serde(rename_all = "camelCase")]
pub struct TokensQuery {
    #[serde(default)]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub kinds: Option<Vec<TokenKind>>,
    #[serde(default)]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub name_pattern: Option<String>,
}

/// `components({ query?, status? })`.
#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Canvas"))]
pub struct ComponentsQuery {
    #[serde(default)]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub query: Option<String>,
    #[serde(default)]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub status: Option<Status>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Canvas"))]
pub struct Usage {
    pub instances: usize,
    pub frames: usize,
}

/// One entry of `components()` (CANVAS-COMP-027).
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Canvas"))]
pub struct CatalogEntry {
    pub id: String,
    pub name: String,
    pub description: String,
    pub signature: String,
    #[serde(rename = "use")]
    pub use_tag: String,
    pub rev: u32,
    pub main: Option<MainRef>,
    pub source: Option<components::Source>,
    pub status: Status,
    pub usage: Usage,
}

/// `component(id)`: the definition with its parts.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Canvas"))]
pub struct ComponentView {
    #[serde(flatten)]
    pub def: ComponentDef,
    pub parts: Vec<components::PartRead>,
}

/// One entry of `componentRevisions(id, { full? })`, newest first; `template` and `rawCss`
/// only with `full`.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Canvas"))]
#[serde(rename_all = "camelCase")]
pub struct RevisionEntry {
    pub rev: u32,
    pub render_rev: u32,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub template: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub raw_css: Option<String>,
    pub head: Vec<String>,
    pub props: Vec<components::Prop>,
    pub slots: Vec<components::Slot>,
    pub saved: Stamp,
}

/// One interaction of `interactions(frame, element)`.
pub type InteractionList = Vec<Interaction>;

fn use_tag(def: &ComponentDef) -> String {
    let mut out = format!(
        "<uo-use component=\"{}\"",
        components::escape_attribute(&def.name)
    );
    for prop in &def.props {
        out.push(' ');
        out.push_str(&prop.name);
        out.push_str("=\"");
        out.push_str(&components::escape_attribute(
            prop.default.as_deref().unwrap_or(""),
        ));
        out.push('"');
    }
    out.push_str("></uo-use>");
    out
}

fn contains_ci(text: &str, query: &str) -> bool {
    text.to_ascii_lowercase()
        .contains(&query.to_ascii_lowercase())
}

impl State {
    pub fn tokens_read(&self, query: &TokensQuery) -> Vec<Token> {
        self.tokens
            .list(query.kinds.as_deref(), query.name_pattern.as_deref())
            .into_iter()
            .cloned()
            .collect()
    }

    pub fn token_themes(&self) -> Vec<Theme> {
        self.tokens.themes.clone()
    }

    pub fn token_usage(&self, name: &str) -> TokenUsage {
        let name = tokens::normalize_name(name);
        let frames = self
            .frames_in_order()
            .filter(|f| tokens::text_uses(f.doc.source(), &name))
            .map(|f| TokenFrameUse {
                frame: f.id.clone(),
                page: f.page.clone(),
            })
            .collect();
        let components = self
            .components
            .components
            .iter()
            .filter(|d| tokens::text_uses(&d.template, &name) || tokens::text_uses(&d.css, &name))
            .map(|d| d.id.clone())
            .collect();
        TokenUsage { frames, components }
    }

    /// `frameTheme(frame)`: the theme id the frame's `<html>` (else `<body>`) names.
    pub fn frame_theme(&self, frame: &str) -> Result<Option<String>> {
        let mut meter = self.meter();
        let (_, d) = self.read_doc(frame, &mut meter)?;
        Ok(tokens::frame_theme(&ReadTree(d), &self.tokens))
    }

    /// The `<style data-uo-tokens>` block of a frame's render form (CANVAS-TOKEN-008), from its
    /// source and the stylesheets of the components its instances name, or `None`.
    pub fn token_block(&self, frame: &str) -> Result<Option<String>> {
        let f = self
            .frame(frame)
            .ok_or_else(|| Error::not_found("frame", frame))?;
        let mut used: Vec<&str> = Vec::new();
        for tag in f.doc.tags() {
            if let Some(component) = tag.attr(components::attr::INSTANCE)
                && let Some(def) = self.components.get(component)
                && !used.contains(&def.css.as_str())
            {
                used.push(&def.css);
            }
        }
        let mut texts = vec![f.doc.source()];
        texts.extend(used);
        Ok(self.tokens.token_block(&texts))
    }

    pub fn components_read(&self, query: &ComponentsQuery) -> Vec<CatalogEntry> {
        let matching: Vec<&ComponentDef> = self
            .components
            .components
            .iter()
            .filter(|d| query.status.unwrap_or(Status::Active) == d.status)
            .filter(|d| {
                query
                    .query
                    .as_deref()
                    .is_none_or(|q| contains_ci(&d.name, q) || contains_ci(&d.description, q))
            })
            .collect();
        if matching.is_empty() {
            return Vec::new();
        }
        let counts = all_instance_markers(self);
        matching
            .into_iter()
            .map(|d| {
                let (instances, frames) = counts.get(&d.id).copied().unwrap_or((0, 0));
                CatalogEntry {
                    id: d.id.clone(),
                    name: d.name.clone(),
                    description: d.description.clone(),
                    signature: d.signature(),
                    use_tag: use_tag(d),
                    rev: d.rev,
                    main: d.main.clone(),
                    source: d.source.clone(),
                    status: d.status,
                    usage: Usage { instances, frames },
                }
            })
            .collect()
    }

    fn component_def(&self, id: &str) -> Result<&ComponentDef> {
        self.components
            .find(id)
            .ok_or_else(|| Error::not_found("component", id))
    }

    pub fn component_read(&self, id: &str) -> Result<ComponentView> {
        let def = self.component_def(id)?;
        let mut renderer = components::Renderer::new(&self.components, &html::HtmlParser);
        Ok(ComponentView {
            def: def.clone(),
            parts: components::component_read(&mut renderer, def).parts,
        })
    }

    pub fn component_signature(&self, id: &str) -> Result<String> {
        Ok(self.component_def(id)?.signature())
    }

    pub fn component_revisions(&self, id: &str, full: bool) -> Result<Vec<RevisionEntry>> {
        Ok(self
            .component_def(id)?
            .revisions
            .iter()
            .rev()
            .map(|r: &Revision| RevisionEntry {
                rev: r.rev,
                render_rev: r.render_rev,
                template: full.then(|| r.template.clone()),
                raw_css: full.then(|| r.raw_css.clone()),
                head: r.head.clone(),
                props: r.props.clone(),
                slots: r.slots.clone(),
                saved: r.saved.clone(),
            })
            .collect())
    }

    /// `componentUsages(id)` (CANVAS-COMP-027): its instances in every frame, pages in order,
    /// parsing only the frames whose marker scan names it.
    pub fn component_usages(&self, id: &str) -> Result<Vec<components::UsageRead>> {
        let def = self.component_def(id)?;
        let mut out = Vec::new();
        let mut meter = self.meter();
        for f in self.frames_in_order() {
            let src = f.doc.source();
            if !crate::trees::has_instances(src) || !src.contains(def.id.as_str()) {
                continue;
            }
            if !f
                .doc
                .tags()
                .iter()
                .any(|t| t.attr(components::attr::INSTANCE) == Some(def.id.as_str()))
            {
                continue;
            }
            let (_, d) = self.read_doc(&f.id, &mut meter)?;
            out.extend(components::usages(
                &ReadTree(d),
                &self.components,
                &f.id,
                &f.page,
                Some(&def.id),
            ));
        }
        Ok(out)
    }

    /// `instances(frame)` (CANVAS-COMP-027): every instance of a frame, in document order.
    pub fn instances_read(&self, frame: &str) -> Result<Vec<components::UsageRead>> {
        let mut meter = self.meter();
        let (f, d) = self.read_doc(frame, &mut meter)?;
        Ok(components::usages(
            &ReadTree(d),
            &self.components,
            &f.id,
            &f.page,
            None,
        ))
    }

    /// `componentPreview(id, { props? })` (CANVAS-COMP-027): the preview sheet's render-form
    /// document, its head the token block and the component blocks its template needs.
    pub fn component_preview(
        &self,
        id: &str,
        props: &std::collections::BTreeMap<String, components::PreviewValue>,
    ) -> Result<String> {
        let def = self.component_def(id)?;
        let cells = components::preview_cells(def, props).map_err(|e| component_error(&e))?;
        let closure = self.components.closure(&def.id);
        // Its own template and css and every nested component's: a token only a nested
        // component's template names is in the block too.
        let mut texts: Vec<&str> = vec![def.template.as_str(), def.css.as_str()];
        for dep in &closure {
            if let Some(d) = self.components.get(dep) {
                texts.push(&d.template);
                texts.push(&d.css);
            }
        }
        let mut head = self.tokens.token_block(&texts).unwrap_or_default();
        head.push_str(&components::component_blocks(
            &self.components,
            std::slice::from_ref(&def.id),
        ));
        let mut renderer = components::Renderer::new(&self.components, &html::HtmlParser);
        Ok(components::preview_document(
            &mut renderer,
            def,
            &cells,
            &head,
        ))
    }

    /// `componentCandidates(options)` (CANVAS-COMP-027) over every frame's `<body>`.
    pub fn component_candidates(
        &self,
        options: components::CandidateOptions,
    ) -> Result<Vec<components::Candidate>> {
        use components::{ElementTree as _, TreeChild};
        let mut meter = self.meter();
        let mut fragments: Vec<(String, components::Fragment)> = Vec::new();
        for f in self.frames_in_order() {
            let (_, d) = self.read_doc(&f.id, &mut meter)?;
            let tree = ReadTree(d);
            let child = |parent: Option<&str>, tag: &str| {
                tree.children(parent).into_iter().find_map(|c| match c {
                    TreeChild::Element(id) if tree.tag(&id).as_deref() == Some(tag) => Some(id),
                    _ => None,
                })
            };
            let Some(body) = child(None, "html").and_then(|html| child(Some(&html), "body")) else {
                continue;
            };
            fragments.push((f.id.clone(), components::read_fragment(&tree, &body)));
        }
        let frames: Vec<(String, &components::Fragment)> =
            fragments.iter().map(|(id, f)| (id.clone(), f)).collect();
        Ok(components::candidates(&frames, options))
    }

    pub fn publish_preview(&self, components: Option<&[String]>) -> Vec<PublishEntry> {
        self.components.publish_plan(components).1
    }

    /// The tokens a `publishLibrary` would publish, when a token the published components name
    /// changed since the publication (CANVAS-COMP-028): shown beside `publishPreview`, it is
    /// why publishing makes a new version with no component changed. `None` otherwise.
    pub fn publish_tokens_preview(&self) -> Option<Vec<components::PublishedToken>> {
        self.components.token_republish(&self.tokens)
    }

    pub fn library_updates(&self) -> Vec<LibraryUpdate> {
        self.components.library_updates(&self.libraries)
    }

    fn flow_frames(&self, page: &str) -> Vec<FlowFrame<'_>> {
        self.page(page)
            .map(|slot| {
                slot.stack
                    .iter()
                    .filter_map(|id| self.frame(id))
                    .map(|f| FlowFrame {
                        id: &f.id,
                        name: &f.name,
                        x: f.x,
                        y: f.y,
                        hidden: f.hidden,
                    })
                    .collect()
            })
            .unwrap_or_default()
    }

    /// `flowStart(page)` (CANVAS-PROTO-009).
    pub fn flow_start_read(&self, page: &str) -> Result<Option<FlowStart>> {
        let slot = self
            .page(page)
            .ok_or_else(|| Error::not_found("page", page))?;
        Ok(prototypes::flow_start(
            &self.flow_frames(page),
            slot.page.flow_start.as_deref(),
        ))
    }

    /// `interactions(frame, element)`.
    pub fn interactions_read(&self, frame: &str, element: &str) -> Result<InteractionList> {
        let mut meter = self.meter();
        let (_, d) = self.read_doc(frame, &mut meter)?;
        prototypes::element_interactions(&ReadTree(d), element)
            .map_err(|e| Error::new(e.code(), e.message()))
    }

    /// The ids of a frame's elements that carry interactions, in document order.
    pub(crate) fn wired_elements(&self, frame: &str) -> Vec<String> {
        let Some(f) = self.frame(frame) else {
            return Vec::new();
        };
        if !crate::systems::has_interactions(f.doc.source()) {
            return Vec::new();
        }
        let mut meter = self.meter();
        let Ok(d) = f.doc.get(&mut meter.budget) else {
            return Vec::new();
        };
        prototypes::wired_elements(&ReadTree(d))
            .into_iter()
            .map(|w| w.element)
            .collect()
    }

    /// `prototype()` (CANVAS-PROTO-011).
    pub fn prototype_read(&self) -> Prototype {
        let pages: Vec<FlowPage<'_>> = self
            .pages
            .iter()
            .map(|slot| FlowPage {
                id: &slot.page.id,
                name: &slot.page.name,
                flow_start: slot.page.flow_start.as_deref(),
                frames: self.flow_frames(&slot.page.id),
            })
            .collect();
        let mut scanned: Vec<(String, String, String, Vec<Interaction>)> = Vec::new();
        let mut meter = self.meter();
        for slot in &self.pages {
            for frame in slot.stack.iter().filter_map(|id| self.frame(id)) {
                // Interactions are attributes, so a frame the marker scan finds none in is
                // not parsed.
                if !crate::systems::has_interactions(frame.doc.source())
                    || !frame
                        .doc
                        .tags()
                        .iter()
                        .any(|t| !prototypes::parse_attributes(&t.attrs).is_empty())
                {
                    continue;
                }
                // An unparsed frame is read from its source: its start tags are its elements, in
                // order, when there are as many as it has element ids (CANVAS-PROTO-011).
                if !frame.doc.is_parsed() && !frame.doc.is_streaming() {
                    let source = frame.doc.source();
                    let ids = crate::doc::from_runs(&frame.doc.runs());
                    if prototypes::source_elements(source) == Some(ids.len()) {
                        for wired in prototypes::wired_in_source(source) {
                            let Some(&id) = wired.place.and_then(|p| ids.get(p)) else {
                                continue;
                            };
                            scanned.push((
                                frame.id.clone(),
                                crate::doc::element_id(id),
                                wired.label,
                                wired.interactions,
                            ));
                        }
                        continue;
                    }
                }
                let Ok(d) = frame.doc.get(&mut meter.budget) else {
                    continue;
                };
                for wired in prototypes::wired_elements(&ReadTree(d)) {
                    scanned.push((
                        frame.id.clone(),
                        wired.element,
                        wired.label,
                        wired.interactions,
                    ));
                }
            }
        }
        let elements: Vec<prototypes::ScannedElement<'_>> = scanned
            .iter()
            .map(
                |(frame, element, label, interactions)| prototypes::ScannedElement {
                    frame,
                    element,
                    label: label.clone(),
                    interactions: interactions.clone(),
                },
            )
            .collect();
        prototypes::prototype(&pages, &elements)
    }
}
