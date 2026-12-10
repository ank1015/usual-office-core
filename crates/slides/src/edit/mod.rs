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
pub(crate) use tables::{cell_index, table_of};
pub(crate) mod text;

/// The built-in table styles' ids and names in the gallery's order (SLIDES-TABLE-004).
pub(crate) fn table_style_list() -> Vec<(String, String, String)> {
    table_styles::builtins()
        .into_iter()
        .map(|b| (b.id.to_owned(), b.name.clone(), b.group.to_owned()))
        .collect()
}

use crate::Error;
use crate::model::{Deck, Rels};
use crate::ops::{Context, Issue, Op};
use crate::pml::{GrpSp, ShapeChoice};
use std::collections::BTreeSet;
use usual_drawingml::xml::{Cx, XmlChoice, XmlElement};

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
            motion::set_transition(deck, slides, transition.as_ref())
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
        } => text::replace(deck, target, *at, *at, text, properties.as_ref()),
        Op::DeleteText { target, from, to } => text::replace(deck, target, *from, *to, "", None),
        Op::ReplaceText {
            target,
            from,
            to,
            text,
            properties,
        } => text::replace(deck, target, *from, *to, text, properties.as_ref()),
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
        } => text::insert_field(deck, target, *at, field, link.as_ref(), properties.as_ref()),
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
            link.as_ref().and_then(Option::as_ref),
        ),
        Op::InsertWordArt {
            id,
            on,
            style,
            text,
            x,
            y,
        } => wordart::insert(deck, id, on, *style, text, *x, *y),
        Op::AddEffect {
            id,
            shape,
            class,
            preset,
            direction,
            start,
            delay,
            duration,
            at,
        } => motion::add_effect(
            deck,
            &motion::NewEffect {
                id,
                shape,
                class,
                preset,
                direction: direction.as_deref(),
                start: *start,
                delay: *delay,
                duration: *duration,
                at: *at,
            },
        ),
        Op::DeleteEffects { effects } => motion::delete_effects(deck, effects),
        Op::MoveEffect { effect, to } => motion::move_effect(deck, effect, *to),
        Op::UpdateEffect { effect, set } => motion::update_effect(deck, effect, set),
        Op::AddComment {
            id,
            slide,
            shape,
            x,
            y,
            text,
        } => comments::add(deck, id, slide, shape.as_deref(), (*x, *y), text, context),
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
            fill.as_ref(),
            style.as_ref(),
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
            date.as_ref(),
            slide_number.as_ref(),
            footer.as_ref(),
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
        Op::AddMaster {
            id,
            name,
            theme,
            from,
            layout_ids,
        } => masters::add_master(
            deck,
            id,
            name,
            theme.as_deref(),
            from.as_deref(),
            layout_ids,
        ),
        Op::UpdateMaster { master, set } => masters::update_master(deck, master, set),
        Op::SetShapeStyle { shapes, style } => styles::set_shape_style(deck, shapes, style),
        Op::DeleteMaster { master } => masters::delete_master(deck, master),
        Op::AddLayout {
            id,
            master,
            name,
            kind,
            at,
            from,
        } => masters::add_layout(
            deck,
            id,
            master,
            name,
            kind.as_deref(),
            *at,
            from.as_deref(),
        ),
        Op::UpdateLayout { layout, set } => masters::update_layout(deck, layout, set),
        Op::MoveLayout { layout, to } => masters::move_layout(deck, layout, *to),
        Op::DeleteLayout { layout } => masters::delete_layout(deck, layout),
        Op::Restore(r) => crate::apply::restore(deck, r),
    }?;
    charts::prune(deck);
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
    if let Some(i) = deck.slides.iter().position(|s| s.id == id) {
        return Ok(Place::Slide(i));
    }
    for (m, master) in deck.masters.iter().enumerate() {
        if master.id == id {
            return Ok(Place::Master(m));
        }
        if let Some(l) = master.layouts.iter().position(|l| l.id == id) {
            return Ok(Place::Layout(m, l));
        }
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
        Place::Slide(i) => &mut deck.slides[i].xml.c_sld,
        Place::Notes(i) => {
            &mut deck.slides[i]
                .notes
                .as_mut()
                .expect("a notes page")
                .xml
                .c_sld
        }
        Place::Layout(m, l) => &mut deck.masters[m].layouts[l].xml.c_sld,
        Place::Master(m) => &mut deck.masters[m].xml.c_sld,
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
        Place::Slide(i) => &mut deck.slides[i].rels,
        Place::Notes(i) => &mut deck.slides[i].notes.as_mut().expect("a notes page").rels,
        Place::Layout(m, l) => &mut deck.masters[m].layouts[l].rels,
        Place::Master(m) => &mut deck.masters[m].rels,
    }
}

/// An object found: its place and the path of indices to it through groups.
#[derive(Debug, Clone)]
pub(crate) struct Loc {
    pub place: Place,
    pub path: Vec<usize>,
}

fn find_path(shapes: &[ShapeChoice], id: &str, path: &mut Vec<usize>) -> bool {
    for (i, s) in shapes.iter().enumerate() {
        path.push(i);
        if s.id() == id || find_path(s.children(), id, path) {
            return true;
        }
        path.pop();
    }
    false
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
    if !id.is_empty() {
        for place in places(deck) {
            let mut path = Vec::new();
            if let Some(t) = tree(deck, place)
                && find_path(&t.shapes, id, &mut path)
            {
                return Ok(Loc { place, path });
            }
        }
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

/// Every id in the deck (README, "Identifiers"): those a caller gives. Themes and the notes and
/// handout masters are named apart.
pub(crate) fn taken_ids(deck: &Deck) -> BTreeSet<String> {
    let mut out = BTreeSet::new();
    for s in &deck.slides {
        out.insert(s.id.clone());
        for e in crate::motion::effects(s) {
            out.insert(e.id);
        }
        for c in s.comments.iter().flat_map(|c| c.xml.comments.iter()) {
            out.insert(c.id.clone());
        }
        for c in s.threads.iter().flat_map(|c| c.xml.comments.iter()) {
            out.insert(c.id.clone());
            out.extend(
                c.reply_lst
                    .iter()
                    .flat_map(|l| l.replies.iter())
                    .map(|r| r.id.clone()),
            );
        }
    }
    for m in &deck.masters {
        out.insert(m.id.clone());
        out.extend(m.layouts.iter().map(|l| l.id.clone()));
    }
    out.extend(deck.sections.iter().map(|s| s.id.clone()));
    out.extend(deck.shows.iter().map(|s| s.id.clone()));
    out.extend(deck.assets.iter().map(|a| a.id.clone()));
    for owner in deck.owners() {
        crate::model::walk(owner.shapes(), &mut |s| {
            if !s.id().is_empty() {
                out.insert(s.id().to_owned());
            }
        });
    }
    out
}

/// Checks a new id, and takes it.
pub(crate) fn take_id(taken: &mut BTreeSet<String>, id: &str) -> Result<(), Error> {
    if !valid_id(id) {
        return Err(Error::invalid(format!(
            "{id:?} is not an id: 1 to 64 of A-Z a-z 0-9 _ -"
        )));
    }
    if !taken.insert(id.to_owned()) {
        return Err(Error::duplicate(id));
    }
    Ok(())
}

/// An id from `base`, made unique with a suffix, and taken.
pub(crate) fn fresh_id(taken: &mut BTreeSet<String>, base: &str) -> String {
    crate::ids::unique(base, taken)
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
pub(crate) fn escape(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    for c in text.chars() {
        match c {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            c => out.push(c),
        }
    }
    out
}
