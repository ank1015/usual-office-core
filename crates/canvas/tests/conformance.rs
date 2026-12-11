//! The engine conformance suite (docs/vision.md, Phase 1) for the canvas: pages, frames of
//! HTML, their element trees and text, anchors, assets, tokens, comments, components and
//! streams, each batch applied and reversed, checkpointed and applied again on another copy.

use serde_json::json;
use usual_base::conformance::{Batch, Fixture, LinkCase, Links, run};

/// A 1×1 PNG.
const PNG: [u8; 70] = [
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
    0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4,
    0x89, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x44, 0x41, 0x54, 0x78, 0xda, 0x63, 0x64, 0x60, 0xf8, 0x5f,
    0x0f, 0x00, 0x02, 0x87, 0x01, 0x80, 0xeb, 0x47, 0xba, 0x92, 0x00, 0x00, 0x00, 0x00, 0x49, 0x45,
    0x4e, 0x44, 0xae, 0x42, 0x60, 0x82,
];

/// The first frame's source. Its elements are numbered in document order: `html` e1, `head` e2,
/// `body` e3, `section` e4, `h1` e5, `p` e6, `ul` e7, the two `li` e8 and e9, `img` e10.
const HERO: &str = "<!doctype html><html><head></head><body><section><h1>Welcome</h1>\
    <p>Body text</p><ul><li>One</li><li>Two</li></ul><img src=\"asset:{a1}\" alt=\"Logo\">\
    </section></body></html>";

#[test]
fn the_canvas_conforms() {
    let mut fixture = Fixture::new("canvas")
        // Each applied change advances the canvas's and a frame's revision (the guard of
        // `ifRevision`) and records when and by whom a frame was last edited: an undo is a
        // change too, so these are left out when a reverse is compared with the content before.
        // A comment's `editedAt` is when its text was last edited, as `updatedAt` is a frame's.
        // A frame's `versions` (and their counter, `nextVersion`) are a record, not design state:
        // undoing a batch does not remove a version it saved, and a reverse saves versions by
        // the same rules (CANVAS-MODEL-018).
        // `removedAnchors` records the ids anchors once had, never given again
        // (CANVAS-LINK-006): the reverse of `addAnchor` removes the anchor and so retires its id.
        .edit_metadata(&[
            "revision",
            "updatedAt",
            "updatedBy",
            "editedAt",
            "removedAnchors",
            "versions",
            "nextVersion",
        ]);
    let png = fixture.asset(&PNG);
    // FIXME: the canvas's `JsonSnapshot` loses asset bytes. `to_json` writes an asset as its
    // canvas ID, name and type only (no SHA-256, decision 0037), and `from_json` looks the bytes
    // up in the given map by that canvas ID, while the trait's map is keyed by SHA-256. A canvas
    // with an asset named anything but its own SHA-256 (say "a1") is refused by `from_json` of
    // its own `to_json`: `asset "a1": its bytes are missing`. Until the canvas file names an
    // asset's SHA-256, the asset here is named by it.
    let fixture = pages_and_frames(fixture, &png);
    let fixture = elements(fixture);
    let fixture = design_and_history(fixture, &png);
    run::<usual_canvas::Canvas>(&fixture);
}

