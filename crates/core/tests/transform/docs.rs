//! A document's edits moved past one another (DOCS-MODEL-007): every pair, on places that
//! overlap and that do not, ends the document the same in either order, and undo moved past
//! another's edit undoes only its own.

use serde_json::{Value as Json, json};
use usual_core::{Op, Workbook};

use super::op;

const DOC: &str = "doc-1";

/// A document of five paragraphs: a heading (whose next style is Normal), text in three runs
/// with a character of two code units, a quote, an empty list paragraph and a numbered one.
fn base() -> Workbook {
    let mut book = Workbook::new();
    book.apply(op(
        json!({ "type": "addTab", "id": DOC, "name": "Memo", "kind": "doc" }),
    ))
    .unwrap();
    book.apply(op(json!({ "type": "setDoc", "sheet": DOC, "paragraphs": [
        { "id": "h", "style": "Heading 1", "runs": [{ "text": "Plan" }] },
        { "id": "a", "style": "Normal", "align": "center", "runs": [
            { "text": "One " }, { "text": "two", "bold": true, "color": "#C00000" },
            { "text": " 😀x" }
        ] },
        { "id": "b", "style": "Quote", "runs": [{ "text": "Three four", "italic": false }] },
        { "id": "c", "style": "Normal", "list": { "kind": "bullet", "level": 0 }, "runs": [] },
        { "id": "d", "style": "Normal", "list": { "kind": "number", "level": 0 },
            "runs": [{ "text": "End" }] }
    ] })))
    .unwrap();
    book
}

fn edit(value: Json) -> Op {
    let mut value = value;
    value["sheet"] = json!(DOC);
    op(value)
}

