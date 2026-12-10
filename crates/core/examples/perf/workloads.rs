use serde_json::{Value, json};
use usual_core::Document;

fn paragraph(id: &str, style: &str, text: &str) -> Value {
    json!({"id":id, "style":style, "runs":[{"text":text}]})
}

fn body(mut p: Value) -> Value {
    p["kind"] = json!("paragraph");
    p
}

fn object(value: &Value) -> Value {
    json!({"text":"\u{fffc}", "object":value})
}

fn table(page: u32) -> Value {
    let rows: Vec<_> = (0..5).map(|row| {
        let cells: Vec<_> = (0..8).filter(|&col| !(page == 6 && row == 0 && col == 1)).map(|col| {
            let id = format!("cell-{page}-{row}-{col}");
            let mut cell = json!({"id":id,"paragraphs":[paragraph(&format!("p-{id}"), "Normal", "Data")]});
            if page == 6 && row == 0 && col == 0 { cell["span"] = json!(2); }
            cell
        }).collect();
        json!({"id":format!("row-{page}-{row}"),"cells":cells})
    }).collect();
    json!({"kind":"table","id":format!("table-{page}"),"columns":vec![52;8],"rows":rows})
}

pub fn workload(long: bool) -> Document {
    let mut file: Value = serde_json::from_str(&Document::default().to_json()).unwrap();
    let doc = &mut file["doc"];
    let mut blocks = Vec::new();
    let mut notes = Vec::new();
    let mut comments = Vec::new();
    if long {
        blocks.push(json!({"kind":"toc","id":"contents","levels":3}));
        for (key, style) in [("header", "Header"), ("footer", "Footer")] {
            let mut p = paragraph(&format!("{key}-p"), style, "Page ");
            p["runs"]
                .as_array_mut()
                .unwrap()
                .push(object(&json!({"kind":"page"})));
            doc[key] = json!([p]);
        }
    }
    for page in 1..=if long { 120 } else { 1 } {
        // Twelve outline entries leave room for the TOC and text together on page one.
        let style = if (page - 1) % 10 == 0 {
            format!("Heading {}", 1 + ((page - 1) / 10) % 3)
        } else {
            "Normal".to_owned()
        };
        let mut heading = paragraph(&format!("h-{page}"), &style, &format!("Chapter {page}"));
        if page > 1 {
            heading["pageBreakBefore"] = json!(true);
        }
        blocks.push(body(heading));
        let id = format!("p-{page}");
        let mut p = paragraph(&id, "Normal", "This paragraph contains ordinary text with ");
        let runs = p["runs"].as_array_mut().unwrap();
        runs.extend([
            json!({"text":"bold","bold":true}),
            json!({"text":" and "}),
            json!({"text":"italic emphasis.","italic":true}),
        ]);
        if long && page % 4 == 0 {
            let n = format!("note-{page}");
            runs.push(object(&json!({"kind":"note","note":n})));
            notes.push(json!({"id":n,"kind":"foot","paragraphs":[paragraph(&format!("p-{n}"),"Footnote Text","Footnote text.")]}));
        }
        if long && page % 12 == 0 {
            let png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=";
            let png_id = usual_core::asset::id(&usual_core::asset::from_base64(png).unwrap());
            runs.push(object(
                &json!({"kind":"picture","format":"png","width":12,"height":12,"asset":png_id}),
            ));
        }
        if long && page % 6 == 0 {
            let c = format!("comment-{page}");
            comments.push(json!({"id":c,"from":{"paragraph":id,"at":12},"to":{"paragraph":id,"at":33},"resolved":false,"messages":[{"id":c,"author":"Author","at":1,"text":"Review this passage."}]}));
        }
        blocks.push(body(p));
        for kind in ["bullet", "number"] {
            let mut p = paragraph(&format!("{kind}-{page}"), "Normal", "List item");
            p["list"] = json!({"kind":kind,"level":0});
            blocks.push(body(p));
        }
        if long && page % 6 == 0 {
            blocks.push(table(page));
        }
        let mut end = paragraph(&format!("end-{page}"), "Normal", "Closing paragraph.");
        if page == 60 {
            end["sectionEnd"] = doc["page"].clone();
        }
        blocks.push(body(end));
    }
    doc["blocks"] = json!(blocks);
    doc["notes"] = json!(notes);
    file["comments"] = json!(comments);
    if long {
        let png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=";
        let png_id = usual_core::asset::id(&usual_core::asset::from_base64(png).unwrap());
        file["assets"] = json!({ png_id: png });
    }
    Document::from_json(&file.to_string()).unwrap()
}
