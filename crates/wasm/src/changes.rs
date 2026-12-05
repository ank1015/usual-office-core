//! Compare the engine's resolved views, so indirect edits (for example, a later list
//! label or a caption in a different block) travel with the operation that caused them.
use serde::Serialize;
use std::collections::HashMap;
use usual_core::{Change, CommentThread, Doc, DocBlock, DocNote, Op, Paragraph};

#[derive(Debug, Serialize)]
pub struct EditorView {
    pub doc: Doc,
    pub comments: Vec<CommentThread>,
}

#[derive(Serialize, tsify::Tsify)]
pub struct IdSplice<'a> {
    at: usize,
    remove: usize,
    ids: Vec<&'a str>,
}

#[derive(Serialize, tsify::Tsify)]
pub struct ListDelta<'a, T> {
    #[serde(skip_serializing_if = "Option::is_none")]
    splice: Option<IdSplice<'a>>,
    values: Vec<(usize, &'a T)>,
}

fn list<'a, T: PartialEq>(
    before: &[T],
    after: &'a [T],
    id: impl Fn(&T) -> &str,
) -> Option<ListDelta<'a, T>> {
    let prefix = before
        .iter()
        .zip(after)
        .take_while(|(a, b)| id(a) == id(b))
        .count();
    let suffix = before[prefix..]
        .iter()
        .rev()
        .zip(after[prefix..].iter().rev())
        .take_while(|(a, b)| id(a) == id(b))
        .count();
    let old = &before[prefix..before.len() - suffix];
    let new = &after[prefix..after.len() - suffix];
    let splice = (!old.is_empty() || !new.is_empty()).then(|| IdSplice {
        at: prefix,
        remove: old.len(),
        ids: new.iter().map(&id).collect(),
    });
    let old_by_id: HashMap<_, _> = old.iter().map(|v| (id(v), v)).collect();
    let values: Vec<_> = after
        .iter()
        .enumerate()
        .filter(|(i, v)| {
            let previous = if *i < prefix {
                before.get(*i)
            } else if *i >= after.len() - suffix {
                before.get(before.len() - (after.len() - i))
            } else {
                old_by_id.get(id(v)).copied()
            };
            previous != Some(v)
        })
        .collect();
    (splice.is_some() || !values.is_empty()).then_some(ListDelta { splice, values })
}

// An absent key keeps the old field. Null removes an optional field, matching the
// sparse shape produced by the full view when a setting returns to its default.
#[derive(Serialize, Default, PartialEq, tsify::Tsify)]
#[serde(rename_all = "camelCase")]
pub struct SettingsDelta<'a> {
    #[serde(skip_serializing_if = "Option::is_none")]
    page: Option<&'a usual_core::DocPage>,
    #[serde(skip_serializing_if = "kept")]
    #[tsify(optional, type = "Record<string, NamedStyle> | null")]
    styles: Change<&'a std::collections::BTreeMap<String, usual_core::NamedStyle>>,
    #[serde(skip_serializing_if = "kept")]
    #[tsify(optional, type = "NamedStyle | null")]
    style_defaults: Change<&'a usual_core::NamedStyle>,
    #[serde(skip_serializing_if = "kept")]
    #[tsify(optional, type = "NoteOptions | null")]
    footnote_options: Change<&'a usual_core::NoteOptions>,
    #[serde(skip_serializing_if = "kept")]
    #[tsify(optional, type = "NoteOptions | null")]
    endnote_options: Change<&'a usual_core::NoteOptions>,
    #[serde(skip_serializing_if = "kept")]
    #[tsify(optional, type = "Bookmark[] | null")]
    bookmarks: Change<&'a [usual_core::Bookmark]>,
}

fn kept<T>(change: &Change<T>) -> bool {
    matches!(change, Change::Keep)
}

fn field<'a, T: PartialEq + ?Sized>(old: Option<&T>, new: Option<&'a T>) -> Change<&'a T> {
    if old == new {
        Change::Keep
    } else {
        new.map_or(Change::Clear, Change::Set)
    }
}

impl<'a> SettingsDelta<'a> {
    fn between(old: &Doc, doc: &'a Doc) -> Option<Self> {
        let Doc {
            page,
            styles,
            style_defaults,
            footnote_options,
            endnote_options,
            bookmarks,
            blocks: _,
            header: _,
            footer: _,
            notes: _,
        } = doc;
        let changed = Self {
            page: (old.page != *page).then_some(page),
            styles: field(
                (!old.styles.is_empty()).then_some(&old.styles),
                (!styles.is_empty()).then_some(styles),
            ),
            style_defaults: field(old.style_defaults.as_ref(), style_defaults.as_ref()),
            footnote_options: field(old.footnote_options.as_ref(), footnote_options.as_ref()),
            endnote_options: field(old.endnote_options.as_ref(), endnote_options.as_ref()),
            bookmarks: field(
                (!old.bookmarks.is_empty()).then_some(old.bookmarks.as_slice()),
                (!bookmarks.is_empty()).then_some(bookmarks.as_slice()),
            ),
        };
        (changed != Self::default()).then_some(changed)
    }
}

#[derive(Serialize, tsify::Tsify)]
#[serde(rename_all = "camelCase")]
pub struct ViewChanges<'a> {
    reverse: Vec<Op>,
    #[serde(skip_serializing_if = "Option::is_none")]
    blocks: Option<ListDelta<'a, DocBlock>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    header: Option<ListDelta<'a, Paragraph>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    footer: Option<ListDelta<'a, Paragraph>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    notes: Option<ListDelta<'a, DocNote>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    comments: Option<ListDelta<'a, CommentThread>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    settings: Option<SettingsDelta<'a>>,
}

impl EditorView {
    pub fn read(doc: &usual_core::Document) -> Self {
        Self {
            doc: doc.view(),
            comments: doc.comments().to_vec(),
        }
    }

    pub fn changes(&self, old: &Self, reverse: Vec<Op>) -> ViewChanges<'_> {
        let doc = &self.doc;
        let before = &old.doc;
        ViewChanges {
            reverse,
            blocks: list(&before.blocks, &doc.blocks, DocBlock::block_id),
            header: list(&before.header, &doc.header, |p| &p.id),
            footer: list(&before.footer, &doc.footer, |p| &p.id),
            notes: list(&before.notes, &doc.notes, |n| &n.id),
            comments: list(&old.comments, &self.comments, |c| &c.id),
            settings: SettingsDelta::between(before, doc),
        }
    }
}