/// Edits of every kind, each valid on [`base`], at places that are the same, that overlap and
/// that do not. Paragraph IDs they make are all different.
fn samples() -> Vec<Op> {
    [
        // Text typed: at a paragraph's start, between runs, after the character of two code
        // units, at its end, in an empty paragraph; with marks and without.
        json!({ "type": "insertText", "paragraph": "a", "at": 0, "text": "X" }),
        json!({ "type": "insertText", "paragraph": "a", "at": 4, "text": "Y" }),
        json!({ "type": "insertText", "paragraph": "a", "at": 4, "text": "Z",
            "marks": { "italic": true } }),
        json!({ "type": "insertText", "paragraph": "a", "at": 7, "text": "Q" }),
        json!({ "type": "insertText", "paragraph": "a", "at": 10, "text": "R" }),
        json!({ "type": "insertText", "paragraph": "a", "at": 11, "text": "W" }),
        json!({ "type": "insertText", "paragraph": "h", "at": 4, "text": "!" }),
        json!({ "type": "insertText", "paragraph": "c", "at": 0, "text": "c" }),
        json!({ "type": "insertText", "paragraph": "b", "at": 5, "text": "-" }),
        // Text taken out: overlapping, inside one another, at an end.
        json!({ "type": "deleteText", "paragraph": "a", "from": 2, "to": 6 }),
        json!({ "type": "deleteText", "paragraph": "a", "from": 4, "to": 10 }),
        json!({ "type": "deleteText", "paragraph": "a", "from": 5, "to": 7 }),
        json!({ "type": "deleteText", "paragraph": "a", "from": 7, "to": 11 }),
        json!({ "type": "deleteText", "paragraph": "h", "from": 0, "to": 4 }),
        json!({ "type": "deleteText", "paragraph": "b", "from": 0, "to": 6 }),
        // Formats, overlapping one another and the text taken out.
        json!({ "type": "formatText", "paragraph": "a", "from": 0, "to": 7,
            "marks": { "bold": null, "size": 14 } }),
        json!({ "type": "formatText", "paragraph": "a", "from": 4, "to": 11,
            "marks": { "bold": true, "italic": true } }),
        json!({ "type": "formatText", "paragraph": "b", "from": 2, "to": 8,
            "marks": { "underline": true } }),
        // Splits: inside the text, between runs, at a start and at an end (of a heading too).
        json!({ "type": "splitParagraph", "paragraph": "a", "at": 4, "id": "s1" }),
        json!({ "type": "splitParagraph", "paragraph": "a", "at": 4, "id": "s6" }),
        json!({ "type": "splitParagraph", "paragraph": "a", "at": 6, "id": "s2" }),
        json!({ "type": "splitParagraph", "paragraph": "a", "at": 11, "id": "s3" }),
        json!({ "type": "splitParagraph", "paragraph": "a", "at": 0, "id": "s4" }),
        json!({ "type": "splitParagraph", "paragraph": "h", "at": 4, "id": "s5" }),
        json!({ "type": "splitParagraph", "paragraph": "h", "at": 2, "id": "s7" }),
        json!({ "type": "splitParagraph", "paragraph": "b", "at": 10, "id": "s8" }),
        // Joins of each pair.
        json!({ "type": "joinParagraphs", "paragraph": "h" }),
        json!({ "type": "joinParagraphs", "paragraph": "a" }),
        json!({ "type": "joinParagraphs", "paragraph": "b" }),
        json!({ "type": "joinParagraphs", "paragraph": "c" }),
        // What paragraphs set.
        json!({ "type": "setParagraph", "paragraph": "a", "style": "Heading 2" }),
        json!({ "type": "setParagraph", "paragraph": "a",
            "settings": { "align": "right", "spaceAfter": 4 } }),
        json!({ "type": "setParagraph", "paragraph": "a", "style": "Quote",
            "settings": { "align": null, "list": { "kind": "number", "level": 1 } } }),
        json!({ "type": "setParagraph", "paragraph": "h", "style": "Title" }),
        json!({ "type": "setParagraph", "paragraph": "b", "settings": { "indentFirst": -18 } }),
        // Paragraphs put in: first, after one, after the last, two at one place.
        json!({ "type": "insertParagraphs", "after": null, "paragraphs": [
            { "id": "n1", "style": "Title", "runs": [{ "text": "Top" }] }
        ] }),
        json!({ "type": "insertParagraphs", "after": "a", "paragraphs": [
            { "id": "n2", "style": "Normal", "runs": [{ "text": "New" }] },
            { "id": "n3", "style": "Normal", "runs": [] }
        ] }),
        json!({ "type": "insertParagraphs", "after": "a", "paragraphs": [
            { "id": "n4", "style": "Heading 3", "runs": [{ "text": "Also" }] }
        ] }),
        json!({ "type": "insertParagraphs", "after": "h", "paragraphs": [
            { "id": "n5", "style": "Normal", "runs": [{ "text": "Under" }] }
        ] }),
        json!({ "type": "insertParagraphs", "after": "d", "paragraphs": [
            { "id": "n6", "style": "Normal", "runs": [{ "text": "Last" }] }
        ] }),
        // Paragraphs taken out: one, some, two that take out the rest between them.
        json!({ "type": "removeParagraphs", "paragraphs": ["a"] }),
        json!({ "type": "removeParagraphs", "paragraphs": ["b", "c"] }),
        json!({ "type": "removeParagraphs", "paragraphs": ["h"] }),
        json!({ "type": "removeParagraphs", "paragraphs": ["h", "a"] }),
        json!({ "type": "removeParagraphs", "paragraphs": ["b", "c", "d"] }),
        json!({ "type": "removeParagraphs", "paragraphs": ["a", "b", "c", "d"] }),
        // Written whole: text of one rewritten, one left out, one new.
        json!({ "type": "setDoc", "paragraphs": [
            { "id": "h", "style": "Heading 1", "runs": [{ "text": "Plan" }] },
            { "id": "a", "style": "Normal", "runs": [{ "text": "One TWO 😀x" }] },
            { "id": "x1", "style": "Normal", "runs": [{ "text": "Written" }] },
            { "id": "c", "style": "Normal", "runs": [] },
            { "id": "d", "style": "Normal", "runs": [{ "text": "End" }] }
        ] }),
        json!({ "type": "setDoc", "paragraphs": [
            { "id": "x2", "style": "Normal", "runs": [{ "text": "All new" }] }
        ] }),
    ]
    .into_iter()
    .map(edit)
    .collect()
}

