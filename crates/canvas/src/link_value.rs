//! `canvas.linkValue(anchor)` (CANVAS-LINK-007): the value an anchor gives (LINK-VALUE-001), a
//! pure function of the stored source and the canvas's assets and links.

use serde_json::{Value, json};

use crate::error::{Error, Result};
use crate::html::{self, NodeData, NodeId};
use crate::linked::ATTR;
use crate::model::State;

/// Elements whose start begins a paragraph.
const BLOCKS: [&str; 17] = [
    "p",
    "div",
    "li",
    "h1",
    "h2",
    "h3",
    "h4",
    "h5",
    "h6",
    "blockquote",
    "pre",
    "section",
    "article",
    "header",
    "footer",
    "tr",
    "br",
];

/// Elements whose content is never part of a value: not shown, or a form control's value.
const LEFT_OUT: [&str; 7] = [
    "script", "style", "template", "noscript", "textarea", "select", "input",
];

fn missing(anchor: &str) -> Error {
    Error::new(
        "missingAddress",
        format!("anchor {anchor:?} names an element that is not there"),
    )
}

/// Paragraphs being gathered.
#[derive(Default)]
struct Text {
    paragraphs: Vec<(String, Option<String>)>,
    current: String,
    style: Option<String>,
}

impl Text {
    fn flush(&mut self, pre: bool) {
        let text = std::mem::take(&mut self.current);
        let text = if pre {
            text
        } else {
            text.split_whitespace().collect::<Vec<_>>().join(" ")
        };
        if !text.trim().is_empty() {
            self.paragraphs.push((text, self.style.clone()));
        }
    }

    fn push(&mut self, text: &str) {
        self.current.push_str(text);
    }
}

/// A linked element's cached value (or its shown text) as text, never followed further
/// (LINK-VALUE-002).
fn cached_text(state: &State, link: &str) -> Vec<String> {
    let Some(link) = state.links.iter().find(|l| l.id == link) else {
        return Vec::new();
    };
    let Some(value) = &link.cached else {
        return vec![link.shown.clone()];
    };
    let field = |v: &Value, name: &str| v.get(name).and_then(Value::as_str).map(str::to_owned);
    match value.get("type").and_then(Value::as_str) {
        Some("text") => value
            .get("paragraphs")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
            .filter_map(|p| field(p, "text"))
            .collect(),
        Some("value") => vec![
            field(value, "text").unwrap_or_else(|| match value.get("value") {
                Some(Value::String(s)) => s.clone(),
                None | Some(Value::Null) => String::new(),
                Some(v) => v.to_string(),
            }),
        ],
        Some("table") => value
            .get("rows")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
            .map(|row| {
                row.as_array()
                    .into_iter()
                    .flatten()
                    .map(|c| field(c, "text").unwrap_or_default())
                    .collect::<Vec<_>>()
                    .join("\t")
            })
            .collect(),
        _ => Vec::new(),
    }
}

struct Walk<'a> {
    state: &'a State,
    doc: &'a html::FrameDoc,
}

