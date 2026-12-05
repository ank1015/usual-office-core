// Random edit sequences for differential tests. Edits are chosen from a document's native JSON
// and returned as operation JSON, so the same sequence can drive any build of the engine.
use serde_json::{Value, json};

/// xorshift64*: reproducible from a seed, with no dependency.
pub struct Rng(u64);

impl Rng {
    pub fn new(seed: u64) -> Self {
        Self(seed.wrapping_mul(0x9E37_79B9_7F4A_7C15) | 1)
    }

    pub fn next(&mut self) -> u64 {
        let mut x = self.0;
        x ^= x >> 12;
        x ^= x << 25;
        x ^= x >> 27;
        self.0 = x;
        x.wrapping_mul(0x2545_F491_4F6C_DD1D)
    }

    pub fn below(&mut self, n: usize) -> usize {
        if n == 0 {
            0
        } else {
            usize::try_from(self.next() % n as u64).unwrap_or(0)
        }
    }

    pub fn chance(&mut self, percent: u64) -> bool {
        self.next() % 100 < percent
    }

    pub fn pick<'a, T>(&mut self, items: &'a [T]) -> &'a T {
        &items[self.below(items.len())]
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Place {
    Body,
    Cell,
    Note,
    Margin,
}

#[derive(Debug, Clone)]
pub struct Para {
    pub id: String,
    pub text: String,
    pub place: Place,
}

impl Para {
    /// The UTF-16 offsets between its characters, from 0 to its length.
    fn boundaries(&self) -> Vec<u32> {
        let mut at = 0;
        let mut out = vec![0];
        for c in self.text.chars() {
            at += c.len_utf16() as u32;
            out.push(at);
        }
        out
    }

    fn len(&self) -> u32 {
        *self.boundaries().last().unwrap_or(&0)
    }
}

/// What a test does next.
#[derive(Debug, Clone)]
pub enum Step {
    /// Applies a batch as it is.
    Apply(Vec<Value>),
    /// Converts a batch into suggestions with this mark, then applies the result.
    Suggest(Vec<Value>, Value),
    /// Applies the reverse of the last batch that changed the document.
    Undo,
}

fn list(value: &Value) -> &[Value] {
    value.as_array().map_or(&[], Vec::as_slice)
}

fn text(p: &Value) -> String {
    list(&p["runs"])
        .iter()
        .filter_map(|r| r["text"].as_str())
        .collect()
}

fn para(p: &Value, place: Place) -> Option<Para> {
    Some(Para {
        id: p["id"].as_str()?.to_owned(),
        text: text(p),
        place,
    })
}

fn tables<'a>(blocks: &'a [Value], out: &mut Vec<&'a Value>) {
    for b in blocks {
        if b["kind"] == "table" {
            out.push(b);
        }
    }
}

/// Every paragraph in a native file, body first, in reading order within each part.
pub fn paragraphs(file: &Value) -> Vec<Para> {
    let doc = &file["doc"];
    let mut out = Vec::new();
    for b in list(&doc["blocks"]) {
        match b["kind"].as_str() {
            Some("paragraph") => out.extend(para(b, Place::Body)),
            Some("table") => {
                for row in list(&b["rows"]) {
                    for cell in list(&row["cells"]) {
                        out.extend(
                            list(&cell["paragraphs"])
                                .iter()
                                .filter_map(|p| para(p, Place::Cell)),
                        );
                    }
                }
            }
            _ => {}
        }
    }
    let mut boxes = Vec::new();
    for b in list(&doc["blocks"]) {
        for r in list(&b["runs"]) {
            for q in list(&r["object"]["story"]["paragraphs"]) {
                boxes.extend(para(q, Place::Margin));
            }
        }
    }
    out.extend(boxes);
    for n in list(&doc["notes"]) {
        out.extend(
            list(&n["paragraphs"])
                .iter()
                .filter_map(|p| para(p, Place::Note)),
        );
    }
    for part in ["header", "footer"] {
        out.extend(
            list(&doc[part])
                .iter()
                .filter_map(|p| para(p, Place::Margin)),
        );
    }
    out
}

/// Body paragraphs with a suggested insertion, each with its author.
fn suggested(file: &Value) -> Vec<(String, String)> {
    list(&file["doc"]["blocks"])
        .iter()
        .filter_map(|p| {
            let author = list(&p["runs"])
                .iter()
                .find_map(|r| r["inserted"]["author"].as_str())?;
            Some((p["id"].as_str()?.to_owned(), author.to_owned()))
        })
        .collect()
}

