//! What each operation does to the deck. `apply` (in `crate::apply`) runs them as a batch and
//! works out records, revisions and the reverse from what they changed.

#![allow(
    clippy::format_push_string,
    clippy::format_collect,
    clippy::many_single_char_names,
    clippy::similar_names,
    clippy::too_many_lines
)]
// Lengths are EMU, at most about 5 × 10^7 (±5,376 px), far inside what an f64 holds exactly.
#![allow(clippy::cast_precision_loss)]

mod assets;
mod charts;
mod comments;
mod design;
mod glue;
mod masters;
mod motion;
mod notes;
pub(crate) mod paste;
pub mod picture_styles;
pub(crate) mod pictures;
pub(crate) mod shapes;
mod slides;
mod styles;
pub(crate) mod table_styles;
mod tables;
mod wordart;
pub(crate) use charts::chart_rel;
#[cfg(feature = "views")]
pub(crate) use tables::{cell_index, table_of};
pub(crate) mod text;

/// The built-in table styles' ids and names in the gallery's order (SLIDES-TABLE-004).
#[cfg(feature = "views")]
pub(crate) fn table_style_list() -> Vec<(String, String, String)> {
    table_styles::builtins()
        .into_iter()
        .map(|b| (b.id.to_owned(), b.name.clone(), b.group.to_owned()))
        .collect()
}

use crate::Error;
use crate::model::{Deck, OwnerLoc, Rels};
use crate::ops::{Context, Issue, Op};
use crate::pml::{GrpSp, ShapeChoice};
use usual_base::FxHashSet;
use usual_drawingml::xml::{Cx, XmlChoice, XmlElement};

pub(crate) fn prune_charts(deck: &mut Deck) {
    charts::prune(deck);
}

/// Whether an op can add slides, masters, layouts, or objects (requiring `check_limits`).
pub(crate) fn op_may_add(op: &Op) -> bool {
    match op {
        Op::AddSlide { .. }
        | Op::DuplicateSlides { .. }
        | Op::SetLayout { .. }
        | Op::AddShape(_)
        | Op::DuplicateShapes { .. }
        | Op::PasteFrom { .. }
        | Op::Group { .. }
        | Op::InsertWordArt(_)
        | Op::SetHeaderFooter { .. }
        | Op::FillPlaceholder { .. }
        | Op::AddMaster(_)
        | Op::AddLayout(_)
        | Op::Restore(_) => true,
        Op::InsertText { target, .. }
        | Op::ReplaceText { target, .. }
        | Op::SetPlainText { target, .. }
        | Op::InsertField { target, .. } => target.ends_with(":notes"),
        _ => false,
    }
}

/// Whether an op can add/remove/reorder any indexed deck entry (slides, masters, layouts, themes,
/// assets, shapes, sections, shows, effects, or comments).
fn op_invalidates_index(op: &Op) -> bool {
    !matches!(
        op,
        Op::UpdateSlide { .. }
            | Op::RenameSection { .. }
            | Op::SetTransition { .. }
            | Op::SetAdvance { .. }
            | Op::UpdateShape { .. }
            | Op::UpdateShapes { .. }
            | Op::ChangeShape { .. }
            | Op::SetShapeStyle { .. }
            | Op::InsertText { .. }
            | Op::DeleteText { .. }
            | Op::ReplaceText { .. }
            | Op::SetPlainText { .. }
            | Op::InsertField { .. }
            | Op::RefreshField { .. }
            | Op::ChangeCase { .. }
            | Op::FormatText { .. }
            | Op::FormatParagraphs { .. }
            | Op::SetBodyProperties { .. }
            | Op::SetLink { .. }
            | Op::InsertRows { .. }
            | Op::InsertColumns { .. }
            | Op::SetColumnWidth { .. }
            | Op::SetRowHeight { .. }
            | Op::MergeCells { .. }
            | Op::SplitCell { .. }
            | Op::Distribute { .. }
            | Op::UpdateCells { .. }
            | Op::SetTableStyle { .. }
            | Op::ChangePicture { .. }
            | Op::SetPictureStyle { .. }
            | Op::UpdateChart { .. }
            | Op::SetChartData { .. }
            | Op::MoveEffect { .. }
            | Op::UpdateEffect { .. }
            | Op::EditComment { .. }
            | Op::ResolveComment { .. }
            | Op::SetBackground { .. }
            | Op::SetFirstSlideNumber { .. }
            | Op::SetSlideSize { .. }
            | Op::UpdateMaster { .. }
            | Op::UpdateLayout { .. }
    )
}