/// The document as the app reads it.
fn document(book: &Workbook) -> Json {
    serde_json::to_value(book.doc(DOC).unwrap()).unwrap()
}

fn applied(book: &Workbook, ops: &[Op]) -> Result<Workbook, String> {
    let mut book = book.clone();
    for op in ops {
        book.apply(op.clone()).map_err(|e| format!("{e}: {op:?}"))?;
    }
    Ok(book)
}

/// `later` and `earlier`, lists made on `book`, moved past each other: `later` as it is applied
/// after `earlier`, and `earlier` as it is applied after `later`. Each operation is moved in the
/// workbook it was made on.
fn cross(book: &Workbook, later: &[Op], earlier: &[Op]) -> (Vec<Op>, Vec<Op>) {
    match (later, earlier) {
        ([], _) | (_, []) => (later.to_vec(), earlier.to_vec()),
        ([one], [past]) => (
            book.transform_ordered(one, past, true),
            book.transform_ordered(past, one, false),
        ),
        ([first, rest @ ..], _) if !rest.is_empty() => {
            let (first_moved, past) = cross(book, std::slice::from_ref(first), earlier);
            let next = applied(book, std::slice::from_ref(first)).unwrap();
            let (rest_moved, past) = cross(&next, rest, &past);
            ([first_moved, rest_moved].concat(), past)
        }
        (_, [first, rest @ ..]) => {
            let (moved, first_moved) = cross(book, later, std::slice::from_ref(first));
            let next = applied(book, std::slice::from_ref(first)).unwrap();
            let (moved, rest_moved) = cross(&next, &moved, rest);
            (moved, [first_moved, rest_moved].concat())
        }
    }
}

/// Where `later`, placed after `earlier`, both made on `book`, does not end the document the
/// same in both orders, or is not taken: why.
fn diverges(book: &Workbook, later: &[Op], earlier: &[Op]) -> Option<String> {
    let (later_moved, earlier_moved) = cross(book, later, earlier);
    let one = applied(book, &[earlier, &later_moved].concat());
    let two = applied(book, &[later, &earlier_moved].concat());
    let said = || {
        format!(
            "  later:   {later:?}\n  earlier: {earlier:?}\n  later moved:   {later_moved:?}\n  earlier moved: {earlier_moved:?}"
        )
    };
    match (one, two) {
        (Ok(one), Ok(two)) => {
            let (one, two) = (document(&one), document(&two));
            (one != two).then(|| format!("{}\n  one: {one}\n  two: {two}", said()))
        }
        (Err(e), _) | (_, Err(e)) => Some(format!("{}\n  refused: {e}", said())),
    }
}

#[test]
fn every_sample_is_valid_on_the_document() {
    let book = base();
    for sample in samples() {
        applied(&book, &[sample]).unwrap();
    }
}

/// Every pair of edits made at the same time, in either order: the document ends the same,
/// whichever is applied first and the other moved past it.
#[test]
fn every_pair_of_edits_ends_the_document_the_same_in_either_order() {
    let book = base();
    let samples = samples();
    let mut differ = Vec::new();
    for (i, later) in samples.iter().enumerate() {
        for (j, earlier) in samples.iter().enumerate() {
            if i == j {
                continue;
            }
            if let Some(why) = diverges(
                &book,
                std::slice::from_ref(later),
                std::slice::from_ref(earlier),
            ) {
                differ.push(why);
            }
        }
    }
    assert!(
        differ.is_empty(),
        "{} of {} differ:\n{}",
        differ.len(),
        samples.len() * (samples.len() - 1),
        differ.join("\n\n")
    );
}

