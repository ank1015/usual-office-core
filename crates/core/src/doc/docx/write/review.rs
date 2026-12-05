//! Anchors split text at the engine's UTF-16 offsets, before a cell object's display text
//! replaces its single character. The same numeric IDs identify the messages in both parts.
use super::{BTreeMap, Stories, xml};
use crate::doc::docx::review::{MC, UO, W14, W15, date};
use crate::doc::text;
use crate::{CommentThread, Doc, DocBlock, Paragraph, Suggestion};

#[derive(Clone)]
enum Marker {
    BookmarkStart(usize, String, String, bool),
    BookmarkEnd(usize),
    Start(usize),
    End(usize),
    OtherStoryEnd(usize),
}

#[derive(Default)]
pub(crate) struct Anchors {
    by_paragraph: BTreeMap<String, BTreeMap<usize, Vec<Marker>>>,
}
impl Anchors {
    pub(crate) fn prepare(doc: &mut Doc, threads: &[CommentThread]) -> Self {
        if threads.is_empty() && doc.bookmarks.is_empty() {
            return Self::default();
        }
        let stories: BTreeMap<_, _> = [&doc.header, &doc.footer]
            .into_iter()
            .chain(doc.notes.iter().map(|n| &n.paragraphs))
            .enumerate()
            .flat_map(|(i, ps)| ps.iter().map(move |p| (p.id.as_str(), i)))
            .collect();
        let mut positions = BTreeMap::<String, BTreeMap<u32, Vec<Marker>>>::new();
        let mut id = 0;
        for thread in threads {
            for _ in &thread.messages {
                if let (Some(from), Some(to)) = (&thread.from, &thread.to) {
                    let start = positions
                        .entry(from.paragraph.clone())
                        .or_default()
                        .entry(from.at)
                        .or_default();
                    start.push(Marker::Start(id));
                    let end = if stories.get(from.paragraph.as_str())
                        == stories.get(to.paragraph.as_str())
                    {
                        Marker::End(id)
                    } else {
                        // Word ranges belong to a single story. Give Word a complete point at
                        // the start and carry the other endpoint where it occurs in its story.
                        start.push(Marker::End(id));
                        Marker::OtherStoryEnd(id)
                    };
                    positions
                        .entry(to.paragraph.clone())
                        .or_default()
                        .entry(to.at)
                        .or_default()
                        .push(end);
                }
                id += 1;
            }
        }
        for (i, b) in doc.bookmarks.iter().enumerate() {
            let from = &b.range.from;
            let to = &b.range.to;
            positions
                .entry(from.paragraph.clone())
                .or_default()
                .entry(from.at)
                .or_default()
                .push(Marker::BookmarkStart(
                    i,
                    b.name.clone(),
                    b.id.clone(),
                    b.range.deleted,
                ));
            positions
                .entry(to.paragraph.clone())
                .or_default()
                .entry(to.at)
                .or_default()
                .push(Marker::BookmarkEnd(i));
        }
        let mut anchors = Self::default();
        let mut cut = |p: &mut Paragraph| {
            if let Some(at) = positions.remove(p.id.as_str()) {
                let runs = at
                    .into_iter()
                    .map(|(at, markers)| (text::cut(&mut p.runs, at), markers))
                    .collect();
                anchors.by_paragraph.insert(p.id.clone(), runs);
            }
        };
        for block in &mut doc.blocks {
            if let DocBlock::Paragraph(p) = block {
                cut(p);
            }
        }
        for boxes in [false, true] {
            for (_, list) in doc.lists_mut(boxes) {
                for p in list {
                    cut(p);
                }
            }
        }
        // If only a TOC survives, put the collapsed ranges on its Word field result.
        if let Some(DocBlock::Toc(toc)) = doc.blocks.first()
            && !positions.is_empty()
        {
            let markers = positions
                .into_values()
                .flat_map(BTreeMap::into_values)
                .flatten()
                .collect();
            anchors
                .by_paragraph
                .insert(toc.id.clone(), BTreeMap::from([(0, markers)]));
        }
        anchors
    }
    pub(super) fn write(&self, x: &mut xml::Writer, p: &str, index: usize) {
        if let Some(markers) = self.by_paragraph.get(p).and_then(|m| m.get(&index)) {
            for marker in markers {
                match marker {
                    Marker::BookmarkStart(id, name, anchor, deleted) => {
                        let number = id.to_string();
                        let mut attrs = vec![
                            ("w:id", number.as_str()),
                            ("w:name", name.as_str()),
                            ("uo:id", anchor.as_str()),
                        ];
                        if *deleted {
                            attrs.push(("uo:deleted", "1"));
                        }
                        x.empty("w:bookmarkStart", &attrs);
                    }
                    Marker::BookmarkEnd(id) => {
                        x.empty("w:bookmarkEnd", &[("w:id", &id.to_string())]);
                    }
                    Marker::Start(id) => {
                        x.empty("w:commentRangeStart", &[("w:id", &id.to_string())]);
                    }
                    Marker::OtherStoryEnd(id) => {
                        x.empty("uo:rangeEnd", &[("w:id", &id.to_string())]);
                    }
                    Marker::End(id) => {
                        let id = id.to_string();
                        x.empty("w:commentRangeEnd", &[("w:id", &id)]);
                        x.open("w:r", &[]);
                        x.empty("w:commentReference", &[("w:id", &id)]);
                        x.close("w:r");
                    }
                }
            }
        }
    }
}