/// Pages, a picture, frames and guides.
fn pages_and_frames(fixture: Fixture, png: &str) -> Fixture {
    let a1 = png;
    fixture
        .batch(Batch::new(
            "add pages",
            json!([
                {"type": "addPage", "id": "p2", "name": "Mobile"},
                {"type": "addPage", "id": "p3", "name": "Archive", "index": 1}
            ]),
        ))
        .batch(Batch::new(
            "rename, move and colour pages",
            json!([
                {"type": "renamePage", "page": "p2", "name": "Phone"},
                {"type": "movePage", "page": "p3", "to": 0},
                {"type": "setPageBackground", "page": "p1", "color": "#f5f5f5"}
            ]),
        ))
        .batch(Batch::new(
            "add a picture from the asset store",
            json!([
                {"type": "addAsset", "id": a1, "name": "logo.png", "mime": "image/png", "bytes": {"asset": png}}
            ]),
        ))
        .batch(Batch::new(
            "add frames of HTML",
            json!([
                {"type": "addFrame", "id": "f1", "page": "p1", "name": "Hero", "x": 0, "y": 0, "width": 800, "height": 600, "html": HERO.replace("{a1}", a1)},
                {"type": "addFrame", "id": "f2", "page": "p2", "name": "Card", "x": 10, "y": 20, "width": 320, "height": 480, "html": "<!doctype html><html><body><h2>Card</h2></body></html>"},
                {"type": "addFrame", "id": "f3", "page": "p1", "name": "Footer", "x": 0, "y": 700, "width": 800, "height": 120, "html": "<!doctype html><html><body><footer>Fine print</footer></body></html>"}
            ]),
        ))
        .batch(Batch::new(
            "update, restack and place frames",
            json!([
                {"type": "updateFrame", "frame": "f1", "name": "Landing", "x": 40, "y": 50, "width": 900, "rotation": 5},
                {"type": "updateFrame", "frame": "f3", "hidden": true},
                {"type": "restackFrames", "frames": ["f1"], "move": "front"},
                {"type": "placeFrames", "frames": ["f3"], "index": 0}
            ]),
        ))
        .batch(Batch::new(
            "move a frame to another page",
            json!([{"type": "moveFramesToPage", "frames": ["f2"], "page": "p1", "x": 1000, "y": 0}]),
        ))
        .batch(Batch::new(
            "guides",
            json!([
                {"type": "addGuide", "id": "g1", "page": "p1", "axis": "vertical", "at": 100},
                {"type": "addGuide", "id": "g2", "page": "p1", "axis": "horizontal", "at": 40},
                {"type": "moveGuide", "guide": "g1", "at": 120}
            ]),
        ))
}

/// Element trees: text, attributes, styles, new elements, anchors on them, moves and removals.
fn elements(fixture: Fixture) -> Fixture {
    fixture
        .batch(Batch::new(
            "edit elements: text, attributes, classes and styles",
            json!([
                {"type": "setText", "frame": "f1", "element": "e5", "index": 0, "text": "Hello there"},
                {"type": "setAttribute", "frame": "f1", "element": "e6", "name": "title", "value": "Intro"},
                {"type": "setClass", "frame": "f1", "element": "e4", "add": ["hero", "wide"]},
                {"type": "setStyle", "frame": "f1", "element": "e6", "styles": {"color": "red", "margin-top": "8px"}}
            ]),
        ))
        .batch(
            Batch::new(
                "insert elements, their ids from the change",
                json!([
                    {"type": "insertElements", "frame": "f1", "to": {"element": "e4", "place": "last"}, "html": "<aside><p>Aside</p></aside>"},
                    {"type": "insertElements", "frame": "f2", "to": {"element": "e3", "place": "first"}, "html": "<nav>Menu</nav>"}
                ]),
            )
            .ids_from_change(),
        )
        .batch(Batch::new(
            "anchors on elements",
            json!([
                {"type": "addAnchor", "id": "anc-title", "frame": "f1", "element": "e5", "name": "Title"},
                {"type": "addAnchor", "id": "anc-list", "frame": "f1", "element": "e7"},
                {"type": "addAnchor", "id": "anc-logo", "frame": "f1", "element": "e10", "name": "Logo"},
                {"type": "addAnchor", "id": "anc-two", "frame": "f1", "element": "e9"}
            ]),
        ))
        .batch(Batch::new(
            "rename an anchor",
            json!([{"type": "renameAnchor", "anchor": "anc-list", "name": "Items"}]),
        ))
        .batch(Batch::new(
            "move, wrap, hide and remove elements",
            json!([
                {"type": "moveElements", "frame": "f1", "elements": ["e6"], "to": {"element": "e5", "place": "before"}},
                {"type": "wrapElements", "frame": "f1", "elements": ["e7"], "tag": "div", "attributes": {"class": "list"}},
                {"type": "setHidden", "frame": "f1", "elements": ["e8"], "hidden": true},
                {"type": "removeElements", "frame": "f1", "elements": ["e9"]}
            ]),
        ))
        .batch(Batch::new(
            "replace text",
            json!([{"type": "replaceText", "frame": "f1", "find": "Body", "replace": "Main"}]),
        ))
}