/// The same edit made twice at the same time ends the document as once, but for text typed
/// twice, which is kept twice.
#[test]
fn an_edit_made_twice_at_once_is_made_once() {
    let book = base();
    for sample in samples() {
        let (moved, _) = cross(
            &book,
            std::slice::from_ref(&sample),
            std::slice::from_ref(&sample),
        );
        let once = applied(&book, std::slice::from_ref(&sample)).unwrap();
        match &sample {
            Op::InsertText { .. } | Op::SplitParagraph { .. } | Op::InsertParagraphs { .. } => {}
            _ => {
                let twice = applied(&once, &moved).unwrap_or_else(|e| panic!("{e}"));
                assert_eq!(document(&twice), document(&once), "{sample:?}: {moved:?}");
            }
        }
    }
}

/// Undo, moved past another's edit made after it: it ends the document as if the edit undone
/// had not been made, and the other's had. Its reverse and the other's edit, both made on the
/// document after the edit, end it the same in either order.
#[test]
fn undo_moved_past_another_edit_undoes_only_its_own() {
    let book = base();
    let samples = samples();
    let mut differ = Vec::new();
    let mut compared = 0;
    for mine in &samples {
        let mut after = book.clone();
        let reverse = after.apply_with_reverse(mine.clone()).unwrap().reverse;
        for theirs in &samples {
            if applied(&after, std::slice::from_ref(theirs)).is_err() {
                continue;
            }
            compared += 1;
            if let Some(why) = diverges(&after, &reverse, std::slice::from_ref(theirs)) {
                differ.push(format!("  mine: {mine:?}\n{why}"));
            }
        }
    }
    assert!(
        differ.is_empty(),
        "{} of {compared} differ:\n{}",
        differ.len(),
        differ.join("\n\n")
    );
    assert!(compared > 1000, "only {compared} compared");
}

#[test]
fn undo_after_another_typed_in_the_paragraph_takes_out_only_what_it_typed() {
    let mut book = base();
    let typed = book
        .apply_with_reverse(edit(
            json!({ "type": "insertText", "paragraph": "b", "at": 5, "text": " and" }),
        ))
        .unwrap();
    // Another types before it, and inside it.
    let theirs = [
        edit(json!({ "type": "insertText", "paragraph": "b", "at": 0, "text": "So: " })),
        edit(json!({ "type": "insertText", "paragraph": "b", "at": 11, "text": "~" })),
    ];
    let (undo, _) = cross(&book, &typed.reverse, &theirs);
    let done = applied(&book, &[&theirs[..], &undo].concat()).unwrap();
    assert_eq!(
        document(&done)["blocks"][2]["runs"],
        json!([{ "text": "So: Three~ four", "italic": false }])
    );
}

/// A document of paragraphs `p1`, `p2`… of these texts, all Normal.
fn of(texts: &[&str]) -> Workbook {
    let mut book = base();
    let paragraphs: Vec<Json> = texts
        .iter()
        .enumerate()
        .map(|(i, text)| {
            let runs = if text.is_empty() {
                json!([])
            } else {
                json!([{ "text": text }])
            };
            json!({ "id": format!("p{}", i + 1), "style": "Normal", "runs": runs })
        })
        .collect();
    book.apply(edit(json!({ "type": "setDoc", "paragraphs": paragraphs })))
        .unwrap();
    book
}

