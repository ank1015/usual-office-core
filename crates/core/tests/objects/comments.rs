use usual_core::{Comment, CommentThread, Op, Workbook};

use super::{SHEET, apply, refused, round_trips};

fn add(row: u32, col: u32, id: &str, text: &str, at: f64) -> Op {
    Op::AddComment {
        sheet: SHEET.into(),
        anchor: usual_core::CommentAnchor::Cell { row, col },
        id: id.into(),
        author: "Ana".into(),
        text: text.into(),
        at,
        element: None,
    }
}

fn reply(thread: &str, id: &str, text: &str, at: f64) -> Op {
    Op::ReplyComment {
        thread: thread.into(),
        id: id.into(),
        author: "Ben".into(),
        text: text.into(),
        at,
    }
}

fn message(id: &str, author: &str, text: &str, at: f64) -> Comment {
    Comment {
        id: id.into(),
        author: author.into(),
        text: text.into(),
        at,
        edited_at: None,
    }
}

fn threaded() -> Workbook {
    let mut workbook = Workbook::new();
    apply(&mut workbook, add(1, 2, "c1", "Is this right?", 1000.0));
    apply(&mut workbook, reply("c1", "c2", "Yes", 2000.0));
    apply(&mut workbook, reply("c1", "c3", "Checked", 3000.0));
    workbook
}

#[test]
fn a_thread_is_a_first_message_and_its_replies_at_a_cell() {
    let workbook = threaded();
    assert_eq!(
        workbook.comments(SHEET).unwrap(),
        [CommentThread {
            from: None,
            to: None,
            deleted: false,
            id: "c1".into(),
            row: 1,
            col: 2,
            element: None,
            resolved: false,
            messages: vec![
                message("c1", "Ana", "Is this right?", 1000.0),
                message("c2", "Ben", "Yes", 2000.0),
                message("c3", "Ben", "Checked", 3000.0),
            ],
        }]
    );
}

#[test]
fn editing_notes_when_and_deleting_a_reply_keeps_the_thread() {
    let mut workbook = threaded();
    apply(
        &mut workbook,
        Op::EditComment {
            id: "c2".into(),
            text: "Yes, it is".into(),
            at: 2500.0,
        },
    );
    apply(&mut workbook, Op::DeleteComment { id: "c3".into() });
    let thread = &workbook.comments(SHEET).unwrap()[0];
    assert_eq!(thread.messages.len(), 2);
    assert_eq!(
        thread.messages[1],
        Comment {
            edited_at: Some(2500.0),
            ..message("c2", "Ben", "Yes, it is", 2000.0)
        }
    );
    // The deleted reply's ID is free again.
    apply(&mut workbook, reply("c1", "c3", "Again", 4000.0));
}

#[test]
fn deleting_a_threads_first_message_deletes_the_thread() {
    let mut workbook = threaded();
    apply(&mut workbook, Op::DeleteComment { id: "c1".into() });
    assert!(workbook.comments(SHEET).unwrap().is_empty());
    refused(
        &mut workbook,
        reply("c1", "c9", "late", 1.0),
        "unknown_object",
    );
}

#[test]
fn a_thread_is_resolved_and_a_reply_reopens_it() {
    let mut workbook = threaded();
    apply(
        &mut workbook,
        Op::ResolveThread {
            thread: "c1".into(),
            resolved: true,
        },
    );
    assert!(workbook.comments(SHEET).unwrap()[0].resolved);
    apply(&mut workbook, reply("c1", "c4", "Not quite", 5000.0));
    assert!(!workbook.comments(SHEET).unwrap()[0].resolved);
    apply(
        &mut workbook,
        Op::ResolveThread {
            thread: "c1".into(),
            resolved: true,
        },
    );
    apply(
        &mut workbook,
        Op::ResolveThread {
            thread: "c1".into(),
            resolved: false,
        },
    );
    assert!(!workbook.comments(SHEET).unwrap()[0].resolved);
}

#[test]
fn threads_are_listed_by_cell_and_then_as_they_were_added() {
    let mut workbook = Workbook::new();
    apply(&mut workbook, add(5, 0, "a", "x", 1.0));
    apply(&mut workbook, add(1, 3, "b", "x", 2.0));
    apply(&mut workbook, add(1, 3, "c", "x", 3.0));
    apply(&mut workbook, add(1, 1, "d", "x", 4.0));
    let ids: Vec<_> = workbook
        .comments(SHEET)
        .unwrap()
        .into_iter()
        .map(|t| t.id)
        .collect();
    assert_eq!(ids, ["d", "b", "c", "a"]);
}