fn suggestion_ids(value: &Value, out: &mut Vec<String>) {
    match value {
        Value::Object(map) => {
            for (key, v) in map {
                if matches!(key.as_str(), "inserted" | "deleted" | "joined")
                    && let Some(id) = v["id"].as_str()
                {
                    out.push(id.to_owned());
                }
                suggestion_ids(v, out);
            }
        }
        Value::Array(items) => {
            for v in items {
                suggestion_ids(v, out);
            }
        }
        _ => {}
    }
}

const TEXTS: [&str; 10] = ["x", "y", " ", "😀", "é", "ab", "日本", "\t", "a😀b", "👍🏽"];
const MARKS: [&str; 6] = [
    r#"{"bold":true}"#,
    r#"{"italic":true}"#,
    r#"{"bold":null}"#,
    r##"{"color":"#C00000"}"##,
    r#"{"underline":true}"#,
    r#"{"superscript":true}"#,
];

/// Chooses edits like a person's: mostly typing runs, with every other kind of edit between.
pub struct Edits {
    pub rng: Rng,
    serial: u32,
    cursor: Option<(String, u32)>,
    suggesting: Option<String>,
}

impl Edits {
    pub fn new(seed: u64) -> Self {
        Self {
            rng: Rng::new(seed),
            serial: 0,
            cursor: None,
            suggesting: None,
        }
    }

    fn id(&mut self, prefix: &str) -> String {
        self.serial += 1;
        format!("{prefix}{}", self.serial)
    }

    /// An offset in a paragraph: usually between characters, sometimes not one of its text.
    fn offset(&mut self, p: &Para) -> u32 {
        let bounds = p.boundaries();
        if self.rng.chance(3) {
            return p.len() + 1;
        }
        if self.rng.chance(3) && p.text.chars().any(|c| c.len_utf16() == 2) {
            // Inside a surrogate pair.
            let mut at = 0;
            for c in p.text.chars() {
                if c.len_utf16() == 2 {
                    return at + 1;
                }
                at += c.len_utf16() as u32;
            }
        }
        *self.rng.pick(&bounds)
    }

    fn span(&mut self, p: &Para) -> (u32, u32) {
        let (a, b) = (self.offset(p), self.offset(p));
        if self.rng.chance(3) {
            (b.max(a), a.min(b))
        } else {
            (a.min(b), a.max(b))
        }
    }

    fn place(&mut self, p: &Para) -> Value {
        json!({"paragraph": p.id, "at": *self.rng.pick(&p.boundaries())})
    }

    fn mark(&mut self) -> Value {
        let author = *self.rng.pick(&["Ann", "Ben"]);
        let id = match &self.suggesting {
            Some(id) if self.rng.chance(70) => id.clone(),
            _ => self.id("s"),
        };
        self.suggesting = Some(id.clone());
        json!({"id": id, "author": author, "time": 1})
    }

    fn typed(&mut self) -> String {
        (*self.rng.pick(&TEXTS)).to_owned()
    }