/// Whether an op can delete or replace shapes/slides that might hold a chart.
pub(crate) fn op_may_orphan_chart(op: &Op) -> bool {
    matches!(
        op,
        Op::DeleteSlides { .. }
            | Op::DeleteSection { .. }
            | Op::SetLayout { .. }
            | Op::DeleteShapes { .. }
            | Op::DeleteMaster { .. }
            | Op::DeleteLayout { .. }
            | Op::Restore(_)
    )
}

pub(crate) fn apply(
    deck: &mut Deck,
    op: &Op,
    context: &Context,
    issues: &mut Vec<Issue>,
) -> Result<(), Error> {
    match op {
        Op::AddSlide { id, layout, at } => slides::add(deck, id, layout, *at),
        Op::DuplicateSlides { slides, ids, at } => slides::duplicate(deck, slides, ids, *at),
        Op::DeleteSlides { slides } => slides::delete(deck, slides),
        Op::MoveSlides {
            slides,
            to,
            section,
        } => slides::move_to(deck, slides, *to, section.as_deref()),
        Op::UpdateSlide { slide, set } => slides::update(deck, slide, set),
        Op::SetLayout { slides, layout } => slides::set_layout(deck, slides, layout),
        Op::AddSection { id, name, at } => slides::add_section(deck, id, name, *at),
        Op::RenameSection { section, name } => slides::rename_section(deck, section, name),
        Op::MoveSection { section, to } => slides::move_section(deck, section, *to),
        Op::DeleteSection { section, slides } => slides::delete_section(deck, section, slides),
        Op::SetTransition { slides, transition } => {
            motion::set_transition(deck, slides, transition.as_deref())
        }
        Op::SetAdvance { slides, advance } => motion::set_advance(deck, slides, advance),
        Op::AddShape(a) => shapes::add(deck, a),
        Op::UpdateShape { shape, set } => shapes::update(deck, shape, set),
        Op::UpdateShapes { shapes, set } => {
            shapes.iter().try_for_each(|s| shapes::update(deck, s, set))
        }
        Op::DeleteShapes { shapes } => shapes::delete(deck, shapes),
        Op::DuplicateShapes {
            shapes,
            ids,
            offset,
            on,
        } => shapes::duplicate(deck, shapes, ids, offset.unwrap_or_default(), on.as_deref()),
        Op::PasteFrom { clip, ids, on, at } => paste::paste(deck, clip, ids, on.as_deref(), *at),
        Op::ChangeShape {
            shape,
            geometry,
            adjust,
        } => shapes::change(deck, shape, geometry, adjust.as_ref()),
        Op::Group { id, shapes } => shapes::group(deck, id, shapes),
        Op::Ungroup { group } => shapes::ungroup(deck, group),
        Op::Restack { shapes, to } => shapes::restack(deck, shapes, to),
        Op::InsertText {
            target,
            at,
            text,
            properties,
        } => text::replace(deck, target, *at, *at, text, properties.as_deref()),
        Op::DeleteText { target, from, to } => text::replace(deck, target, *from, *to, "", None),
        Op::ReplaceText {
            target,
            from,
            to,
            text,
            properties,
        } => text::replace(deck, target, *from, *to, text, properties.as_deref()),
        Op::SetPlainText { target, text } => {
            let len = text::length(deck, target)?;
            text::replace(deck, target, 0, len, text, None)
        }
        Op::InsertField {
            target,
            at,
            field,
            link,
            properties,
        } => text::insert_field(
            deck,
            target,
            *at,
            field,
            link.as_deref(),
            properties.as_deref(),
        ),
        Op::RefreshField { target, at, text } => text::refresh_field(deck, target, *at, text),
        Op::ChangeCase {
            target,
            from,
            to,
            case,
        } => text::change_case(deck, target, *from, *to, case),
        Op::FormatText {
            target,
            from,
            to,
            set,
        } => text::format(deck, target, *from, *to, set),
        Op::FormatParagraphs {
            target,
            from,
            to,
            set,
        } => text::format_paragraphs(deck, target, *from, *to, set),
        Op::SetBodyProperties { target, set } => text::set_body(deck, target, set),
        Op::InsertRows { table, at, rows } => tables::insert_rows(deck, table, *at, rows),
        Op::DeleteRows { table, rows } => tables::delete_rows(deck, table, rows),
        Op::InsertColumns { table, at, columns } => {
            tables::insert_columns(deck, table, *at, columns)
        }
        Op::DeleteColumns { table, columns } => tables::delete_columns(deck, table, columns),
        Op::SetColumnWidth {
            table,
            column,
            width,
        } => tables::column_width(deck, table, column, *width),
        Op::SetRowHeight { table, row, height } => tables::row_height(deck, table, row, *height),
        Op::MergeCells { table, from, to } => tables::merge(deck, table, from, to),
        Op::UpdateCells { cells, set } => tables::update_cells(deck, cells, set),
        Op::SplitCell {
            cell,
            rows,
            columns,
            ids,
        } => tables::split(deck, cell, *rows, *columns, ids.as_ref()),
        Op::Distribute {
            table,
            axis,
            rows,
            columns,
        } => tables::distribute(deck, table, axis, rows.as_deref(), columns.as_deref()),
        Op::SetTableStyle {
            table,
            style,
            options,
        } => tables::set_style(deck, table, style.as_ref(), options.as_ref()),
        Op::ChangePicture { shape, asset } => pictures::change(deck, shape, asset),
        Op::SetPictureStyle { shape, style } => picture_styles::apply(deck, shape, *style),
        Op::UpdateChart { shape, set } => charts::update(deck, shape, set),
        Op::SetChartData { shape, data } => charts::set_data(deck, shape, data),
        Op::SetLink {
            target,
            from,
            to,
            link,
        } => text::set_link(
            deck,
            target,
            *from,
            *to,
            link.as_ref().and_then(Option::as_deref),
        ),
        Op::InsertWordArt(w) => wordart::insert(deck, &w.id, &w.on, w.style, &w.text, w.x, w.y),
        Op::AddEffect(e) => motion::add_effect(
            deck,
            &motion::NewEffect {
                id: &e.id,
                shape: &e.shape,
                class: &e.class,
                preset: &e.preset,
                direction: e.direction.as_deref(),
                start: e.start,
                delay: e.delay,
                duration: e.duration,
                at: e.at,
            },
        ),
        Op::DeleteEffects { effects } => motion::delete_effects(deck, effects),
        Op::MoveEffect { effect, to } => motion::move_effect(deck, effect, *to),
        Op::UpdateEffect { effect, set } => motion::update_effect(deck, effect, set),
        Op::AddComment(c) => comments::add(
            deck,
            &c.id,
            &c.slide,
            c.shape.as_deref(),
            (c.x, c.y),
            &c.text,
            context,
        ),
        Op::ReplyComment { comment, id, text } => comments::reply(deck, comment, id, text, context),
        Op::EditComment { comment, text } => comments::edit(deck, comment, text),
        Op::ResolveComment { comment, resolved } => comments::resolve(deck, comment, *resolved),
        Op::DeleteComment { comment } => comments::delete(deck, comment),
        Op::AddAsset { id, mime, bytes } => assets::add(deck, id, mime, bytes),
        Op::RemoveAsset { asset } => assets::remove(deck, asset),
        Op::SetBackground {
            targets,
            fill,
            style,
            hide_master_shapes,
        } => design::set_background(
            deck,
            targets,
            fill.as_ref().map(Option::as_deref),
            style.as_deref(),
            *hide_master_shapes,
        ),
        Op::SetHeaderFooter {
            slides,
            date,
            slide_number,
            footer,
            hide_on_title,
        } => design::set_header_footer(
            deck,
            slides,
            date.as_deref(),
            slide_number.as_deref(),
            footer.as_deref(),
            *hide_on_title,
            context,
        ),
        Op::SetFirstSlideNumber { number } => design::set_first_slide_number(deck, *number),
        Op::FillPlaceholder { shape, with } => design::fill_placeholder(deck, shape, with),
        Op::SetSlideSize {
            width,
            height,
            kind,
            scale,
        } => design::set_slide_size(deck, *width, *height, kind.as_deref(), scale.as_deref()),
        Op::AddMaster(m) => masters::add_master(
            deck,
            &m.id,
            &m.name,
            m.theme.as_deref(),
            m.from.as_deref(),
            &m.layout_ids,
        ),
        Op::UpdateMaster { master, set } => masters::update_master(deck, master, set),
        Op::SetShapeStyle { shapes, style } => styles::set_shape_style(deck, shapes, style),
        Op::DeleteMaster { master } => masters::delete_master(deck, master),
        Op::AddLayout(l) => masters::add_layout(
            deck,
            &l.id,
            &l.master,
            &l.name,
            l.kind.as_deref(),
            l.at,
            l.from.as_deref(),
        ),
        Op::UpdateLayout { layout, set } => masters::update_layout(deck, layout, set),
        Op::MoveLayout { layout, to } => masters::move_layout(deck, layout, *to),
        Op::DeleteLayout { layout } => masters::delete_layout(deck, layout),
        Op::Restore(r) => {
            let preserved = crate::apply::restore(deck, r)?;
            if !preserved {
                deck.invalidate_index();
            }
            let _ = issues;
            return Ok(());
        }
    }?;
    if op_invalidates_index(op) {
        deck.invalidate_index();
    }
    let _ = issues;
    Ok(())
}