#[test]
fn comments_that_are_not_valid_are_refused() {
    let mut workbook = threaded();
    apply(
        &mut workbook,
        Op::AddSheet {
            id: "two".into(),
            name: "Two".into(),
        },
    );
    let mut on_two = add(0, 0, "c2", "x", 1.0);
    if let Op::AddComment { sheet, .. } = &mut on_two {
        *sheet = "two".into();
    }
    for (op, code) in [
        // IDs are unique in the workbook, replies included.
        (add(0, 0, "c1", "x", 1.0), "duplicate_id"),
        (on_two, "duplicate_id"),
        (reply("c1", "c3", "x", 1.0), "duplicate_id"),
        (add(0, 0, "", "x", 1.0), "invalid_id"),
        (add(0, 0, &"i".repeat(257), "x", 1.0), "invalid_id"),
        (add(0, 0, "n", "  ", 1.0), "invalid_comment"),
        (
            add(0, 0, "n", &"x".repeat(usual_core::MAX_INPUT_LEN + 1), 1.0),
            "invalid_comment",
        ),
        (add(0, 0, "n", "x", -1.0), "invalid_comment"),
        (add(0, 0, "n", "x", f64::NAN), "invalid_comment"),
        (add(0, 0, "n", "x", f64::INFINITY), "invalid_comment"),
        (
            Op::AddComment {
                sheet: SHEET.into(),
                anchor: usual_core::CommentAnchor::Cell { row: 0, col: 0 },
                id: "n".into(),
                author: " ".into(),
                text: "x".into(),
                at: 1.0,
                element: None,
            },
            "invalid_comment",
        ),
        (add(usual_core::MAX_ROWS, 0, "n", "x", 1.0), "out_of_bounds"),
        (add(usual_core::MAX_ROWS, 0, "n", "x", 1.0), "out_of_bounds"),
        (
            Op::AddComment {
                sheet: "nope".into(),
                anchor: usual_core::CommentAnchor::Cell { row: 0, col: 0 },
                id: "n".into(),
                author: "a".into(),
                text: "x".into(),
                at: 1.0,
                element: None,
            },
            "unknown_sheet",
        ),
        (reply("nope", "n", "x", 1.0), "unknown_object"),
        // A reply is not a thread.
        (reply("c2", "n", "x", 1.0), "unknown_object"),
        (
            Op::ResolveThread {
                thread: "c2".into(),
                resolved: true,
            },
            "unknown_object",
        ),
        (
            Op::EditComment {
                id: "nope".into(),
                text: "x".into(),
                at: 1.0,
            },
            "unknown_object",
        ),
        (
            Op::EditComment {
                id: "c2".into(),
                text: String::new(),
                at: 1.0,
            },
            "invalid_comment",
        ),
        (Op::DeleteComment { id: "nope".into() }, "unknown_object"),
    ] {
        refused(&mut workbook, op, code);
    }
}

#[test]
fn threads_move_with_their_cells_and_go_with_deleted_ones() {
    let mut workbook = Workbook::new();
    apply(&mut workbook, add(3, 3, "a", "x", 1.0));
    apply(&mut workbook, add(8, 0, "b", "x", 1.0));
    apply(
        &mut workbook,
        Op::InsertColumns {
            sheet: SHEET.into(),
            at: 0,
            count: 1,
        },
    );
    apply(
        &mut workbook,
        Op::DeleteRows {
            sheet: SHEET.into(),
            start: 0,
            end: 1,
        },
    );
    let at: Vec<_> = workbook
        .comments(SHEET)
        .unwrap()
        .into_iter()
        .map(|t| (t.id, t.row, t.col))
        .collect();
    assert_eq!(at, [("a".into(), 1, 4), ("b".into(), 6, 1)]);
    apply(
        &mut workbook,
        Op::DeleteRows {
            sheet: SHEET.into(),
            start: 1,
            end: 1,
        },
    );
    assert_eq!(workbook.comments(SHEET).unwrap().len(), 1);
    // A thread gone with its cell frees its IDs.
    apply(&mut workbook, add(0, 0, "a", "x", 1.0));
}

#[test]
fn threads_go_with_their_sheet_and_are_copied_with_derived_ids() {
    let mut workbook = threaded();
    apply(
        &mut workbook,
        Op::DuplicateSheet {
            sheet: SHEET.into(),
            id: "s2".into(),
        },
    );
    let copy = &workbook.comments("s2").unwrap()[0];
    assert_eq!(copy.id, "s2:c1");
    let ids: Vec<_> = copy.messages.iter().map(|m| m.id.as_str()).collect();
    assert_eq!(ids, ["s2:c1", "s2:c2", "s2:c3"]);
    // A copy of a copy does not grow its IDs.
    apply(
        &mut workbook,
        Op::DuplicateSheet {
            sheet: "s2".into(),
            id: "s3".into(),
        },
    );
    assert_eq!(workbook.comments("s3").unwrap()[0].id, "s3:c1");
    // Each copy is its own thread.
    apply(&mut workbook, reply("s2:c1", "s2:c4", "only here", 1.0));
    assert_eq!(workbook.comments(SHEET).unwrap()[0].messages.len(), 3);
    round_trips(&workbook);
    apply(&mut workbook, Op::RemoveSheet { sheet: "s2".into() });
    assert!(workbook.comments("s2").is_err());
    apply(&mut workbook, add(0, 0, "s2:c1", "free again", 1.0));
}

#[test]
fn a_duplicate_whose_derived_ids_are_taken_is_refused() {
    let mut workbook = threaded();
    apply(
        &mut workbook,
        Op::AddSheet {
            id: "other".into(),
            name: "Other".into(),
        },
    );
    let mut taken = add(0, 0, "s2:c1", "x", 1.0);
    if let Op::AddComment { sheet, .. } = &mut taken {
        *sheet = "other".into();
    }
    apply(&mut workbook, taken);
    refused(
        &mut workbook,
        Op::DuplicateSheet {
            sheet: SHEET.into(),
            id: "s2".into(),
        },
        "duplicate_id",
    );
}

#[test]
fn edited_and_resolved_threads_are_kept_in_the_file() {
    let mut workbook = threaded();
    apply(
        &mut workbook,
        Op::EditComment {
            id: "c1".into(),
            text: "Is this right? (edited)".into(),
            at: 1500.0,
        },
    );
    apply(
        &mut workbook,
        Op::ResolveThread {
            thread: "c1".into(),
            resolved: true,
        },
    );
    apply(&mut workbook, add(0, 0, "z", "open one", 9.0));
    round_trips(&workbook);
}
