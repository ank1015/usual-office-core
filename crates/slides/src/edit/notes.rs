//! Notes (SLIDES-MODEL-012) and comments.

#![allow(
    clippy::format_push_string,
    clippy::format_collect,
    clippy::many_single_char_names,
    clippy::similar_names,
    clippy::too_many_lines
)]

use super::slides::{new_path, rel};
use super::{element, fresh_id, taken_ids};
use crate::Error;
use crate::model::{Deck, NotesMaster, Part, Theme, rel_id};
use crate::pml::{IdEntry, NotesMasterXml, NotesXml, ShapeChoice};
use usual_drawingml::text::TextBody;

fn sp(id: u32, name: &str, ph: &str, locks: &str, xfrm: Option<[i64; 4]>, text: bool) -> String {
    let xfrm = xfrm.map_or_else(String::new, |b| {
        format!(
            "<a:xfrm><a:off x=\"{}\" y=\"{}\"/><a:ext cx=\"{}\" cy=\"{}\"/></a:xfrm><a:prstGeom prst=\"rect\"><a:avLst/></a:prstGeom>",
            b[0], b[1], b[2], b[3]
        )
    });
    let body = if text {
        "<p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:endParaRPr lang=\"en-US\" dirty=\"0\"/></a:p></p:txBody>"
    } else {
        ""
    };
    format!(
        "<p:sp><p:nvSpPr><p:cNvPr id=\"{id}\" name=\"{name}\"/><p:cNvSpPr><a:spLocks noGrp=\"1\"{locks}/></p:cNvSpPr><p:nvPr><p:ph {ph}/></p:nvPr></p:nvSpPr><p:spPr>{xfrm}</p:spPr>{body}</p:sp>"
    )
}

const TREE_START: &str = "<p:spTree><p:nvGrpSpPr><p:cNvPr id=\"1\" name=\"\"/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x=\"0\" y=\"0\"/><a:ext cx=\"0\" cy=\"0\"/><a:chOff x=\"0\" y=\"0\"/><a:chExt cx=\"0\" cy=\"0\"/></a:xfrm></p:grpSpPr>";

/// A notes master as `PowerPoint` makes one for a new deck's first notes.
fn notes_master_xml() -> NotesMasterXml {
    let shapes = [
        sp(
            2,
            "Header Placeholder 1",
            "type=\"hdr\" sz=\"quarter\"",
            "",
            Some([0, 0, 2_971_800, 458_788]),
            true,
        ),
        sp(
            3,
            "Date Placeholder 2",
            "type=\"dt\" idx=\"1\"",
            "",
            Some([3_884_613, 0, 2_971_800, 458_788]),
            true,
        ),
        sp(
            4,
            "Slide Image Placeholder 3",
            "type=\"sldImg\" idx=\"2\"",
            " noRot=\"1\" noChangeAspect=\"1\"",
            Some([685_800, 1_143_000, 5_486_400, 3_086_100]),
            false,
        ),
        sp(
            5,
            "Notes Placeholder 4",
            "type=\"body\" sz=\"quarter\" idx=\"3\"",
            "",
            Some([685_800, 4_400_550, 5_486_400, 3_600_450]),
            true,
        ),
        sp(
            6,
            "Footer Placeholder 5",
            "type=\"ftr\" sz=\"quarter\" idx=\"4\"",
            "",
            Some([0, 8_685_213, 2_971_800, 458_787]),
            true,
        ),
        sp(
            7,
            "Slide Number Placeholder 6",
            "type=\"sldNum\" sz=\"quarter\" idx=\"5\"",
            "",
            Some([3_884_613, 8_685_213, 2_971_800, 458_787]),
            true,
        ),
    ]
    .concat();
    let mut levels = String::new();
    for i in 0..9u32 {
        levels.push_str(&format!(
            "<a:lvl{n}pPr marL=\"{}\" algn=\"l\" defTabSz=\"914400\" rtl=\"0\" eaLnBrk=\"1\" latinLnBrk=\"0\" hangingPunct=\"1\"><a:defRPr sz=\"1200\" kern=\"1200\"><a:solidFill><a:schemeClr val=\"tx1\"/></a:solidFill><a:latin typeface=\"+mn-lt\"/><a:ea typeface=\"+mn-ea\"/><a:cs typeface=\"+mn-cs\"/></a:defRPr></a:lvl{n}pPr>",
            i * 457_200,
            n = i + 1
        ));
    }
    element(&format!(
        "<p:notesMaster><p:cSld><p:bg><p:bgRef idx=\"1001\"><a:schemeClr val=\"bg1\"/></p:bgRef></p:bg>{TREE_START}{shapes}</p:spTree></p:cSld><p:clrMap bg1=\"lt1\" tx1=\"dk1\" bg2=\"lt2\" tx2=\"dk2\" accent1=\"accent1\" accent2=\"accent2\" accent3=\"accent3\" accent4=\"accent4\" accent5=\"accent5\" accent6=\"accent6\" hlink=\"hlink\" folHlink=\"folHlink\"/><p:notesStyle>{levels}</p:notesStyle></p:notesMaster>"
    ))
}