/// Where objects live: a slide, its notes page, a layout or a master.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Place {
    Slide(usize),
    Notes(usize),
    Layout(usize, usize),
    Master(usize),
}

/// The place of a slide, layout or master id.
pub(crate) fn place_of(deck: &Deck, id: &str) -> Result<Place, Error> {
    let idx = deck.index();
    if let Some(&i) = idx.slides.get(id) {
        return Ok(Place::Slide(i));
    }
    if let Some(&m) = idx.masters.get(id) {
        return Ok(Place::Master(m));
    }
    if let Some(&(m, l)) = idx.layouts.get(id) {
        return Ok(Place::Layout(m, l));
    }
    Err(Error::not_found("slide, layout or master", id))
}

pub(crate) fn tree(deck: &Deck, p: Place) -> Option<&GrpSp> {
    match p {
        Place::Slide(i) => deck.slides[i].xml.c_sld.as_deref()?.sp_tree.as_deref(),
        Place::Notes(i) => deck.slides[i]
            .notes
            .as_ref()?
            .xml
            .c_sld
            .as_deref()?
            .sp_tree
            .as_deref(),
        Place::Layout(m, l) => deck.masters[m].layouts[l]
            .xml
            .c_sld
            .as_deref()?
            .sp_tree
            .as_deref(),
        Place::Master(m) => deck.masters[m].xml.c_sld.as_deref()?.sp_tree.as_deref(),
    }
}

