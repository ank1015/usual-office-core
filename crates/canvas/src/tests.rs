//! Core canvas model, frames, assets, undo/reverse, HTML tab, comments, and units tests.

use serde_json::{Value, json};

use crate::assets::tests::png;
use crate::{Applied, Author, AuthorKind, Canvas, Context, Op};

fn guarded(ops: &[Op]) -> std::result::Result<(), String> {
    fn walk(value: &Value) -> bool {
        match value {
            Value::Object(map) => {
                map.get("type").and_then(Value::as_str) != Some("restoreHtml")
                    && map.values().all(walk)
            }
            Value::Array(items) => items.iter().all(walk),
            _ => true,
        }
    }
    for (n, op) in ops.iter().enumerate() {
        let value = serde_json::to_value(op).map_err(|e| e.to_string())?;
        if !walk(&value) {
            return Err(format!("an unguarded restoreHtml: {value}"));
        }
        if let Op::Html(op) = op
            && let crate::html::ElementOp::SetDocument { frame, .. } = op.as_ref()
        {
            let guard = n.checked_sub(1).map(|p| &ops[p]);
            let is_guard = matches!(
                guard,
                Some(Op::Html(g))
                    if matches!(
                        g.as_ref(),
                        crate::html::ElementOp::RestoreRegion { frame: f, edit, region: Some(r), .. }
                            if f == frame && edit.length == 0 && edit.text.is_empty() && r.at == 0
                    )
            );
            if !is_guard {
                return Err(format!("setDocument without a state guard: {value}"));
            }
        }
    }
    Ok(())
}

pub(crate) fn assert_guarded(applied: &Applied) {
    if let Err(why) = guarded(&applied.reverse) {
        panic!("reverse: {why}");
    }
    if let Some(ops) = &applied.stream_reverse
        && let Err(why) = guarded(ops)
    {
        panic!("stream_reverse: {why}");
    }
}

fn cx() -> Context {
    Context::new(
        Author {
            id: "u1".into(),
            name: "Ana".into(),
            kind: AuthorKind::Person,
        },
        1_700_000_000_000,
    )
}

fn ops(v: Value) -> Vec<Op> {
    serde_json::from_value(v).unwrap()
}

#[test]
fn pages_frames_assets_and_undo_restore_exact_state() {
    let mut canvas = Canvas::default();
    let initial = canvas.to_json(true).unwrap();

    let applied = canvas
        .apply(
            ops(json!([
                {"type": "addPage", "id": "p2", "name": "Mobile"},
                {"type": "addFrame", "id": "f1", "page": "p2", "name": "Hero", "x": 10, "y": 20, "width": 320, "height": 480, "html": "<!doctype html><html><body><h1 id=\"t\">Hi</h1></body></html>"},
                {"type": "updateFrame", "frame": "f1", "x": 40, "y": 50, "width": 400, "height": 600}
            ])),
            &cx(),
        )
        .unwrap();
    assert_eq!(canvas.state().pages_read().len(), 2);
    assert_eq!(canvas.state().frames_read(Some("p2")).unwrap().len(), 1);

    let saved = canvas.to_json(true).unwrap();
    let reopened = Canvas::from_json(&saved, None).unwrap();
    assert_eq!(reopened.to_json(true).unwrap(), saved);

    let undo = canvas.apply(applied.reverse, &cx()).unwrap();
    assert_eq!(canvas.state().pages_read().len(), 1);
    assert_eq!(canvas.state().frames_read(None).unwrap().len(), 0);
    let _ = initial;
    canvas.apply(undo.reverse, &cx()).unwrap();
    assert_eq!(canvas.state().pages_read().len(), 2);
    assert_eq!(canvas.state().frames_read(Some("p2")).unwrap().len(), 1);

    let bytes = png(2, 2);
    let add = canvas
        .apply(
            vec![Op::from(crate::op::CanvasOp::AddAsset {
                id: "a1".into(),
                name: "dot.png".into(),
                mime: "image/png".into(),
                bytes: bytes.clone().into(),
                font: None,
                index: None,
            })],
            &cx(),
        )
        .unwrap();
    assert_eq!(canvas.asset_bytes("a1").unwrap(), bytes.as_slice());
    canvas.apply(add.reverse, &cx()).unwrap();
    assert!(canvas.asset_bytes("a1").is_err());
}

#[test]
fn html_tab_comments_and_units() {
    let mut html = Canvas::new_html(&cx()).unwrap();
    assert_eq!(html.kind(), crate::Kind::Html);
    assert_eq!(html.state().frames_read(None).unwrap().len(), 1);

    let before = html.to_json(true).unwrap();
    html.begin_unit();
    html.apply(
        ops(json!([{"type": "updateFrame", "frame": "f1", "name": "Landing"}])),
        &cx(),
    )
    .unwrap();
    html.apply(
        ops(json!([{"type": "addComment", "id": "c1", "anchor": {"kind": "page", "page": "p1", "x": 10, "y": 20}, "text": "Nice"}])),
        &cx(),
    )
    .unwrap();
    let committed = html.commit_unit().unwrap();
    assert_eq!(
        html.state()
            .comments_read(&crate::comments::CommentsQuery::default())
            .len(),
        1
    );
    html.apply(committed.reverse, &cx()).unwrap();
    assert_eq!(
        html.state()
            .comments_read(&crate::comments::CommentsQuery::default())
            .len(),
        0
    );
    let _ = before;
}

#[test]
fn token_rewrite_undo_restores_frame() {
    let mut canvas = Canvas::default();
    canvas
        .apply(
            ops(json!([
                {"type": "createToken", "id": "t1", "name": "brand", "kind": "color", "value": "#2743ee"},
                {
                    "type": "addFrame",
                    "id": "f1",
                    "page": "p1",
                    "name": "Card",
                    "x": 0,
                    "y": 0,
                    "width": 320,
                    "height": 200,
                    "html": "<!doctype html><html><body><p style=\"color: var(--brand)\">Hi</p></body></html>"
                }
            ])),
            &cx(),
        )
        .unwrap();
    let before_source = canvas.state().frame("f1").unwrap().doc.source().to_owned();

    // Renaming a token triggers a consequential `replace_source` rewrite whose single reverse op
    // carries an empty internal frame id; `RestoreSource` must carry `"f1"` so undo applies cleanly.
    let renamed = canvas
        .apply(
            ops(json!([{"type": "setToken", "token": "t1", "name": "primary"}])),
            &cx(),
        )
        .unwrap();
    assert_guarded(&renamed);
    assert!(
        canvas
            .state()
            .frame("f1")
            .unwrap()
            .doc
            .source()
            .contains("var(--primary)")
    );

    canvas
        .apply(renamed.reverse, &cx())
        .expect("undoing token rename must restore rewritten frame");
    assert_eq!(
        canvas.state().frame("f1").unwrap().doc.source(),
        before_source
    );
    assert_eq!(canvas.state().tokens.token("t1").unwrap().name, "--brand");
}