/// Each paragraph's ID and text after `earlier` and `later` made at the same time, `later`
/// placed after: the same in either order.
fn after_both(book: &Workbook, later: Json, earlier: Json) -> Vec<(String, String)> {
    let (later, earlier) = (edit(later), edit(earlier));
    if let Some(why) = diverges(
        book,
        std::slice::from_ref(&later),
        std::slice::from_ref(&earlier),
    ) {
        panic!("{why}");
    }
    let (moved, _) = cross(
        book,
        std::slice::from_ref(&later),
        std::slice::from_ref(&earlier),
    );
    let done = applied(book, &[&[earlier][..], &moved].concat()).unwrap();
    done.doc(DOC)
        .unwrap()
        .paragraphs()
        .map(|p| {
            (
                p.id.clone(),
                p.runs.iter().map(|r| r.text.as_str()).collect(),
            )
        })
        .collect()
}

fn shown(paragraphs: &[(&str, &str)]) -> Vec<(String, String)> {
    paragraphs
        .iter()
        .map(|(id, text)| ((*id).to_owned(), (*text).to_owned()))
        .collect()
}

#[test]
fn text_put_in_at_once_is_all_kept_the_one_placed_first_before() {
    let book = of(&["abcdefg"]);
    let typed = |at: u32, text: &str| json!({ "type": "insertText", "paragraph": "p1", "at": at, "text": text });
    assert_eq!(
        after_both(&book, typed(1, "Y"), typed(1, "X")),
        shown(&[("p1", "aXYbcdefg")])
    );
    assert_eq!(
        after_both(&book, typed(1, "X"), typed(1, "Y")),
        shown(&[("p1", "aYXbcdefg")])
    );
    assert_eq!(
        after_both(&book, typed(5, "Y"), typed(1, "X")),
        shown(&[("p1", "aXbcdeYfg")])
    );
}

#[test]
fn text_taken_out_and_put_in_at_once() {
    let book = of(&["abcdefg"]);
    let cut = |from: u32, to: u32| json!({ "type": "deleteText", "paragraph": "p1", "from": from, "to": to });
    let typed = json!({ "type": "insertText", "paragraph": "p1", "at": 3, "text": "Z" });
    // Put inside what another took out, it stays where that was.
    assert_eq!(
        after_both(&book, typed.clone(), cut(1, 5)),
        shown(&[("p1", "aZfg")])
    );
    assert_eq!(
        after_both(&book, cut(1, 5), typed),
        shown(&[("p1", "aZfg")])
    );
    // Taken out by both, it is taken out once.
    assert_eq!(
        after_both(&book, cut(2, 6), cut(1, 4)),
        shown(&[("p1", "ag")])
    );
    // A format on text another took out is made on what is left of it.
    let bold = json!({ "type": "formatText", "paragraph": "p1", "from": 2, "to": 6,
        "marks": { "bold": true } });
    let (moved, _) = cross(&book, &[edit(bold)], &[edit(cut(4, 7))]);
    let done = applied(&book, &[&[edit(cut(4, 7))][..], &moved].concat()).unwrap();
    assert_eq!(
        document(&done)["blocks"][0]["runs"],
        json!([{ "text": "ab" }, { "text": "cd", "bold": true }])
    );
}

#[test]
fn past_a_split_what_was_after_it_is_in_the_new_paragraph() {
    let book = of(&["abcdefg"]);
    let split = json!({ "type": "splitParagraph", "paragraph": "p1", "at": 3, "id": "n" });
    let typed = |at: u32| json!({ "type": "insertText", "paragraph": "p1", "at": at, "text": "Z" });
    let after = shown(&[("p1", "abc"), ("n", "deZfg")]);
    assert_eq!(after_both(&book, typed(5), split.clone()), after);
    // At its offset: in the new paragraph, at its start, whichever is placed first.
    let at_start = shown(&[("p1", "abc"), ("n", "Zdefg")]);
    assert_eq!(after_both(&book, typed(3), split.clone()), at_start);
    assert_eq!(after_both(&book, split.clone(), typed(3)), at_start);
    // Taken out across it: out of both.
    let cut = json!({ "type": "deleteText", "paragraph": "p1", "from": 1, "to": 5 });
    let cut_out = shown(&[("p1", "a"), ("n", "fg")]);
    assert_eq!(after_both(&book, cut.clone(), split.clone()), cut_out);
    assert_eq!(after_both(&book, split, cut), cut_out);
}