/// An owner's object tree, made when it has none.
pub(crate) fn tree_mut(deck: &mut Deck, p: Place) -> &mut GrpSp {
    let c_sld = match p {
        Place::Slide(i) => &mut deck.slide_mut(i).xml.c_sld,
        Place::Notes(i) => {
            &mut deck
                .slide_mut(i)
                .notes
                .as_mut()
                .expect("a notes page")
                .xml
                .c_sld
        }
        Place::Layout(m, l) => &mut deck.layout_mut(m, l).xml.c_sld,
        Place::Master(m) => &mut deck.master_mut(m).xml.c_sld,
    };
    let c = c_sld.get_or_insert_with(Box::default);
    c.sp_tree.get_or_insert_with(|| {
        Box::new(element::<GrpSp>(
            "<p:spTree><p:nvGrpSpPr><p:cNvPr id=\"1\" name=\"\"/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/></p:spTree>",
        ))
    })
}

pub(crate) fn rels_mut(deck: &mut Deck, p: Place) -> &mut Rels {
    match p {
        Place::Slide(i) => &mut deck.slide_mut(i).rels,
        Place::Notes(i) => &mut deck.slide_mut(i).notes.as_mut().expect("a notes page").rels,
        Place::Layout(m, l) => &mut deck.layout_mut(m, l).rels,
        Place::Master(m) => &mut deck.master_mut(m).rels,
    }
}