    /// The next step for a document saved as `file`.
    #[allow(clippy::too_many_lines)] // One arm for each kind of edit.
    pub fn step(&mut self, file: &Value) -> Step {
        let all = paragraphs(file);
        let body: Vec<Para> = all
            .iter()
            .filter(|p| p.place == Place::Body)
            .cloned()
            .collect();
        if body.is_empty() {
            // Only tables remain: undo back to paragraphs.
            return Step::Undo;
        }
        let any = |rng: &mut Rng| {
            if rng.chance(75) {
                rng.pick(&body).clone()
            } else {
                rng.pick(&all).clone()
            }
        };
        // Consecutive typing, as a person types, the cursor advancing.
        if let Some((paragraph, at)) = self.cursor.clone()
            && self.rng.chance(70)
            && let Some(p) = all.iter().find(|p| p.id == paragraph)
            && at <= p.len()
        {
            let roll = self.rng.below(100);
            let op = if roll < 80 {
                let text = self.typed();
                let len: u32 = text.chars().map(|c| c.len_utf16() as u32).sum();
                self.cursor = Some((paragraph.clone(), at + len));
                let mut op = json!({"type":"insertText","paragraph":paragraph,"at":at,"text":text});
                if self.rng.chance(10) {
                    op["marks"] = serde_json::from_str(self.rng.pick(&MARKS)).expect("marks");
                }
                op
            } else if roll < 90 && at > 0 {
                let from = p
                    .boundaries()
                    .into_iter()
                    .rev()
                    .find(|&b| b < at)
                    .unwrap_or(0);
                self.cursor = Some((paragraph.clone(), from));
                json!({"type":"deleteText","paragraph":paragraph,"from":from,"to":at})
            } else if roll < 95 {
                let id = self.id("e");
                self.cursor = Some((id.clone(), 0));
                json!({"type":"splitParagraph","paragraph":paragraph,"at":at,"id":id})
            } else {
                self.cursor = None;
                json!({"type":"joinParagraphs","paragraph":paragraph})
            };
            return self.wrap(vec![op]);
        }
        let p = any(&mut self.rng);
        let roll = self.rng.below(100);
        let op = match roll {
            0..=19 => {
                let at = self.offset(&p);
                let text = if self.rng.chance(4) {
                    "\n".to_owned()
                } else {
                    self.typed()
                };
                self.cursor = Some((p.id.clone(), at));
                let mut op = json!({"type":"insertText","paragraph":p.id,"at":at,"text":text});
                if self.rng.chance(15) {
                    op["marks"] = serde_json::from_str(self.rng.pick(&MARKS)).expect("marks");
                }
                op
            }
            20..=29 => {
                let (from, to) = self.span(&p);
                json!({"type":"deleteText","paragraph":p.id,"from":from,"to":to})
            }
            30..=35 => {
                let (from, to) = self.span(&p);
                let marks: Value = serde_json::from_str(self.rng.pick(&MARKS)).expect("marks");
                json!({"type":"formatText","paragraph":p.id,"from":from,"to":to,"marks":marks})
            }
            36..=41 => {
                let id = self.id("e");
                let at = self.offset(&p);
                json!({"type":"splitParagraph","paragraph":p.id,"at":at,"id":id})
            }
            42..=46 => json!({"type":"joinParagraphs","paragraph":p.id}),
            47..=52 => {
                let settings = [
                    json!({"list":{"kind":"bullet","level":0}}),
                    json!({"list":{"kind":"number","level":0}}),
                    json!({"list":{"kind":"number","level":1}}),
                    json!({"list":null}),
                    json!({"align":"center"}),
                    json!({}),
                ][self.rng.below(6)]
                .clone();
                let style = *self.rng.pick(&[
                    None,
                    Some("Normal"),
                    Some("Heading 1"),
                    Some("Heading 2"),
                    Some("Caption"),
                    Some("Custom"),
                ]);
                let mut op = json!({"type":"setParagraph","paragraph":p.id,"settings":settings});
                if let Some(style) = style {
                    op["style"] = json!(style);
                }
                op
            }
            53..=57 => {
                let mut paragraphs = Vec::new();
                for _ in 0..=self.rng.below(3) {
                    let id = self.id("i");
                    paragraphs.push(match self.rng.below(5) {
                        0 => json!({"id":id,"style":"Heading 1","runs":[{"text":"Pasted heading"}]}),
                        1 => json!({"id":id,"style":"Caption","runs":[
                            {"text":"Figure "},
                            {"text":"\u{fffc}","object":{"kind":"sequence","label":"Figure","value":"1"}}
                        ]}),
                        2 => json!({"id":id,"style":"Normal","list":{"kind":"number","level":0},"runs":[{"text":"Pasted item"}]}),
                        3 => json!({"id":id,"style":"Normal"}),
                        _ => json!({"id":id,"style":"Normal","runs":[{"text":"Pasted "},{"text":"text😀","bold":true}]}),
                    });
                }
                let after = if self.rng.chance(10) {
                    Value::Null
                } else {
                    json!(self.rng.pick(&body).id)
                };
                json!({"type":"insertParagraphs","after":after,"paragraphs":paragraphs})
            }
            58..=60 => {
                let mut ids = vec![self.rng.pick(&body).id.clone()];
                let suggested = suggested(file);
                if self.rng.chance(30) {
                    ids.push(self.rng.pick(&body).id.clone());
                } else if !suggested.is_empty() && self.rng.chance(20) {
                    // A paragraph named twice, by the author of an insertion in it, while
                    // suggesting: it is taken out once, as an ordinary removal takes it.
                    let (id, author) = self.rng.pick(&suggested).clone();
                    let mut mark = self.mark();
                    mark["author"] = json!(author);
                    return Step::Suggest(
                        vec![json!({"type":"removeParagraphs","paragraphs":[id, id]})],
                        mark,
                    );
                }
                json!({"type":"removeParagraphs","paragraphs":ids})
            }
            61..=65 => {
                let id = self.id("c");
                let (from, to) = if self.rng.chance(20) {
                    let q = self.rng.pick(&body).clone();
                    (self.place(&p), self.place(&q))
                } else {
                    let (a, b) = self.span(&p);
                    (
                        json!({"paragraph":p.id,"at":a}),
                        json!({"paragraph":p.id,"at":b}),
                    )
                };
                json!({"type":"addComment","id":id,"from":from,"to":to,"author":"Ann","text":"Note","at":1})
            }
            66 => {
                let threads = list(&file["comments"]);
                if threads.is_empty() {
                    return Step::Undo;
                }
                let id = self.rng.pick(threads)["id"].clone();
                json!({"type":"deleteComment","id":id})
            }
            67..=69 => {
                let mut bookmarks: Vec<Value> = list(&file["doc"]["bookmarks"]).to_vec();
                if !bookmarks.is_empty() && (bookmarks.len() > 3 || self.rng.chance(15)) {
                    bookmarks.remove(self.rng.below(bookmarks.len()));
                } else {
                    let id = self.id("b");
                    let (a, b) = self.span(&p);
                    let range =
                        json!({"from":{"paragraph":p.id,"at":a},"to":{"paragraph":p.id,"at":b}});
                    bookmarks.push(json!({"id":id,"name":format!("_Ref{id}"),"range":range}));
                }
                json!({"type":"setBookmarks","bookmarks":bookmarks})
            }
            70..=72 => {
                // A note in a text box is not reversed exactly, on the baseline too.
                let p = if matches!(p.place, Place::Body | Place::Cell) {
                    p
                } else {
                    self.rng.pick(&body).clone()
                };
                let id = self.id("n");
                let kind = *self.rng.pick(&["foot", "end"]);
                let at = self.offset(&p);
                json!({"type":"insertNote","paragraph":p.id,"at":at,"note":{"id":id,"kind":kind,
                    "paragraphs":[{"id":format!("{id}-p"),"style":"Footnote Text","runs":[{"text":"Note text"}]}]}})
            }
            73..=75 => self.table_edit(file, &body),
            76..=79 => {
                let mut ids = Vec::new();
                suggestion_ids(&file["doc"], &mut ids);
                ids.sort();
                ids.dedup();
                let mut op = json!({"type": if self.rng.chance(50) {"acceptSuggestions"} else {"rejectSuggestions"}});
                if !ids.is_empty() && self.rng.chance(50) {
                    op["ids"] = json!([self.rng.pick(&ids)]);
                }
                op
            }
            80..=81 => {
                let definition = [
                    json!({"name":"Custom","basedOn":"Heading 2"}),
                    json!({"name":"Custom","basedOn":"Normal","paragraph":{"list":{"kind":"number","level":0}}}),
                    json!({"name":"Custom","basedOn":"Normal","outlineLevel":2,"run":{"bold":true}}),
                ][self.rng.below(3)]
                .clone();
                json!({"type":"setStyle","key":"Custom","definition":definition})
            }
            82..=83 => {
                // Replacing a selection: two edits in one batch.
                let (from, to) = self.span(&p);
                let text = self.typed();
                self.cursor = None;
                return self.wrap(vec![
                    json!({"type":"deleteText","paragraph":p.id,"from":from,"to":to}),
                    json!({"type":"insertText","paragraph":p.id,"at":from.min(to),"text":text}),
                ]);
            }
            84..=86 => {
                let (a, b) = self.span(&p);
                let threads = list(&file["comments"]);
                if threads.is_empty() {
                    return Step::Undo;
                }
                let thread = self.rng.pick(threads)["id"].clone();
                json!({"type":"setCommentRange","thread":thread,"from":{"paragraph":p.id,"at":a},"to":{"paragraph":p.id,"at":b}})
            }
            _ => return Step::Undo,
        };
        self.wrap(vec![op])
    }