#[test]
fn past_a_join_what_was_in_the_second_is_in_the_first() {
    let book = of(&["abc", "defg", "h"]);
    let join = json!({ "type": "joinParagraphs", "paragraph": "p1" });
    let typed = json!({ "type": "insertText", "paragraph": "p2", "at": 2, "text": "Z" });
    let joined = shown(&[("p1", "abcdeZfg"), ("p3", "h")]);
    assert_eq!(after_both(&book, typed.clone(), join.clone()), joined);
    assert_eq!(after_both(&book, join.clone(), typed), joined);
    // Paragraphs put between the two: the second's text still goes to the end of the first.
    let put = json!({ "type": "insertParagraphs", "after": "p1", "paragraphs": [
        { "id": "n", "style": "Normal", "runs": [{ "text": "New" }] }
    ] });
    let joined = shown(&[("p1", "abcdefg"), ("n", "New"), ("p3", "h")]);
    assert_eq!(after_both(&book, join.clone(), put.clone()), joined);
    assert_eq!(after_both(&book, put, join), joined);
}

#[test]
fn past_a_paragraph_taken_out_its_edits_go_and_those_put_after_it_go_where_it_was() {
    let book = of(&["abc", "def", "ghi"]);
    let gone = json!({ "type": "removeParagraphs", "paragraphs": ["p2"] });
    let typed = json!({ "type": "insertText", "paragraph": "p2", "at": 1, "text": "Z" });
    let left = shown(&[("p1", "abc"), ("p3", "ghi")]);
    assert_eq!(after_both(&book, typed.clone(), gone.clone()), left);
    assert_eq!(after_both(&book, gone.clone(), typed), left);
    let put = json!({ "type": "insertParagraphs", "after": "p2", "paragraphs": [
        { "id": "n", "style": "Normal", "runs": [{ "text": "New" }] }
    ] });
    let put_in = shown(&[("p1", "abc"), ("n", "New"), ("p3", "ghi")]);
    assert_eq!(after_both(&book, put.clone(), gone.clone()), put_in);
    assert_eq!(after_both(&book, gone, put), put_in);
    // Two that take out every paragraph between them leave one, empty, with the first's ID.
    let first = json!({ "type": "removeParagraphs", "paragraphs": ["p1", "p2"] });
    let last = json!({ "type": "removeParagraphs", "paragraphs": ["p2", "p3"] });
    assert_eq!(after_both(&book, first, last), shown(&[("p1", "")]));
}

#[test]
fn a_document_written_whole_keeps_an_edit_made_at_the_same_time() {
    let book = of(&["Hello world", "Second", "Third"]);
    let written = json!({ "type": "setDoc", "paragraphs": [
        { "id": "p1", "style": "Normal", "runs": [{ "text": "Hello there world" }] },
        { "id": "p3", "style": "Normal", "runs": [{ "text": "Third" }] },
        { "id": "w", "style": "Normal", "runs": [{ "text": "Written" }] }
    ] });
    // Typed at the end of a paragraph it keeps, rewritten before that: made in it there.
    let typed = json!({ "type": "insertText", "paragraph": "p1", "at": 11, "text": "!" });
    let kept = shown(&[
        ("p1", "Hello there world!"),
        ("p3", "Third"),
        ("w", "Written"),
    ]);
    assert_eq!(after_both(&book, written.clone(), typed.clone()), kept);
    assert_eq!(after_both(&book, typed, written.clone()), kept);
    // On a paragraph it leaves out: dropped.
    let typed = json!({ "type": "insertText", "paragraph": "p2", "at": 0, "text": "!" });
    let left = shown(&[
        ("p1", "Hello there world"),
        ("p3", "Third"),
        ("w", "Written"),
    ]);
    assert_eq!(after_both(&book, written.clone(), typed.clone()), left);
    assert_eq!(after_both(&book, typed, written.clone()), left);
    // Of two written whole, the one placed later.
    let other = json!({ "type": "setDoc", "paragraphs": [
        { "id": "o", "style": "Normal", "runs": [{ "text": "Other" }] }
    ] });
    assert_eq!(
        after_both(&book, other.clone(), written.clone()),
        shown(&[("o", "Other")])
    );
    assert_eq!(after_both(&book, written, other), left);
}