impl Walk<'_> {
    fn left_out(&self, node: NodeId) -> bool {
        let tree = self.doc.tree();
        let e = tree.el(node);
        let name = e.name.to_ascii_lowercase();
        (tree.is_html(node, &name) && LEFT_OUT.contains(&name.as_str()))
            || e.attr("hidden").is_some()
            || e.attr("data-uo-hidden") == Some("true")
    }

    fn text(&self, node: NodeId, out: &mut Text, pre: bool) {
        let tree = self.doc.tree();
        if let Some(link) = tree.el(node).attr(ATTR) {
            out.flush(pre);
            for line in cached_text(self.state, link) {
                out.push(&line);
                out.flush(pre);
            }
            return;
        }
        let name = tree.el(node).name.to_ascii_lowercase();
        let html = tree.is_html(node, &name);
        let block = html && BLOCKS.contains(&name.as_str());
        let pre = pre || (html && name == "pre");
        let heading = html
            && name.len() == 2
            && name.starts_with('h')
            && name.as_bytes()[1].is_ascii_digit()
            && (b'1'..=b'6').contains(&name.as_bytes()[1]);
        if block {
            out.flush(pre);
        }
        let outer_style = out.style.clone();
        if heading {
            out.style = Some(format!("Heading {}", &name[1..]));
        }
        for &child in &tree.node(node).children {
            match &tree.node(child).data {
                NodeData::Element(_) => {
                    if !self.left_out(child) {
                        self.text(child, out, pre);
                    }
                }
                NodeData::Text { text, .. } => out.push(text),
                _ => {}
            }
        }
        if block {
            out.flush(pre);
        }
        if heading {
            out.style = outer_style;
        }
    }

    fn cell_text(&self, node: NodeId) -> String {
        let mut out = Text::default();
        self.text(node, &mut out, false);
        out.flush(false);
        out.paragraphs
            .into_iter()
            .map(|(t, _)| t)
            .collect::<Vec<_>>()
            .join("\n")
    }

    /// The table's rows, its own (not those of tables inside it), in order.
    fn rows(&self, table: NodeId) -> Vec<NodeId> {
        let tree = self.doc.tree();
        let mut rows = Vec::new();
        let children = |n: NodeId| -> Vec<NodeId> {
            tree.node(n)
                .children
                .iter()
                .copied()
                .filter(|&c| matches!(tree.node(c).data, NodeData::Element(_)))
                .collect()
        };
        for child in children(table) {
            if tree.is_html(child, "tr") {
                rows.push(child);
            } else if ["thead", "tbody", "tfoot"]
                .iter()
                .any(|t| tree.is_html(child, t))
            {
                rows.extend(
                    children(child)
                        .into_iter()
                        .filter(|&r| tree.is_html(r, "tr")),
                );
            }
        }
        rows
    }

    fn table(&self, table: NodeId) -> Value {
        let tree = self.doc.tree();
        let mut header = false;
        let mut grid: Vec<Vec<String>> = Vec::new();
        for (i, row) in self.rows(table).into_iter().enumerate() {
            let cells: Vec<NodeId> = tree
                .node(row)
                .children
                .iter()
                .copied()
                .filter(|&c| tree.is_html(c, "td") || tree.is_html(c, "th"))
                .filter(|&c| !self.left_out(c))
                .collect();
            if i == 0 {
                let in_head = tree
                    .parent_element(row)
                    .is_some_and(|p| tree.is_html(p, "thead"));
                header =
                    !cells.is_empty() && (in_head || cells.iter().all(|&c| tree.is_html(c, "th")));
            }
            let mut texts = Vec::new();
            for cell in cells {
                texts.push(self.cell_text(cell));
                let span = tree
                    .el(cell)
                    .attr("colspan")
                    .and_then(|s| s.trim().parse::<usize>().ok())
                    .unwrap_or(1)
                    .clamp(1, 1000);
                texts.extend(std::iter::repeat_n(String::new(), span - 1));
            }
            grid.push(texts);
        }
        let width = grid.iter().map(Vec::len).max().unwrap_or(0);
        let (columns, body): (Vec<String>, &[Vec<String>]) = if header && !grid.is_empty() {
            let mut names = grid[0].clone();
            names.resize(width, String::new());
            (names, &grid[1..])
        } else {
            (
                (1..=width).map(|n| format!("Column {n}")).collect(),
                &grid[..],
            )
        };
        json!({
            "type": "table",
            "header": header,
            "columns": columns.iter().map(|name| json!({ "name": name })).collect::<Vec<_>>(),
            "rows": body
                .iter()
                .map(|row| row.iter().map(|text| json!({ "text": text })).collect::<Vec<_>>())
                .collect::<Vec<_>>(),
        })
    }
}

/// A picture's `format` from its MIME type: `png`, `jpeg`, `svg`, ….
fn format_of(mime: &str) -> String {
    let sub = mime.split('/').nth(1).unwrap_or(mime);
    sub.split('+').next().unwrap_or(sub).to_owned()
}

impl State {
    /// `canvas.linkValue(anchor)` (CANVAS-LINK-007): the anchor's element as a value, or
    /// `missingAddress` when its frame or element is gone. A picture's bytes are its asset's,
    /// named by `asset`.
    ///
    /// # Errors
    ///
    /// `not_found` for an unknown anchor; `missingAddress`.
    pub fn link_value(&self, anchor: &str) -> Result<Value> {
        let a = self
            .anchors
            .iter()
            .find(|a| a.id == anchor)
            .ok_or_else(|| Error::not_found("anchor", anchor))?;
        let mut meter = self.meter();
        let Ok((_, doc)) = self.read_doc(&a.frame, &mut meter) else {
            return Err(missing(anchor));
        };
        let node = doc.node(&a.element).map_err(|_| missing(anchor))?;
        let tree = doc.tree();
        let walk = Walk { state: self, doc };
        if tree.is_html(node, "img")
            && let Some(id) = tree
                .el(node)
                .attr("src")
                .and_then(|s| s.trim().strip_prefix("asset:"))
            && let Some(asset) = self.asset(id)
        {
            let mut value = json!({
                "type": "picture",
                "format": format_of(&asset.mime),
                "width": asset.width.unwrap_or(0),
                "height": asset.height.unwrap_or(0),
                "asset": asset.id,
            });
            if let Some(alt) = tree.el(node).attr("alt").filter(|a| !a.is_empty()) {
                value["alt"] = json!(alt);
            }
            return Ok(value);
        }
        if tree.is_html(node, "table") {
            return Ok(walk.table(node));
        }
        let mut out = Text::default();
        walk.text(node, &mut out, false);
        out.flush(false);
        let paragraphs: Vec<Value> = out
            .paragraphs
            .into_iter()
            .map(|(text, style)| match style {
                Some(style) => json!({ "text": text, "style": style }),
                None => json!({ "text": text }),
            })
            .collect();
        Ok(json!({ "type": "text", "paragraphs": paragraphs }))
    }
}