    fn wrap(&mut self, ops: Vec<Value>) -> Step {
        if self.rng.chance(4) {
            self.suggesting = None;
        }
        if self.rng.chance(15) {
            let mark = self.mark();
            Step::Suggest(ops, mark)
        } else {
            Step::Apply(ops)
        }
    }

    fn table_edit(&mut self, file: &Value, body: &[Para]) -> Value {
        let mut found = Vec::new();
        tables(list(&file["doc"]["blocks"]), &mut found);
        let cell = |id: String| json!({"id":id.clone(),"paragraphs":[{"id":format!("{id}-p"),"style":"Normal","runs":[{"text":"Cell"}]}]});
        if found.is_empty() || self.rng.chance(30) {
            let id = self.id("t");
            let after = self.rng.pick(body).id.clone();
            return json!({"type":"insertTable","after":after,"table":{"id":id,"columns":[60,60],
                "rows":[{"id":format!("{id}-r"),"cells":[cell(format!("{id}-a")),cell(format!("{id}-b"))]}]}});
        }
        let table = *self.rng.pick(&found);
        let rows = list(&table["rows"]);
        let columns = list(&table["columns"]).len();
        if self.rng.chance(50) || rows.len() < 2 {
            let id = self.id("r");
            let cells: Vec<_> = (0..columns).map(|c| cell(format!("{id}-{c}"))).collect();
            json!({"type":"insertTableRows","table":table["id"],"at":self.rng.below(rows.len() + 1),
                "rows":[{"id":id,"cells":cells}]})
        } else {
            let row = self.rng.pick(rows)["id"].clone();
            json!({"type":"removeTableRows","table":table["id"],"rows":[row]})
        }
    }
}