pub(crate) fn ensure_notes_master(deck: &mut Deck) -> Result<String, Error> {
    if let Some(n) = &deck.notes_master {
        return Ok(n.path.clone());
    }
    let mut taken = taken_ids(deck);
    // Its own theme, a copy of the first master's, as PowerPoint gives it.
    let theme = deck
        .masters
        .first()
        .and_then(|m| deck.theme(&m.theme))
        .or_else(|| deck.themes.first())
        .cloned()
        .ok_or_else(|| Error::invalid("A deck without a theme has no notes"))?;
    let theme_id = fresh_id(&mut taken, &format!("t{}", deck.themes.len() + 1));
    let theme_path = new_path(deck, "ppt/theme/theme");
    deck.themes.push(Theme {
        id: theme_id.clone(),
        path: theme_path,
        xml: theme.xml,
        rels: Vec::new(),
    });
    let path = new_path(deck, "ppt/notesMasters/notesMaster");
    deck.notes_master = Some(NotesMaster {
        id: fresh_id(&mut taken, "nm1"),
        path: path.clone(),
        entry: IdEntry {
            name: "notesMasterId".into(),
            ..IdEntry::default()
        },
        theme: Some(theme_id),
        xml: notes_master_xml(),
        rels: Vec::new(),
    });
    Ok(path)
}

/// Gives a slide a notes page when it has none.
pub(crate) fn ensure_notes(deck: &mut Deck, i: usize) -> Result<(), Error> {
    if deck.slides[i].notes.is_some() {
        return Ok(());
    }
    let master = ensure_notes_master(deck)?;
    let mut taken = taken_ids(deck);
    let path = new_path(deck, "ppt/notesSlides/notesSlide");
    let shapes = sp(
        2,
        "Slide Image Placeholder 1",
        "type=\"sldImg\"",
        " noRot=\"1\" noChangeAspect=\"1\"",
        None,
        false,
    ) + &sp(
        3,
        "Notes Placeholder 2",
        "type=\"body\" idx=\"1\"",
        "",
        None,
        true,
    );
    let mut xml: NotesXml = element(&format!(
        "<p:notes><p:cSld>{TREE_START}{shapes}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:notes>"
    ));
    let slide = &deck.slides[i];
    let prefix = format!("n{}", slide.id.trim_start_matches('s'));
    if let Some(t) = xml
        .c_sld
        .as_deref_mut()
        .and_then(|c| c.sp_tree.as_deref_mut())
    {
        for s in &mut t.shapes {
            let n = s.non_visual().and_then(|n| n.id).unwrap_or(0);
            s.set_id(fresh_id(&mut taken, &format!("{prefix}-{n}")));
        }
    }
    let slide_path = slide.path.clone();
    let s = &mut deck.slides[i];
    rel_id(&mut s.rels, "notesSlide", &path);
    s.notes = Some(Part {
        path,
        xml,
        rels: vec![
            rel("notesMaster", &master, "rId1"),
            rel("slide", &slide_path, "rId2"),
        ],
    });
    Ok(())
}

/// The notes page's body: its body placeholder's text.
pub(crate) fn notes_body(deck: &mut Deck, i: usize) -> &mut TextBody {
    let n = deck.slides[i].notes.as_mut().expect("a notes page");
    let tree = n
        .xml
        .c_sld
        .get_or_insert_with(Box::default)
        .sp_tree
        .get_or_insert_with(Box::default);
    let k = tree
        .shapes
        .iter()
        .position(|s| s.placeholder().is_some_and(|p| p.kind() == "body"));
    let k = if let Some(k) = k {
        k
    } else {
        tree.shapes.push(
            super::fragment(&sp(
                99,
                "Notes Placeholder",
                "type=\"body\" idx=\"1\"",
                "",
                None,
                true,
            ))
            .expect("a body"),
        );
        tree.shapes.len() - 1
    };
    match &mut tree.shapes[k] {
        ShapeChoice::Shape(s) => s.tx_body.get_or_insert_with(Box::default),
        _ => unreachable!("a notes body is a shape"),
    }
}

/// An ISO 8601 time from milliseconds since the epoch, as comments write it.
pub(crate) fn iso(ms: i64) -> String {
    let secs = ms.div_euclid(1000);
    let days = secs.div_euclid(86_400);
    let rem = secs.rem_euclid(86_400);
    // Days to a civil date (Howard Hinnant's algorithm).
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = yoe + era * 400 + i64::from(m <= 2);
    format!(
        "{y:04}-{m:02}-{d:02}T{:02}:{:02}:{:02}.{:03}",
        rem / 3600,
        rem % 3600 / 60,
        rem % 60,
        ms.rem_euclid(1000)
    )
}
