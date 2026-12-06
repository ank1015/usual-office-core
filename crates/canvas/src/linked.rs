//! Data links in frames (CANVAS-LINK-001 to -003, -005, -009): what a link writes into the
//! elements that name it, the `linked` refusal, `linkElement`, `breakLink`, the writes a
//! `refreshLink` makes and a link's uses.

use std::collections::BTreeSet;
use std::sync::Arc;

use crate::apply::{Edited, Tx, source_edit};
use crate::change::{Cause, ChangeKind, Issue};
use crate::error::{Error, Result};
use crate::html::{self, ElementOp, ElementRef, HtmlError, NodeId};
use crate::links::{Link, LinkUse};
use crate::model::{Rewrite, State};
use crate::op::CanvasOp;
use crate::util::check_id;

/// The attribute naming the link an element shows.
pub const ATTR: &str = "data-uo-link";

/// The error a link records when an element naming it cannot show its value.
pub const WRONG_KIND: &str = "wrongKind";

/// The elements of a document that name a link, with the link, in source order.
pub fn linked(doc: &html::FrameDoc) -> Vec<(NodeId, String)> {
    let tree = doc.tree();
    tree.elements()
        .filter_map(|n| tree.el(n).attr(ATTR).map(|l| (n, l.to_owned())))
        .collect()
}

/// What a linked element shows now: an `img`'s `src` and `alt`, any other element's children
/// as written in the source.
#[derive(Debug, PartialEq, Eq)]
enum Shown<'a> {
    Children(&'a str),
    Picture(Option<&'a str>, Option<&'a str>),
}

fn shown(doc: &html::FrameDoc, node: NodeId) -> Shown<'_> {
    let tree = doc.tree();
    if tree.is_html(node, "img") {
        let e = tree.el(node);
        return Shown::Picture(e.attr("src"), e.attr("alt"));
    }
    let start = tree.content_start(node);
    let end = tree.content_end(node).max(start);
    Shown::Children(doc.source().get(start..end).unwrap_or(""))
}

/// What a link writes into one element (CANVAS-LINK-002).
#[derive(Debug, Clone, PartialEq, Eq)]
enum Write {
    Children(String),
    Picture {
        src: String,
        alt: String,
    },
    /// Nothing new: a link never resolved keeps an `img`'s `src` (and a table's or a void
    /// element's content, which no text can be).
    Keep,
    /// The value cannot be shown in this element: nothing new, and the link records
    /// `wrongKind`.
    Wrong,
}

const VOID: [&str; 14] = [
    "area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "param", "source",
    "track", "wbr",
];

const TABLE_HOLDERS: [&str; 14] = [
    "div",
    "section",
    "article",
    "aside",
    "main",
    "header",
    "footer",
    "figure",
    "li",
    "td",
    "th",
    "dd",
    "blockquote",
    "body",
];

fn escape(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    for c in text.chars() {
        match c {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '\u{a0}' => out.push_str("&nbsp;"),
            c => out.push(c),
        }
    }
    out
}

fn str_field<'a>(value: &'a serde_json::Value, name: &str) -> Option<&'a str> {
    value.get(name).and_then(serde_json::Value::as_str)
}

fn array_field<'a>(value: &'a serde_json::Value, name: &str) -> &'a [serde_json::Value] {
    value
        .get(name)
        .and_then(serde_json::Value::as_array)
        .map_or(&[], Vec::as_slice)
}

/// A `value`'s text: `text` when there is one, else the value.
fn value_text(value: &serde_json::Value) -> String {
    if let Some(text) = str_field(value, "text") {
        return text.to_owned();
    }
    match value.get("value") {
        None | Some(serde_json::Value::Null) => String::new(),
        Some(serde_json::Value::String(s)) => s.clone(),
        // spec: a number or boolean with no `text` is written as JSON writes it.
        Some(v) => v.to_string(),
    }
}

