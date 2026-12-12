//! The engine conformance suite (docs/vision.md, Phase 1) for the slides engine: apply and
//! reverse, snapshots and checkpoints, determinism and links, over a broad set of operations.

use serde_json::json;
use usual_base::LinkAddress;
use usual_base::conformance::{Batch, Fixture, LinkCase, Links, keep, run};
use usual_slides::Deck;

/// A 1 × 1 PNG.
const PNG: [u8; 67] = [
    0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0x00, 0x00, 0x00, 0x0D, 0x49, 0x48, 0x44, 0x52,
    0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x06, 0x00, 0x00, 0x00, 0x1F, 0x15, 0xC4,
    0x89, 0x00, 0x00, 0x00, 0x0D, 0x49, 0x44, 0x41, 0x54, 0x78, 0x9C, 0x63, 0x00, 0x01, 0x00, 0x00,
    0x05, 0x00, 0x01, 0x0D, 0x0A, 0x2D, 0xB4, 0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4E, 0x44, 0xAE,
    0x42, 0x60, 0x82,
];

#[test]
#[allow(clippy::too_many_lines)]
fn the_slides_engine_conforms() {
    let mut fixture = Fixture::new("slides")
        // Every applied change advances the deck's and an edited slide's revision (checked by
        // `ifRevision`), and records the slide's last edit's time and author: an undo is an edit
        // too, so these are not content the reverse gives back.
        .edit_metadata(&["revision", "updatedAt", "updatedBy"]);
    let picture = fixture.asset(&PNG);
    let mut other = PNG;
    // Another picture: the same PNG with another CRC byte is still read as a PNG by its header.
    other[66] = 0x83;
    let other = fixture.asset(&other);

    fixture = fixture
        // Slides.
        .batch(Batch::new(
            "add slides on layouts",
            json!([
                { "type": "addSlide", "id": "s2", "layout": "l2" },
                { "type": "addSlide", "id": "s3", "layout": "l6" },
                { "type": "addSlide", "id": "s4", "layout": "l2", "at": 1 },
            ]),
        ))
        .batch(Batch::new(
            "title text",
            json!([
                { "type": "insertText", "target": "s1-1", "at": 0, "text": "Quarterly review" },
                { "type": "insertText", "target": "s2-1", "at": 0, "text": "Agenda" },
                { "type": "insertText", "target": "s2-2", "at": 0, "text": "Results\nPlans\nQuestions" },
            ]),
        ))
        .batch(Batch::new(
            "hide and move slides",
            json!([
                { "type": "updateSlide", "slide": "s4", "set": { "hidden": true } },
                { "type": "moveSlides", "slides": ["s3"], "to": 1 },
            ]),
        ))
        .batch(Batch::new(
            "change a slide's layout",
            json!([{ "type": "setLayout", "slides": ["s2"], "layout": "l4" }]),
        ))
        .batch(Batch::new(
            "sections",
            json!([
                { "type": "addSection", "id": "intro", "name": "Intro", "at": 0 },
                { "type": "addSection", "id": "body", "name": "Body", "at": 2 },
                { "type": "renameSection", "section": "body", "name": "Main" },
            ]),
        ))
        // Shapes.
        .batch(Batch::new(
            "add shapes",
            json!([
                { "type": "addShape", "id": "r1", "on": "s3", "kind": "shape", "geometry": "rect", "x": 100, "y": 100, "width": 200, "height": 100, "text": "Box" },
                { "type": "addShape", "id": "r2", "on": "s3", "kind": "shape", "geometry": "ellipse", "x": 400, "y": 100, "width": 100, "height": 100, "fill": { "type": "solid", "color": "#2743ee" } },
                { "type": "addShape", "id": "tb", "on": "s3", "kind": "textBox", "x": 100, "y": 300, "width": 300, "height": 50, "text": "A note" },
            ]),
        ))
        .batch(Batch::new(
            "fill, line, box and rotation",
            json!([
                { "type": "updateShape", "shape": "r1", "set": { "fill": { "type": "solid", "color": "#ff0000" }, "line": { "width": 2, "dash": "dash", "tail": { "type": "triangle", "width": "lg", "length": "lg" } } } },
                { "type": "updateShape", "shape": "r2", "set": { "x": 420, "y": 120, "rotation": 30, "flipH": true } },
                { "type": "updateShapes", "shapes": ["r1", "tb"], "set": { "name": "Named" } },
            ]),
        ))
        .batch(Batch::new(
            "change geometry",
            json!([{ "type": "changeShape", "shape": "r1", "geometry": "roundRect", "adjust": { "adj": 25_000 } }]),
        ))
        .batch(Batch::new(
            "group and restack",
            json!([
                { "type": "group", "id": "g1", "shapes": ["r1", "r2"] },
                { "type": "restack", "shapes": ["g1"], "to": "back" },
            ]),
        ))
        .batch(Batch::new(
            "ungroup",
            json!([{ "type": "ungroup", "group": "g1" }]),
        ))
        .batch(Batch::new(
            "duplicate a shape",
            json!([{ "type": "duplicateShapes", "shapes": ["r2"], "ids": { "r2": "r3" }, "offset": { "x": 20, "y": 20 } }]),
        ))
        // Text.
        .batch(Batch::new(
            "text in paragraphs, formatted runs and bullets",
            json!([
                { "type": "setPlainText", "target": "r1", "text": "Hello\nWorld" },
                { "type": "formatText", "target": "r1", "from": 6, "to": 11, "set": { "bold": true, "size": 24, "color": "#336699" } },
                { "type": "formatParagraphs", "target": "r1", "from": 0, "to": 0, "set": { "align": "left", "bullet": { "type": "char", "char": "•" } } },
                { "type": "formatParagraphs", "target": "s2-2", "from": 0, "to": 23, "set": { "bullet": { "type": "number", "scheme": "arabicPeriod" } } },
                { "type": "setBodyProperties", "target": "r1", "set": { "anchor": "bottom", "columns": { "count": 2 } } },
            ]),
        ))
        .batch(Batch::new(
            "replace, delete and insert text",
            json!([
                { "type": "replaceText", "target": "r1", "from": 4, "to": 7, "text": "o, w" },
                { "type": "deleteText", "target": "s1-1", "from": 0, "to": 10 },
                { "type": "insertText", "target": "s1-1", "at": 0, "text": "Annual ", "properties": { "italic": true } },
                { "type": "changeCase", "target": "tb", "from": 0, "to": 6, "case": "upper" },
            ]),
        ))
        .batch(Batch::new(
            "a text link",
            json!([{ "type": "setLink", "target": "tb", "from": 0, "to": 1, "link": { "url": "https://example.com/" } }]),
        ))
        .batch(Batch::new(
            "speaker notes",
            json!([
                { "type": "insertText", "target": "s3:notes", "at": 0, "text": "Say hello" },
                { "type": "setPlainText", "target": "s1:notes", "text": "Welcome everyone" },
            ]),
        ))
        // Pictures.
        .batch(Batch::new(
            "a picture from the workbook's assets",
            json!([
                { "type": "addAsset", "id": "a1", "mime": "image/png", "bytes": { "asset": picture } },
                { "type": "addShape", "id": "p1", "on": "s3", "kind": "picture", "asset": "a1", "x": 600, "y": 300, "width": 200, "height": 100 },
            ]),
        ))
        .batch(Batch::new(
            "crop, style and swap a picture",
            json!([
                { "type": "updateShape", "shape": "p1", "set": { "crop": { "left": 0.1, "right": 0.1 }, "altText": { "description": "A dot" } } },
                { "type": "setPictureStyle", "shape": "p1", "style": 3 },
                { "type": "addAsset", "id": "a2", "mime": "image/png", "bytes": { "asset": other } },
                { "type": "changePicture", "shape": "p1", "asset": "a2" },
            ]),
        ))
        // Tables.
        .batch(Batch::new(
            "a table",
            json!([
                { "type": "addShape", "id": "t1", "on": "s4", "kind": "table", "rows": [{ "id": "tr1" }, { "id": "tr2" }], "columns": [{ "id": "tc1" }, { "id": "tc2" }, { "id": "tc3" }] },
                { "type": "insertText", "target": "t1:tr2:tc3", "at": 0, "text": "Cell" },
            ]),
        ))
        .batch(Batch::new(
            "table rows, columns, merges and cells",
            json!([
                { "type": "insertRows", "table": "t1", "at": 1, "rows": [{ "id": "tr9" }] },
                { "type": "insertColumns", "table": "t1", "at": 3, "columns": [{ "id": "tc9", "width": 80 }] },
                { "type": "setColumnWidth", "table": "t1", "column": "tc1", "width": 150 },
                { "type": "setRowHeight", "table": "t1", "row": "tr1", "height": 60 },
                { "type": "mergeCells", "table": "t1", "from": "tr1:tc1", "to": "tr9:tc2" },
                { "type": "updateCells", "cells": ["t1:tr1:tc1"], "set": { "fill": { "type": "solid", "color": { "scheme": "accent2" } } } },
            ]),
        ))
        .batch(Batch::new(
            "split a cell, delete a row and a column",
            json!([
                { "type": "splitCell", "cell": "t1:tr1:tc1" },
                { "type": "deleteRows", "table": "t1", "rows": ["tr9"] },
                { "type": "deleteColumns", "table": "t1", "columns": ["tc9"] },
            ]),
        ))
        // Motion and design.
        .batch(Batch::new(
            "transitions and animations",
            json!([
                { "type": "setTransition", "slides": "all", "transition": { "effect": "push", "options": { "direction": "up" }, "duration": 800 } },
                { "type": "addEffect", "id": "e1", "shape": "r1", "class": "entrance", "preset": "fade" },
                { "type": "addEffect", "id": "e2", "shape": "r2", "class": "entrance", "preset": "flyIn", "direction": "fromLeft", "start": "afterPrevious" },
                { "type": "moveEffect", "effect": "e2", "to": 0 },
            ]),
        ))
        .batch(Batch::new(
            "a background",
            json!([{ "type": "setBackground", "targets": ["s3"], "fill": { "type": "solid", "color": "#eeeeee" } }]),
        ))
        // Comments: a thread's date is the change's time.
        .batch(
            Batch::new(
                "comments",
                json!([
                    { "type": "addComment", "id": "c1", "slide": "s3", "text": "Looks good" },
                    { "type": "addComment", "id": "c2", "slide": "s3", "shape": "tb", "text": "Check this" },
                ]),
            )
            .reads_time(),
        )
        .batch(
            Batch::new(
                "reply, edit and resolve a comment",
                json!([
                    { "type": "replyComment", "comment": "c1", "id": "c1r", "text": "Thanks" },
                    { "type": "editComment", "comment": "c2", "text": "Check this again" },
                    { "type": "resolveComment", "comment": "c1", "resolved": true },
                ]),
            )
            .reads_time(),
        )
        .batch(Batch::new(
            "delete a comment",
            json!([{ "type": "deleteComment", "comment": "c2" }]),
        ))
        // A date field shows the change's date.
        .batch(
            Batch::new(
                "header and footer with today's date",
                json!([{ "type": "setHeaderFooter", "slides": "all", "date": { "show": true }, "slideNumber": { "show": true }, "footer": { "show": true, "text": "Confidential" } }]),
            )
            .reads_time(),
        )
        // Duplicating, deleting.
        .batch(Batch::new(
            "duplicate a slide",
            json!([{ "type": "duplicateSlides", "slides": ["s3"], "ids": { "s3": "s7", "s3-1": "s7-1", "r1": "r7", "r2": "r8", "r3": "r9", "tb": "tb7", "p1": "p7", "s3-8": "s7-8", "s3-9": "s7-9", "s3-10": "s7-10" } }]),
        ))
        .batch(Batch::new(
            "delete shapes and slides",
            json!([
                { "type": "deleteShapes", "shapes": ["r3"] },
                { "type": "deleteSlides", "slides": ["s4"] },
                { "type": "deleteSection", "section": "intro", "slides": "keep" },
            ]),
        ))
        .links(Links::NotSource(vec![
            LinkCase::anchor(None, "s1-1"),
            LinkCase::range(None, "A1"),
            LinkCase {
                part: Some("s1".to_owned()),
                at: LinkAddress::Anchor {
                    anchor: "r1".to_owned(),
                },
            },
        ]));
    keep(&fixture, "slides");
    run::<Deck>(&fixture);
}