pub(super) fn comments(threads: &[CommentThread]) -> (Vec<u8>, Vec<u8>) {
    let mut body = xml::Writer::new();
    body.open(
        "w:comments",
        &[
            ("xmlns:w", super::W),
            ("xmlns:w14", W14),
            ("xmlns:mc", MC),
            ("xmlns:uo", UO),
            ("mc:Ignorable", "w14 uo"),
        ],
    );
    let mut extended = xml::Writer::new();
    extended.open("w15:commentsEx", &[("xmlns:w15", W15)]);
    let mut id = 0;
    for thread in threads {
        let parent = format!("{:08X}", id + 1);
        for (index, message) in thread.messages.iter().enumerate() {
            let para_id = format!("{:08X}", id + 1);
            let word_id = id.to_string();
            let date = date(message.at);
            let time = message.at.to_string();
            let edited = message.edited_at.map(|v| v.to_string());
            let mut attrs = vec![
                ("w:id", word_id.as_str()),
                ("w:author", message.author.as_str()),
                ("uo:id", message.id.as_str()),
            ];
            if let Some(date) = &date {
                attrs.push(("w:date", date));
            }
            if date.is_none() || message.at.fract() != 0.0 {
                attrs.push(("uo:time", &time));
            }
            if let Some(edited) = &edited {
                attrs.push(("uo:editedAt", edited));
            }
            if index == 0 && thread.deleted {
                attrs.push(("uo:deleted", "1"));
                if let Some(place) = &thread.from {
                    attrs.push(("uo:lastParagraph", &place.paragraph));
                }
            }
            body.open("w:comment", &attrs);
            body.open("w:p", &[("w14:paraId", &para_id)]);
            body.open("w:r", &[]);
            for (line_index, line) in message.text.split('\n').enumerate() {
                if line_index != 0 {
                    body.empty("w:br", &[]);
                }
                for (i, part) in line.split('\t').enumerate() {
                    if i != 0 {
                        body.empty("w:tab", &[]);
                    }
                    if !part.is_empty() {
                        body.leaf("w:t", &[("xml:space", "preserve")], part);
                    }
                }
            }
            body.close("w:r");
            body.close("w:p");
            body.close("w:comment");
            let mut attrs = vec![("w15:paraId", para_id.as_str())];
            if index > 0 {
                attrs.push(("w15:paraIdParent", parent.as_str()));
            }
            if thread.resolved {
                attrs.push(("w15:done", "1"));
            }
            extended.empty("w15:commentEx", &attrs);
            id += 1;
        }
    }
    body.close("w:comments");
    extended.close("w15:commentsEx");
    (body.finish(), extended.finish())
}

impl Stories<'_> {
    pub(super) fn revision(
        &mut self,
        x: &mut xml::Writer,
        tag: &str,
        mark: &Suggestion,
        empty: bool,
    ) {
        let id = self.next_revision.to_string();
        self.next_revision += 1;
        let date = date(mark.time);
        let time = mark.time.to_string();
        let mut attrs = vec![
            ("w:id", id.as_str()),
            ("w:author", mark.author.as_str()),
            ("uo:id", mark.id.as_str()),
        ];
        if let Some(date) = &date {
            attrs.push(("w:date", date));
        }
        if date.is_none() || mark.time.fract() != 0.0 {
            attrs.push(("uo:time", &time));
        }
        if empty {
            x.empty(tag, &attrs);
        } else {
            x.open(tag, &attrs);
        }
    }
}