/// A `table` value's rows as a table's children: `<thead>` (when it has a header row) and
/// `<tbody>`.
fn table_children(value: &serde_json::Value) -> String {
    let columns: Vec<&str> = array_field(value, "columns")
        .iter()
        .map(|c| str_field(c, "name").unwrap_or(""))
        .collect();
    // LINK-VALUE-001: a value with no `header` has a header row unless its names are exactly
    // `Column 1`, `Column 2`, ….
    let header = value
        .get("header")
        .and_then(serde_json::Value::as_bool)
        .unwrap_or_else(|| {
            columns.is_empty()
                || columns
                    .iter()
                    .enumerate()
                    .any(|(i, name)| *name != format!("Column {}", i + 1))
        });
    let mut out = String::new();
    if header && !columns.is_empty() {
        out.push_str("<thead><tr>");
        for name in &columns {
            out.push_str("<th scope=\"col\">");
            out.push_str(&escape(name));
            out.push_str("</th>");
        }
        out.push_str("</tr></thead>");
    }
    out.push_str("<tbody>");
    for row in array_field(value, "rows") {
        out.push_str("<tr>");
        for cell in row.as_array().map_or(&[][..], Vec::as_slice) {
            out.push_str("<td>");
            out.push_str(&escape(str_field(cell, "text").unwrap_or("")));
            out.push_str("</td>");
        }
        out.push_str("</tr>");
    }
    out.push_str("</tbody>");
    out
}

/// What `link` writes into an element named `name` (an HTML element when `html`).
fn write_for(link: &Link, name: &str, html: bool) -> Write {
    let name = name.to_ascii_lowercase();
    let img = html && name == "img";
    let table = html && name == "table";
    let void = html && VOID.contains(&name.as_str());
    let Some(value) = &link.cached else {
        if img || table || void {
            return Write::Keep;
        }
        return Write::Children(escape(&link.shown));
    };
    let textual = !img && !table && !void;
    match str_field(value, "type") {
        Some("value") if textual => Write::Children(escape(&value_text(value))),
        Some("text") if textual => Write::Children(
            array_field(value, "paragraphs")
                .iter()
                .map(|p| escape(str_field(p, "text").unwrap_or("")))
                .collect::<Vec<_>>()
                .join("<br>"),
        ),
        Some("table") if table => Write::Children(table_children(value)),
        Some("table") if html && TABLE_HOLDERS.contains(&name.as_str()) => {
            Write::Children(format!("<table>{}</table>", table_children(value)))
        }
        Some("picture") if img => match str_field(value, "asset") {
            Some(asset) => Write::Picture {
                src: format!("asset:{asset}"),
                alt: str_field(value, "alt").unwrap_or("").to_owned(),
            },
            None => Write::Wrong,
        },
        _ => Write::Wrong,
    }
}

fn write_at(link: &Link, doc: &html::FrameDoc, node: NodeId) -> Write {
    let tree = doc.tree();
    let e = tree.el(node);
    write_for(link, &e.name, tree.is_html(node, &e.name))
}

/// Whether a link writes into elements: not while it has an error of its source; an element
/// that cannot show it does not stop the others.
fn writes(link: &Link) -> bool {
    link.error
        .as_ref()
        .is_none_or(|e| e.as_str() == Some(WRONG_KIND))
}

/// Whether some element of the document naming the link cannot show its value.
fn wrong_in(doc: &html::FrameDoc, link: &Link) -> bool {
    linked(doc)
        .into_iter()
        .any(|(n, l)| l == link.id && write_at(link, doc, n) == Write::Wrong)
}

/// Folds one step's changes into a pass's net changes (as the html module's component pass).
pub(crate) fn merge_changes(net: &mut html::ElementChanges, step: &html::ElementChanges) {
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
    net.renamed_html_ids
        .extend(step.renamed_html_ids.iter().cloned());
}