/// Tokens, comments, components, prototypes, copies, versions and a stream, then deletions and
/// what links to the canvas give.
fn design_and_history(fixture: Fixture, a1: &str) -> Fixture {
    fixture
        .batch(Batch::new(
            "tokens and themes",
            json!([
                {"type": "createToken", "id": "t1", "name": "brand", "kind": "color", "value": "#2743ee"},
                {"type": "createToken", "id": "t2", "name": "gap", "kind": "spacing", "value": "8px"},
                {"type": "createTheme", "id": "th-dark", "name": "dark"},
                {"type": "setToken", "token": "t1", "themes": {"th-dark": "#8899ff"}}
            ]),
        ))
        .batch(Batch::new(
            "rename a token",
            json!([{"type": "setToken", "token": "t1", "name": "primary"}]),
        ))
        .batch(
            Batch::new(
                "comments, dated by the change",
                json!([
                    {"type": "addComment", "id": "c1", "anchor": {"kind": "page", "page": "p1", "x": 10, "y": 20}, "text": "Nice"},
                    {"type": "replyComment", "comment": "c1", "id": "c1r1", "text": "Thanks"},
                    {"type": "addComment", "id": "c2", "anchor": {"kind": "frame", "frame": "f1", "x": 5, "y": 5}, "text": "Check the colours"}
                ]),
            )
            .reads_time(),
        )
        .batch(Batch::new(
            "edit, resolve and delete comments",
            json!([
                {"type": "editComment", "comment": "c1r1", "text": "Thanks a lot"},
                {"type": "resolveThread", "comment": "c1", "resolved": true},
                {"type": "deleteComment", "comment": "c2"}
            ]),
        ))
        .batch(Batch::new(
            "a component from an element",
            json!([
                {"type": "createComponent", "id": "btn", "name": "Intro", "from": {"frame": "f1", "element": "e6"}},
                {"type": "updateComponent", "component": "btn", "name": "Intro text"}
            ]),
        ))
        .batch(Batch::new(
            "a flow start and a connection",
            json!([
                {"type": "setFlowStart", "page": "p1", "frame": "f1"},
                {"type": "connect", "frame": "f1", "element": "e5", "target": "f3", "id": "i1"}
            ]),
        ))
        .batch(Batch::new(
            "rename the asset",
            json!([{"type": "renameAsset", "asset": a1, "name": "brand-logo.png"}]),
        ))
        .batch(Batch::new(
            "duplicate a page with its frames and guides",
            json!([
                {"type": "duplicatePage", "page": "p1", "id": "p4", "name": "Landing copy",
                 "frames": {"f1": "f1c", "f2": "f2c", "f3": "f3c"}, "guides": {"g1": "g1c", "g2": "g2c"}}
            ]),
        ))
        .batch(Batch::new(
            "save a version, then replace a frame's whole source",
            json!([
                {"type": "saveVersion", "frame": "f2c", "label": "Before the redesign"},
                {"type": "setDocument", "frame": "f2c", "html": "<!doctype html><html><body><main><h1>Redesign</h1></main></body></html>"}
            ]),
        ))
        // A stream is no part of the native file or a checkpoint (CANVAS-AGENT-016): it is
        // begun here and never ended, as `appendStream` and `endStream` cannot be applied to a
        // copy opened from a snapshot.
        .batch(
            Batch::new(
                "begin a stream, its elements' ids from the change",
                json!([{"type": "beginStream", "frame": "f1c", "chunk": "<!doctype html><html><body><h1>Streamed</h1><p>Line"}]),
            )
            .ids_from_change(),
        )
        .batch(Batch::new(
            "delete a frame, a guide and a page",
            json!([
                {"type": "deleteFrame", "frame": "f3c"},
                {"type": "removeGuide", "guide": "g2"},
                {"type": "deletePage", "page": "p3"}
            ]),
        ))
        .batch(Batch::new(
            "lock a frame",
            json!([{"type": "updateFrame", "frame": "f1c", "locked": true}]),
        ))
        .links(Links::Source {
            part: None,
            resolve: vec![
                LinkCase::anchor(None, "anc-title"),
                LinkCase::anchor(None, "anc-list"),
                LinkCase::anchor(None, "anc-logo"),
            ],
            missing: vec![
                // Its element was removed.
                LinkCase::anchor(None, "anc-two"),
                // A canvas's places are anchors: it has no addresses of its own.
                LinkCase::range(None, "A1:B2"),
            ],
        })
}