/// An object found: its place and the path of indices to it through groups.
#[derive(Debug, Clone)]
pub(crate) struct Loc {
    pub place: Place,
    pub path: Vec<usize>,
}

/// Every place that holds objects.
pub(crate) fn places(deck: &Deck) -> Vec<Place> {
    let mut out = Vec::new();
    for (i, s) in deck.slides.iter().enumerate() {
        out.push(Place::Slide(i));
        if s.notes.is_some() {
            out.push(Place::Notes(i));
        }
    }
    for (m, master) in deck.masters.iter().enumerate() {
        out.push(Place::Master(m));
        for l in 0..master.layouts.len() {
            out.push(Place::Layout(m, l));
        }
    }
    out
}

pub(crate) fn locate(deck: &Deck, id: &str) -> Result<Loc, Error> {
    if !id.is_empty()
        && let Some(loc) = deck.index().shapes.get(id)
    {
        let place = match loc.owner {
            OwnerLoc::Slide(i) => Place::Slide(i),
            OwnerLoc::Notes(i) => Place::Notes(i),
            OwnerLoc::Layout(m, l) => Place::Layout(m, l),
            OwnerLoc::Master(m) => Place::Master(m),
            OwnerLoc::NotesMaster | OwnerLoc::HandoutMaster => {
                return Err(Error::not_found("object", id));
            }
        };
        return Ok(Loc {
            place,
            path: loc.path.to_vec(),
        });
    }
    Err(Error::not_found("object", id))
}

pub(crate) fn at<'a>(deck: &'a Deck, loc: &Loc) -> &'a ShapeChoice {
    let mut list = &tree(deck, loc.place).expect("a found object's tree").shapes;
    let (last, up) = loc.path.split_last().expect("a path");
    for i in up {
        list = match &list[*i] {
            ShapeChoice::Group(g) => &g.shapes,
            _ => unreachable!("a path goes through groups"),
        };
    }
    &list[*last]
}

/// The list an object is in, and its index there.
pub(crate) fn list_mut<'a>(deck: &'a mut Deck, loc: &Loc) -> (&'a mut Vec<ShapeChoice>, usize) {
    let mut list = &mut tree_mut(deck, loc.place).shapes;
    let (last, up) = loc.path.split_last().expect("a path");
    for i in up {
        list = match &mut list[*i] {
            ShapeChoice::Group(g) => &mut g.shapes,
            _ => unreachable!("a path goes through groups"),
        };
    }
    (list, *last)
}