/// Several element operations on one document as one: their net changes, the ids they made
/// and one `restoreHtml` reverse.
pub(crate) struct Steps<'d> {
    doc: &'d mut html::FrameDoc,
    frame: String,
    before: (String, Vec<[u32; 2]>),
    changes: html::ElementChanges,
    issues: Vec<html::Issue>,
}

impl<'d> Steps<'d> {
    pub fn new(doc: &'d mut html::FrameDoc, frame: &str) -> Self {
        let before = (doc.source().to_owned(), doc.element_id_runs());
        Steps {
            doc,
            frame: frame.to_owned(),
            before,
            changes: html::ElementChanges::default(),
            issues: Vec::new(),
        }
    }

    pub fn doc(&self) -> &html::FrameDoc {
        self.doc
    }

    pub fn apply(&mut self, op: &ElementOp, env: &mut html::Env) -> Result<(), HtmlError> {
        let a = self.doc.apply(op, env)?;
        self.fold(a);
        Ok(())
    }

    pub fn set_link_attribute(
        &mut self,
        element: &str,
        link: Option<&str>,
        env: &mut html::Env,
    ) -> Result<(), HtmlError> {
        let node = self.doc.node(element)?;
        let a = self
            .doc
            .component_set_attribute(&self.frame, node, ATTR, link, env)?;
        self.fold(a);
        Ok(())
    }

    fn fold(&mut self, a: html::Applied) {
        self.issues.extend(a.issues);
        merge_changes(&mut self.changes, &a.changes);
    }

    pub fn finish(self) -> html::Applied {
        let (source, runs) = self.before;
        if self.doc.source() == source && self.doc.element_id_runs() == runs {
            return html::Applied {
                issues: self.issues,
                ..html::Applied::default()
            };
        }
        let added: BTreeSet<&String> = self.changes.added.iter().collect();
        let created = self
            .doc
            .tree()
            .elements()
            .map(|n| self.doc.id_of(n))
            .filter(|id| added.contains(id))
            .collect();
        html::Applied {
            reverse: vec![ElementOp::RestoreHtml {
                frame: self.frame,
                edits: vec![source_edit(self.doc.source(), &source)],
                ids: runs,
            }],
            created,
            changes: self.changes,
            issues: self.issues,
            changed: true,
        }
    }
}

/// Writes a link's value into one element. Returns whether the element cannot show it.
fn write_into(
    steps: &mut Steps<'_>,
    link: &Link,
    element: &str,
    env: &mut html::Env,
) -> Result<bool, HtmlError> {
    let node = steps.doc().node(element)?;
    let write = write_at(link, steps.doc(), node);
    let frame = steps.frame.clone();
    match write {
        Write::Keep => Ok(false),
        Write::Wrong => Ok(true),
        Write::Children(html) => {
            if shown(steps.doc(), node) != Shown::Children(&html) {
                steps.apply(
                    &ElementOp::ReplaceChildren {
                        frame,
                        element: ElementRef::Id(element.to_owned()),
                        html,
                    },
                    env,
                )?;
            }
            Ok(false)
        }
        Write::Picture { src, alt } => {
            for (name, value) in [("src", src), ("alt", alt)] {
                let node = steps.doc().node(element)?;
                if steps.doc().tree().el(node).attr(name) != Some(value.as_str()) {
                    steps.apply(
                        &ElementOp::SetAttribute {
                            frame: frame.clone(),
                            element: ElementRef::Id(element.to_owned()),
                            name: name.to_owned(),
                            value: Some(value),
                        },
                        env,
                    )?;
                }
            }
            Ok(false)
        }
    }
}

/// Writes a link's value into every element of a document that names it.
pub(crate) fn write_link(
    doc: &mut html::FrameDoc,
    frame: &str,
    env: &mut html::Env,
    link: &Link,
) -> Result<html::Applied, HtmlError> {
    let elements: Vec<String> = linked(doc)
        .into_iter()
        .filter(|(_, l)| *l == link.id)
        .map(|(n, _)| doc.id_of(n))
        .collect();
    let mut steps = Steps::new(doc, frame);
    if writes(link) {
        for element in &elements {
            write_into(&mut steps, link, element, env)?;
        }
    }
    Ok(steps.finish())
}