/// Past its tab removed, or taken away by an undo, an edit to a document is dropped; an undo
/// that takes the tab away still does past an edit to it.
#[test]
fn an_edit_to_a_document_whose_tab_goes_is_dropped() {
    let mut book = base();
    let added = book
        .apply_with_reverse(op(
            json!({ "type": "addTab", "id": "doc-2", "name": "Other", "kind": "doc" }),
        ))
        .unwrap();
    let typed = op(
        json!({ "type": "insertText", "sheet": "doc-2", "paragraph": "p1", "at": 0, "text": "x" }),
    );
    let removed = op(json!({ "type": "removeSheet", "sheet": "doc-2" }));
    assert!(book.transform(&typed, &removed).is_empty());
    let [restore] = added.reverse.as_slice() else {
        panic!("{:?}", added.reverse);
    };
    assert!(book.transform(&typed, restore).is_empty());
    let moved = book.transform(restore, &typed);
    let done = applied(&book, &[&[typed][..], &moved].concat()).unwrap();
    assert!(done.sheets().iter().all(|s| s.id != "doc-2"));
    // An edit to another document is applied as it is.
    let other = edit(json!({ "type": "insertText", "paragraph": "a", "at": 0, "text": "x" }));
    assert_eq!(
        book.transform(&other, restore),
        std::slice::from_ref(&other)
    );
    assert_eq!(book.transform(&other, &removed), [other]);
}

#[test]
fn reviewing_disjoint_runs_and_breaks_converges_with_each_document_edit() {
    let mut book = base();
    let mark = json!({"id":"one","author":"Ana","time":100});
    for mark_op in [
        json!({"type":"formatText","paragraph":"a","from":2,"to":6,"marks":{"deleted":mark}}),
        json!({"type":"formatText","paragraph":"a","from":7,"to":10,"marks":{"inserted":mark}}),
        json!({"type":"setParagraph","paragraph":"a","settings":{"joined":mark}}),
        json!({"type":"setParagraph","paragraph":"c","settings":{"inserted":mark}}),
    ] {
        book.apply(edit(mark_op)).unwrap();
    }
    for kind in ["acceptSuggestions", "rejectSuggestions"] {
        let review = edit(json!({"type":kind}));
        let mut edits = samples();
        edits.push(edit(json!({"type":"rejectSuggestions","ids":["one"]})));
        for other in &edits {
            for (later, earlier) in [(&review, other), (other, &review)] {
                if let Some(why) = diverges(
                    &book,
                    std::slice::from_ref(later),
                    std::slice::from_ref(earlier),
                ) {
                    panic!("{why}");
                }
            }
        }
    }
}

#[test]
fn a_thread_started_concurrently_with_an_edit_lands_on_the_same_text() {
    let book = base();
    let thread = edit(
        json!({"type":"addComment","from":{"paragraph":"a","at":3},"to":{"paragraph":"b","at":4},
        "id":"r","author":"Ana","at":42,"text":"Why?"}),
    );
    for other in samples() {
        let moved = book.transform(&thread, &other);
        let first = applied(&book, &[thread.clone(), other.clone()]).unwrap();
        let second = applied(&book, &[vec![other.clone()], moved].concat()).unwrap();
        assert_eq!(
            first.comments(DOC).unwrap(),
            second.comments(DOC).unwrap(),
            "{other:?}"
        );
    }
}