pub(crate) fn at_mut<'a>(deck: &'a mut Deck, loc: &Loc) -> &'a mut ShapeChoice {
    let (list, i) = list_mut(deck, loc);
    &mut list[i]
}

/// Whether an id is 1–64 of `A–Z a–z 0–9 _ -`.
pub(crate) fn valid_id(id: &str) -> bool {
    (1..=64).contains(&id.len())
        && id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
}

/// Checks a single new id against the deck's O(1) index without allocating.
pub(crate) fn check_new_id(deck: &Deck, id: &str) -> Result<(), Error> {
    if !valid_id(id) {
        return Err(Error::invalid(format!(
            "{id:?} is not an id: 1 to 64 of A-Z a-z 0-9 _ -"
        )));
    }
    if deck.is_id_taken(id) {
        return Err(crate::error::duplicate(id));
    }
    Ok(())
}

/// Checks a new id against both the deck's index and IDs already claimed in the current op.
pub(crate) fn take_id(deck: &Deck, added: &mut FxHashSet<String>, id: &str) -> Result<(), Error> {
    check_new_id(deck, id)?;
    if !added.insert(id.to_owned()) {
        return Err(crate::error::duplicate(id));
    }
    Ok(())
}

/// An id from `base`, made unique with a suffix against the deck and `added`, and claimed.
pub(crate) fn fresh_id(deck: &Deck, added: &mut FxHashSet<String>, base: &str) -> String {
    let mut id = base.to_owned();
    let mut n = 2;
    while deck.is_id_taken(&id) || added.contains(&id) {
        id = format!("{base}-{n}");
        n += 1;
    }
    added.insert(id.clone());
    id
}

/// The next `DrawingML` id in a tree: one more than the largest.
pub(crate) fn next_drawing_id(tree: Option<&GrpSp>) -> u32 {
    let mut max = 1;
    if let Some(t) = tree {
        if let Some(n) =
            t.nv.as_deref()
                .and_then(|n| n.c_nv_pr.as_deref())
                .and_then(|c| c.id)
        {
            max = max.max(n);
        }
        crate::model::walk(&t.shapes, &mut |s| {
            if let Some(n) = s.non_visual().and_then(|n| n.id) {
                max = max.max(n);
            }
        });
    }
    max + 1
}

const NAMESPACES: &str = "xmlns:a=\"http://schemas.openxmlformats.org/drawingml/2006/main\" xmlns:r=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships\" xmlns:p=\"http://schemas.openxmlformats.org/presentationml/2006/main\" xmlns:mc=\"http://schemas.openxmlformats.org/markup-compatibility/2006\" xmlns:p14=\"http://schemas.microsoft.com/office/powerpoint/2010/main\" xmlns:p15=\"http://schemas.microsoft.com/office/powerpoint/2012/main\" xmlns:p159=\"http://schemas.microsoft.com/office/powerpoint/2015/09/main\" xmlns:p188=\"http://schemas.microsoft.com/office/powerpoint/2018/8/main\"";

/// Reads an element written here as text, with the standard prefixes.
pub(crate) fn fragment<T: XmlChoice>(xml: &str) -> Option<T> {
    let text = format!("<w {NAMESPACES}>{xml}</w>");
    let root = usual_ooxml::tree::parse(&text).ok()?;
    let cx = Cx::new(&text);
    let node = root.elements().next()?;
    T::accepts(node).then(|| T::read(node, &cx))
}

/// Reads an element of one type written here as text.
pub(crate) fn element<T: XmlElement>(xml: &str) -> T {
    let text = format!("<w {NAMESPACES}>{xml}</w>");
    let root = usual_ooxml::tree::parse(&text).expect("the engine writes well-formed XML");
    let cx = Cx::new(&text);
    T::read(root.elements().next().expect("one element"), &cx)
}

/// Text for XML.
pub(crate) use usual_ooxml::xml::escape;