/// The consequential rewrite writing a link into one frame (CANVAS-LINK-003). On a streaming
/// frame it waits, and writes the link as it is when the stream ends.
pub(crate) fn link_rewrite(frame: &str, link: Link) -> Rewrite {
    let frame = frame.to_owned();
    Rewrite {
        cause: Cause::Link,
        rename: None,
        redo: Some(crate::model::Redo::Link(link.id.clone())),
        run: Arc::new(move |doc, env| write_link(doc, &frame, env, &link)),
    }
}

/// Whether a source may name a link, by its text (no parse).
fn may_name(source: &str, link: &str) -> bool {
    source.contains(ATTR) && source.contains(link)
}

impl State {
    /// The frames whose elements name a link, in page and stacking order.
    pub(crate) fn link_frames(&self, link: &str) -> Vec<String> {
        let mut meter = self.meter();
        self.frames_in_order()
            .filter(|f| may_name(f.doc.source(), link))
            .filter(|f| {
                f.doc
                    .get(&mut meter.budget)
                    .is_ok_and(|d| linked(d).iter().any(|(_, l)| l == link))
            })
            .map(|f| f.id.clone())
            .collect()
    }

    /// The elements naming each link, in frame and source order (CANVAS-LINK-005).
    pub(crate) fn link_uses(&self, frame: Option<&str>) -> Vec<(String, LinkUse)> {
        let mut meter = self.meter();
        let mut out = Vec::new();
        for f in self.frames_in_order() {
            if frame.is_some_and(|x| x != f.id) || !f.doc.source().contains(ATTR) {
                continue;
            }
            let Ok(d) = f.doc.get(&mut meter.budget) else {
                continue;
            };
            for (n, link) in linked(d) {
                out.push((
                    link,
                    LinkUse {
                        frame: f.id.clone(),
                        element: d.id_of(n),
                    },
                ));
            }
        }
        out
    }

    /// `canvas.elementLink(frame, element)` (CANVAS-LINK-005).
    pub fn element_link(&self, frame: &str, element: &str) -> Result<Option<String>> {
        let mut meter = self.meter();
        let (_, d, node) = self.element_node(frame, element, &mut meter)?;
        Ok(d.tree().el(node).attr(ATTR).map(str::to_owned))
    }
}

/// The linked elements of `before` whose content an edit changed: present after it, still
/// naming their link, showing something else. Returns `(id, before node)`.
fn changed_linked(before: &html::FrameDoc, after: &html::FrameDoc) -> Vec<(String, NodeId)> {
    let mut out = Vec::new();
    for (node, link) in linked(before) {
        let id = before.id_of(node);
        let Ok(now) = after.node(&id) else {
            continue;
        };
        let still = after.tree().el(now).attr(ATTR) == Some(link.as_str());
        if !still || shown(before, node) != shown(after, now) {
            out.push((id, node));
        }
    }
    out
}

