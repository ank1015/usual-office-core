//! Ids worked out from a file (SLIDES-PPTX-003): the same every time the file is opened.

use crate::model::Deck;
use crate::pml::{GrpSp, ShapeChoice};
use std::collections::BTreeSet;
use std::sync::Arc;
use usual_drawingml::table::Table;
use usual_drawingml::xml::Kept;

/// The number in a part's name: `slideLayout3.xml` gives 3.
pub(crate) fn part_number(path: &str) -> Option<u32> {
    let file = path.rsplit('/').next()?;
    let stem = file.split('.').next()?;
    let digits: String = stem
        .chars()
        .rev()
        .take_while(char::is_ascii_digit)
        .collect::<Vec<_>>()
        .into_iter()
        .rev()
        .collect();
    digits.parse().ok()
}

/// A part's file name without its extension: `ppt/media/image3.png` gives `image3`.
#[cfg(feature = "files")]
pub(crate) fn stem(path: &str) -> &str {
    let file = path.rsplit('/').next().unwrap_or(path);
    file.rsplit_once('.').map_or(file, |(s, _)| s)
}

/// An id made unique among `taken` by a suffix, then taken.
pub(crate) fn unique(base: &str, taken: &mut BTreeSet<String>) -> String {
    let mut id = base.to_owned();
    let mut n = 2;
    while taken.contains(&id) {
        id = format!("{base}-{n}");
        n += 1;
    }
    taken.insert(id.clone());
    id
}

fn drawing_id(s: &ShapeChoice) -> Option<u32> {
    s.non_visual().and_then(|nv| nv.id)
}

fn collect_drawing_ids(shapes: &[ShapeChoice], out: &mut BTreeSet<u32>) {
    for s in shapes {
        if let Some(id) = drawing_id(s) {
            out.insert(id);
        }
        collect_drawing_ids(s.children(), out);
    }
}

fn assign(shapes: &mut [ShapeChoice], prefix: &str, used: &mut BTreeSet<u32>, all: &BTreeSet<u32>) {
    for s in shapes {
        if matches!(s, ShapeChoice::Other(_)) {
            continue;
        }
        let mut n = drawing_id(s).unwrap_or(0);
        if used.contains(&n) {
            // A duplicate, which PowerPoint repairs: the next number free in the part.
            n = (n + 1..=u32::MAX)
                .find(|n| !used.contains(n) && !all.contains(n))
                .unwrap_or(n);
        }
        used.insert(n);
        let id = format!("{prefix}-{n}");
        match s {
            ShapeChoice::Shape(x) => x.id = id,
            ShapeChoice::Picture(x) => x.id = id,
            ShapeChoice::Connector(x) => x.id = id,
            ShapeChoice::ContentPart(x) => x.id = id,
            ShapeChoice::Alternate(x) => x.id = id,
            ShapeChoice::Frame(x) => {
                x.id = id;
                if let Some(t) = x
                    .graphic
                    .as_deref_mut()
                    .and_then(|g| g.data.as_deref_mut())
                    .and_then(|d| d.table.as_deref_mut())
                {
                    table_ids(t);
                }
            }
            ShapeChoice::Group(g) => {
                g.id = id;
                assign(&mut g.shapes, prefix, used, all);
            }
            ShapeChoice::Other(_) => {}
        }
    }
}

/// The `val` of the first element of a local name in what an element keeps (its `extLst`).
fn kept_val(kept: &Kept, local: &str) -> Option<String> {
    fn find(node: &usual_ooxml::tree::Node, local: &str) -> Option<String> {
        if node.local == local {
            return node.attr("val").map(str::to_owned);
        }
        node.elements().find_map(|e| find(e, local))
    }
    kept.children()
        .iter()
        .filter(|c| c.raw.xml.contains(local))
        .find_map(|c| find(&c.raw.parse()?, local))
}

fn table_ids(t: &mut Table) {
    let mut taken = BTreeSet::new();
    if let Some(grid) = &mut t.tbl_grid {
        for (i, c) in grid.columns.iter_mut().enumerate() {
            let base =
                kept_val(&c.kept, "colId").map_or_else(|| format!("c{i}"), |v| format!("c{v}"));
            c.id = unique(&base, &mut taken);
        }
    }
    let mut taken = BTreeSet::new();
    for (i, r) in t.rows.iter_mut().enumerate() {
        let base = kept_val(&r.kept, "rowId").map_or_else(|| format!("r{i}"), |v| format!("r{v}"));
        r.id = unique(&base, &mut taken);
    }
}

pub(crate) fn tree_ids(tree: Option<&mut GrpSp>, prefix: &str) {
    let Some(tree) = tree else { return };
    let mut all = BTreeSet::new();
    collect_drawing_ids(&tree.shapes, &mut all);
    let mut used = BTreeSet::new();
    assign(&mut tree.shapes, prefix, &mut used, &all);
}

/// Gives every object its id: `<slide, layout or master id>-<its DrawingML id>`. Notes pages'
/// objects are `n<slide number>-…`, so a notes body keeps the name `<slide>:notes`.
pub(crate) fn assign_object_ids(deck: &mut Deck) {
    for m in &mut deck.masters {
        let m = Arc::make_mut(m);
        tree_ids(
            m.xml
                .c_sld
                .as_deref_mut()
                .and_then(|c| c.sp_tree.as_deref_mut()),
            &m.id,
        );
        for l in &mut m.layouts {
            let l = Arc::make_mut(l);
            tree_ids(
                l.xml
                    .c_sld
                    .as_deref_mut()
                    .and_then(|c| c.sp_tree.as_deref_mut()),
                &l.id,
            );
        }
    }
    for s in &mut deck.slides {
        let s = Arc::make_mut(s);
        crate::motion::assign_ids(s);
        if let Some(c) = &mut s.comments {
            for (i, cm) in c.xml.comments.iter_mut().enumerate() {
                cm.id = format!("{}-c{}", s.id, cm.idx.map_or(i + 1, |n| n as usize));
            }
        }
        // Modern threads go on after the legacy comments' numbers; replies are numbered in
        // their thread.
        let mut next = s
            .comments
            .iter()
            .flat_map(|c| c.xml.comments.iter())
            .map(|c| c.idx.unwrap_or(0) as usize)
            .max()
            .unwrap_or(0)
            .max(s.comments.as_ref().map_or(0, |c| c.xml.comments.len()));
        if let Some(t) = &mut s.threads {
            for cm in &mut t.xml.comments {
                next += 1;
                cm.id = format!("{}-c{next}", s.id);
                for (k, r) in cm
                    .reply_lst
                    .iter_mut()
                    .flat_map(|l| l.replies.iter_mut())
                    .enumerate()
                {
                    r.id = format!("{}-r{}", cm.id, k + 1);
                }
            }
        }
        tree_ids(
            s.xml
                .c_sld
                .as_deref_mut()
                .and_then(|c| c.sp_tree.as_deref_mut()),
            &s.id,
        );
        if let Some(n) = &mut s.notes {
            let prefix = format!("n{}", s.id.trim_start_matches('s'));
            tree_ids(
                n.xml
                    .c_sld
                    .as_deref_mut()
                    .and_then(|c| c.sp_tree.as_deref_mut()),
                &prefix,
            );
        }
    }
    for m in deck
        .notes_master
        .iter_mut()
        .chain(deck.handout_master.iter_mut())
    {
        let m = Arc::make_mut(m);
        tree_ids(
            m.xml
                .c_sld
                .as_deref_mut()
                .and_then(|c| c.sp_tree.as_deref_mut()),
            &m.id,
        );
    }
}