/// Starting documents as native files, from a new document's (`base`): one with emoji, lists,
/// a caption, a table, a note, a cross-reference, bookmarks and comments, and a plain one.
pub fn starts(base: &Value) -> Vec<Value> {
    let p = |id: &str, style: &str, runs: Value| json!({"kind":"paragraph","id":id,"style":style,"runs":runs});
    let blocks = json!([
        {"kind":"toc","id":"contents","levels":3},
        p("h1", "Heading 1", json!([{"text":"Intro😀"}])),
        p("p1", "Normal", json!([{"text":"Hello "},{"text":"world","bold":true},{"text":" a😀b"}])),
        p("l1", "Normal", json!([{"text":"First"}])),
        p("l2", "Normal", json!([{"text":"Second"}])),
        p("cap", "Caption", json!([{"text":"Figure "},{"text":"\u{fffc}","object":{"kind":"sequence","label":"Figure","value":"1"}}])),
        {"kind":"table","id":"t0","columns":[60,60],"rows":[{"id":"t0-r","cells":[
            {"id":"t0-a","paragraphs":[{"id":"t0-a-p","style":"Normal","runs":[{"text":"A1"}]}]},
            {"id":"t0-b","paragraphs":[{"id":"t0-b-p","style":"Normal","runs":[{"text":"B1"}]}]}]}]},
        p("h2", "Heading 2", json!([{"text":"More"}])),
        p("p2", "Normal", json!([{"text":"Tail text "},{"text":"\u{fffc}","object":{"kind":"note","note":"n0"}},{"text":" end"}])),
        p("ref", "Normal", json!([{"text":"See "},{"text":"\u{fffc}","object":{"kind":"reference","anchor":"bm0","display":"text","value":"world"}}])),
        p("host", "Normal", json!([{"text":"Box: "},{"text":"\u{fffc}","object":{"kind":"shape","preset":"rect","height":72,"width":144,
            "story":{"id":"box","paragraphs":[{"id":"inside","style":"Normal","runs":[{"text":"Box text"}]}]}}},{"text":" after"}]))
    ]);
    let mut rich = base.clone();
    rich["doc"]["blocks"] = blocks;
    rich["doc"]["notes"] = json!([{"id":"n0","kind":"foot","paragraphs":[{"id":"n0-p","style":"Footnote Text","runs":[{"text":"Footnote"}]}]}]);
    rich["doc"]["bookmarks"] = json!([
        {"id":"bm0","name":"_Ref1","range":{"from":{"paragraph":"p1","at":6},"to":{"paragraph":"p1","at":11}}},
        {"id":"bm1","name":"point","range":{"from":{"paragraph":"p2","at":4},"to":{"paragraph":"p2","at":4}}}
    ]);
    rich["comments"] = json!([
            {"id":"c0","from":{"paragraph":"p1","at":0},"to":{"paragraph":"p1","at":5},"resolved":false,
             "messages":[{"id":"c0","author":"Ann","at":1,"text":"Look"}]},
            {"id":"c1","from":{"paragraph":"p1","at":11},"to":{"paragraph":"l2","at":3},"resolved":false,
             "messages":[{"id":"c1","author":"Ben","at":1,"text":"Span"}]},
            {"id":"c2","from":{"paragraph":"inside","at":1},"to":{"paragraph":"inside","at":4},"resolved":false,
             "messages":[{"id":"c2","author":"Ann","at":1,"text":"Boxed"}]}
    ]);
    rich["doc"]["blocks"][3]["list"] = json!({"kind":"number","level":0});
    rich["doc"]["blocks"][4]["list"] = json!({"kind":"number","level":0});
    let mut plain = base.clone();
    plain["doc"]["blocks"] = json!([
        p("a", "Normal", json!([{"text":"One"}])),
        p("b", "Normal", json!([]))
    ]);
    vec![rich, plain]
}
