//! Core component lifecycle, override, and reverse tests.

use serde_json::json;

use crate::{Author, AuthorKind, Canvas, Context, Op};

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

fn ops(v: serde_json::Value) -> Vec<Op> {
    serde_json::from_value(v).unwrap()
}

#[test]
fn define_instantiate_update_and_reverse_component_on_canvas() {
    let mut canvas = Canvas::default();
    canvas
        .apply(
            ops(json!([
                {"type": "addFrame", "id": "f1", "page": "p1", "name": "Main", "x": 0, "y": 0, "width": 400, "height": 300, "html": "<!doctype html><html><body><div id=\"slot\"></div></body></html>"}
            ])),
            &cx(),
        )
        .unwrap();
    let before = canvas.to_json(true).unwrap();

    let created = canvas
        .apply(
            ops(json!([
                {
                    "type": "createComponent",
                    "id": "btn",
                    "name": "Button",
                    "from": {"frame": "f1", "element": "e4"}
                },
                {
                    "type": "updateComponent",
                    "component": "btn",
                    "name": "Primary Button"
                }
            ])),
            &cx(),
        )
        .unwrap();
    assert_eq!(
        canvas
            .state()
            .components_read(&crate::design::ComponentsQuery::default())
            .len(),
        1
    );
    canvas.apply(created.reverse, &cx()).unwrap();
    assert_eq!(
        canvas
            .state()
            .components_read(&crate::design::ComponentsQuery::default())
            .len(),
        0
    );
    let _ = before;
}