impl Tx<'_> {
    /// Refuses an element operation that changes a linked element's content, or the link it
    /// names, with `linked` (CANVAS-LINK-002). Removing a linked element is allowed.
    pub(crate) fn check_linked(edited: &Edited) -> Result<()> {
        if let Some((id, _)) = changed_linked(&edited.before, &edited.doc).first() {
            return Err(Error::new(
                "linked",
                format!("element {id} shows a data link; its content is the link's"),
            ));
        }
        Ok(())
    }

    /// A whole-document write keeps the content of the linked elements it changed, with the
    /// issue `linked_content_kept` (CANVAS-LINK-002).
    // spec: an element the write leaves without its `data-uo-link` gets the attribute back
    // along with its content, since only `breakLink` removes it.
    pub(crate) fn keep_linked_content(
        &mut self,
        frame: &str,
        mut edited: Edited,
    ) -> Result<Edited> {
        let changed = changed_linked(&edited.before, &edited.doc);
        if changed.is_empty() {
            return Ok(edited);
        }
        let before = Arc::clone(&edited.before);
        let mut env = html::Env::new(&mut self.meter.budget);
        env.consequential = true;
        let mut kept = Vec::new();
        {
            let mut steps = Steps::new(&mut edited.doc, frame);
            for (id, node) in &changed {
                let link = before.tree().el(*node).attr(ATTR).unwrap_or_default();
                if steps.doc().tree().el(steps.doc().node(id)?).attr(ATTR) != Some(link) {
                    steps.set_link_attribute(id, Some(link), &mut env)?;
                }
                match shown(&before, *node) {
                    Shown::Picture(src, alt) => {
                        for (name, value) in [("src", src), ("alt", alt)] {
                            let now = steps.doc().node(id)?;
                            if steps.doc().tree().el(now).attr(name) != value {
                                steps.apply(
                                    &ElementOp::SetAttribute {
                                        frame: frame.to_owned(),
                                        element: ElementRef::Id(id.clone()),
                                        name: name.to_owned(),
                                        value: value.map(str::to_owned),
                                    },
                                    &mut env,
                                )?;
                            }
                        }
                    }
                    Shown::Children(html) => steps.apply(
                        &ElementOp::ReplaceChildren {
                            frame: frame.to_owned(),
                            element: ElementRef::Id(id.clone()),
                            html: html.to_owned(),
                        },
                        &mut env,
                    )?,
                }
                kept.push(id.clone());
            }
            let extra = steps.finish();
            edited.applied.created.extend(extra.created);
        }
        // The write's reverse restores the whole document as it was.
        edited.applied.reverse = vec![ElementOp::RestoreHtml {
            frame: frame.to_owned(),
            edits: vec![source_edit(edited.doc.source(), before.source())],
            ids: before.element_id_runs(),
        }];
        let order: Vec<String> = edited
            .doc
            .tree()
            .elements()
            .map(|n| edited.doc.id_of(n))
            .collect();
        let created: BTreeSet<String> = edited.applied.created.drain(..).collect();
        edited.applied.created = order
            .into_iter()
            .filter(|id| created.contains(id))
            .collect();
        for id in kept {
            self.issue(Issue {
                frame: Some(frame.to_owned()),
                element: Some(id),
                ..Issue::new(
                    "linked_content_kept",
                    "a linked element's content is its data link's; the write kept it",
                )
            });
        }
        Ok(edited)
    }

    fn link_mut(&self, link: &str) -> Result<usize> {
        self.s
            .links
            .iter()
            .position(|l| l.id == link)
            .ok_or_else(|| Error::not_found("link", link))
    }

    /// Records `wrongKind` on a link an element cannot show (CANVAS-LINK-002).
    fn wrong_kind(&mut self, link: &str) -> Result<()> {
        let index = self.link_mut(link)?;
        let old = self.s.links[index].clone();
        if old.error.is_some() {
            return Ok(());
        }
        self.s.links[index].error = Some(serde_json::Value::from(WRONG_KIND));
        let change = self.change(ChangeKind::LinkChanged).id(link);
        self.record(change);
        self.undo(CanvasOp::RestoreLink {
            link: link.to_owned(),
            state: Some(old),
            index: None,
        });
        Ok(())
    }

    /// `linkElement` (CANVAS-LINK-003).
    pub fn link_element(
        &mut self,
        frame: &str,
        element: &str,
        link: &str,
        reference: Option<serde_json::Value>,
    ) -> Result<()> {
        let f = self
            .s
            .frame(frame)
            .ok_or_else(|| Error::not_found("frame", frame))?;
        if f.locked {
            return Err(Error::locked(frame));
        }
        {
            let mut meter = self.s.meter();
            let (_, d, node) = self.s.element_node(frame, element, &mut meter)?;
            let tree = d.tree();
            if tree.is_html(node, "html") || tree.is_html(node, "head") {
                return Err(Error::invalid(
                    "the html and head elements cannot show a link",
                ));
            }
            let mut up = tree.parent_element(node);
            while let Some(p) = up {
                if tree.is_html(p, "head") {
                    return Err(Error::invalid("an element in the head cannot show a link"));
                }
                if tree.el(p).attr(ATTR).is_some() {
                    return Err(Error::invalid("the element is inside a linked element"));
                }
                up = tree.parent_element(p);
            }
            if tree
                .elements_from(node)
                .any(|n| n != node && tree.el(n).attr(ATTR).is_some())
            {
                return Err(Error::invalid("the element contains a linked element"));
            }
        }
        match reference {
            Some(reference) => {
                crate::links::check_reference(&reference)?;
                check_id(link)?;
                if self.s.id_in_use(link) {
                    return Err(Error::duplicate_id(link));
                }
                // spec: a new link's `shown` is its reference's text form, `reference.shown`.
                let shown = str_field(&reference, "shown").unwrap_or("").to_owned();
                self.restore_link(
                    link,
                    Some(Link {
                        id: link.to_owned(),
                        reference,
                        cached: None,
                        checked: None,
                        error: None,
                        shown,
                    }),
                    None,
                )?;
            }
            None => {
                self.link_mut(link)?;
            }
        }
        self.claim_source(frame, false)?;
        let record = self.s.links[self.link_mut(link)?].clone();
        let mut wrong = false;
        self.edit_doc(frame, None, true, None, |doc, env| {
            let mut steps = Steps::new(doc, frame);
            steps.set_link_attribute(element, Some(link), env)?;
            wrong = write_into(&mut steps, &record, element, env)?;
            Ok(steps.finish())
        })?;
        if wrong {
            self.wrong_kind(link)?;
        }
        Ok(())
    }

    /// `breakLink` (CANVAS-LINK-003): the content stays as ordinary markup and the link record
    /// stays.
    pub fn break_link(&mut self, frame: &str, element: &str) -> Result<()> {
        let f = self
            .s
            .frame(frame)
            .ok_or_else(|| Error::not_found("frame", frame))?;
        if f.locked {
            return Err(Error::locked(frame));
        }
        self.s.element_node(frame, element, &mut self.s.meter())?;
        self.claim_source(frame, false)?;
        self.edit_doc(frame, None, true, None, |doc, env| {
            let mut steps = Steps::new(doc, frame);
            let node = steps.doc().node(element)?;
            if steps.doc().tree().el(node).attr(ATTR).is_some() {
                steps.set_link_attribute(element, None, env)?;
            }
            Ok(steps.finish())
        })?;
        Ok(())
    }

    /// The writes of a `refreshLink` (CANVAS-LINK-003): the link's value into every frame
    /// naming it, consequentially, and `wrongKind` when an element cannot show it. Returns the
    /// link record as refreshed.
    pub(crate) fn refresh_writes(&mut self, mut link: Link) -> Link {
        let frames = self.s.link_frames(&link.id);
        if link.error.is_none() {
            let mut meter = self.s.meter();
            let wrong = frames.iter().any(|f| {
                self.s
                    .frame(f)
                    .and_then(|f| f.doc.get(&mut meter.budget).ok())
                    .is_some_and(|d| wrong_in(d, &link))
            });
            if wrong {
                link.error = Some(serde_json::Value::from(WRONG_KIND));
            }
        }
        link
    }

    /// Writes a link into the frames naming it, after its record changed.
    pub(crate) fn write_link_frames(&mut self, link: &Link) -> Result<()> {
        for frame in self.s.link_frames(&link.id) {
            self.rewrite(&frame, link_rewrite(&frame, link.clone()))?;
        }
        Ok(())
    }
}
