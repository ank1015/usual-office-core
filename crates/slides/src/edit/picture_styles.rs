//! Picture Styles (SLIDES-SHAPE-011): `setPictureStyle` gives a picture one of the gallery's 28
//! looks (its outline, shape, effects and 3D), or takes them all off.

use super::{at_mut, locate};
use crate::Error;
use crate::model::Deck;
use crate::pml::ShapeChoice;
use usual_drawingml::props::ShapeProps;

/// The gallery's names, in its order.
#[cfg_attr(not(feature = "views"), allow(dead_code))]
pub const NAMES: [&str; 28] = [
    "Simple Frame, White",
    "Beveled Matte, White",
    "Metal Frame",
    "Drop Shadow Rectangle",
    "Reflected Rounded Rectangle",
    "Soft Edge Rectangle",
    "Double Frame, Black",
    "Thick Matte, Black",
    "Simple Frame, Black",
    "Beveled Oval, Black",
    "Compound Frame, Black",
    "Moderate Frame, Black",
    "Center Shadow Rectangle",
    "Rounded Diagonal Corner, White",
    "Snip Diagonal Corner, White",
    "Moderate Frame, White",
    "Rotated, White",
    "Perspective Shadow, White",
    "Relaxed Perspective, White",
    "Soft Edge Oval",
    "Bevel Rectangle",
    "Bevel Perspective",
    "Reflected Perspective Right",
    "Bevel Perspective Left, White",
    "Reflected Bevel, Black",
    "Reflected Bevel, White",
    "Metal Rounded Rectangle",
    "Metal Oval",
];

const WHITE: &str = "<a:solidFill><a:srgbClr val=\"FFFFFF\"/></a:solidFill>";
const BLACK: &str = "<a:solidFill><a:srgbClr val=\"000000\"/></a:solidFill>";
const METAL: &str = "<a:gradFill rotWithShape=\"1\"><a:gsLst><a:gs pos=\"0\"><a:srgbClr val=\"F2F2F2\"/></a:gs><a:gs pos=\"50000\"><a:srgbClr val=\"8C8C8C\"/></a:gs><a:gs pos=\"100000\"><a:srgbClr val=\"D9D9D9\"/></a:gs></a:gsLst><a:lin ang=\"2700000\" scaled=\"0\"/></a:gradFill>";

fn geometry(prst: &str) -> String {
    format!("<a:prstGeom prst=\"{prst}\"><a:avLst/></a:prstGeom>")
}

/// An outline `w` points wide.
fn line(w: f64, fill: &str, compound: &str) -> String {
    let w = (w * 12_700.0).round();
    format!("<a:ln w=\"{w}\" cap=\"sq\" cmpd=\"{compound}\">{fill}<a:miter lim=\"800000\"/></a:ln>")
}

/// A black outer shadow: blur and distance in points, direction in degrees, opacity 0 to 1.
fn shadow(blur: f64, dist: f64, dir: f64, alpha: f64) -> String {
    format!(
        "<a:outerShdw blurRad=\"{}\" dist=\"{}\" dir=\"{}\" algn=\"tl\" rotWithShape=\"0\"><a:srgbClr val=\"000000\"><a:alpha val=\"{}\"/></a:srgbClr></a:outerShdw>",
        (blur * 12_700.0).round(),
        (dist * 12_700.0).round(),
        (dir * 60_000.0).round(),
        (alpha * 100_000.0).round()
    )
}

const REFLECTION: &str = "<a:reflection blurRad=\"6350\" stA=\"50000\" endA=\"300\" endPos=\"55500\" dist=\"0\" dir=\"5400000\" sy=\"-100000\" algn=\"bl\" rotWithShape=\"0\"/>";

fn soft(rad: f64) -> String {
    format!("<a:softEdge rad=\"{}\"/>", (rad * 12_700.0).round())
}

fn effects(list: &[String]) -> String {
    format!("<a:effectLst>{}</a:effectLst>", list.concat())
}

/// The camera, turned by `lat`, `lon` and `rev` degrees, and the bevel's width and height in
/// points.
fn three_d(turn: Option<(f64, f64, f64)>, bevel: Option<(f64, f64)>) -> String {
    let camera = match turn {
        None => "<a:camera prst=\"orthographicFront\"/>".to_owned(),
        Some((lat, lon, rev)) => format!(
            "<a:camera prst=\"perspectiveFront\"><a:rot lat=\"{}\" lon=\"{}\" rev=\"{}\"/></a:camera>",
            (lat * 60_000.0).round(),
            (lon * 60_000.0).round(),
            (rev * 60_000.0).round()
        ),
    };
    let sp3d = bevel.map_or_else(
        || "<a:sp3d/>".to_owned(),
        |(w, h)| {
            format!(
                "<a:sp3d><a:bevelT w=\"{}\" h=\"{}\"/></a:sp3d>",
                (w * 12_700.0).round(),
                (h * 12_700.0).round()
            )
        },
    );
    format!("<a:scene3d>{camera}<a:lightRig rig=\"threePt\" dir=\"t\"/></a:scene3d>{sp3d}")
}

/// Each style's `a:spPr` children after the fill: shape, outline, effects and 3D.
fn style(n: usize) -> Option<String> {
    let rect = geometry("rect");
    let frame = |w: f64, fill: &str| line(w, fill, "sng");
    let drop = shadow(4.0, 1.5, 90.0, 0.4);
    let s = |g: &str, l: &str, fx: &[String], d3: &str| format!("{g}{l}{}{d3}", effects(fx));
    Some(match n {
        0 => s(&rect, &frame(7.0, WHITE), &[drop], ""),
        1 => s(
            &rect,
            &frame(15.0, WHITE),
            &[shadow(4.0, 0.0, 0.0, 0.4)],
            &three_d(None, Some((6.5, 3.0))),
        ),
        2 => s(
            &rect,
            &frame(7.0, METAL),
            &[shadow(4.0, 3.0, 45.0, 0.4)],
            &three_d(None, Some((4.0, 2.0))),
        ),
        3 => s(&rect, "", &[shadow(8.5, 5.5, 45.0, 0.6)], ""),
        4 => s(&geometry("roundRect"), "", &[REFLECTION.into()], ""),
        5 => s(&rect, "", &[soft(9.0)], ""),
        6 => s(&rect, &line(8.0, BLACK, "dbl"), &[drop], ""),
        7 => s(
            &rect,
            &frame(20.0, BLACK),
            &[shadow(1.0, 5.0, 45.0, 0.4)],
            "",
        ),
        8 => s(&rect, &frame(7.0, BLACK), &[drop], ""),
        9 => s(
            &geometry("ellipse"),
            &frame(5.0, BLACK),
            &[shadow(5.0, 9.0, 90.0, 0.35)],
            &three_d(None, Some((5.0, 2.5))),
        ),
        10 => s(&rect, &line(6.0, BLACK, "thinThick"), &[drop], ""),
        11 => s(
            &rect,
            &frame(10.0, BLACK),
            &[shadow(4.0, 3.0, 45.0, 0.4)],
            "",
        ),
        12 => s(
            &rect,
            &frame(1.0, METAL),
            &[shadow(15.0, 0.0, 0.0, 0.6)],
            "",
        ),
        13 => s(&geometry("round2DiagRect"), &frame(7.0, WHITE), &[drop], ""),
        14 => s(&geometry("snip2DiagRect"), &frame(7.0, WHITE), &[drop], ""),
        15 => s(
            &rect,
            &frame(10.0, WHITE),
            &[shadow(4.0, 3.0, 45.0, 0.4)],
            "",
        ),
        16 => s(
            &rect,
            &frame(6.0, WHITE),
            &[shadow(4.0, 3.0, 45.0, 0.4)],
            &three_d(Some((0.0, 0.0, 6.0)), None),
        ),
        17 => s(
            &rect,
            &frame(7.0, WHITE),
            &[shadow(6.0, 6.0, 135.0, 0.3)],
            "",
        ),
        18 => s(
            &rect,
            &frame(6.0, WHITE),
            &[shadow(4.0, 3.0, 90.0, 0.35)],
            &three_d(Some((340.0, 10.0, 0.0)), None),
        ),
        19 => s(&geometry("ellipse"), "", &[soft(9.0)], ""),
        20 => s(
            &rect,
            "",
            &[shadow(4.0, 3.0, 45.0, 0.4)],
            &three_d(None, Some((9.0, 4.0))),
        ),
        21 => s(
            &geometry("roundRect"),
            "",
            &[shadow(4.0, 3.0, 45.0, 0.4)],
            &three_d(Some((15.0, 345.0, 350.0)), Some((7.0, 3.5))),
        ),
        22 => s(
            &rect,
            "",
            &[REFLECTION.into()],
            &three_d(Some((5.0, 20.0, 0.0)), None),
        ),
        23 => s(
            &rect,
            &frame(6.0, WHITE),
            &[shadow(4.0, 3.0, 45.0, 0.4)],
            &three_d(Some((5.0, 340.0, 0.0)), Some((5.0, 2.5))),
        ),
        24 => s(
            &geometry("roundRect"),
            &frame(6.0, BLACK),
            &[REFLECTION.into()],
            &three_d(None, Some((5.0, 2.5))),
        ),
        25 => s(
            &rect,
            &frame(6.0, WHITE),
            &[REFLECTION.into()],
            &three_d(None, Some((5.0, 2.5))),
        ),
        26 => s(
            &geometry("roundRect"),
            &frame(7.0, METAL),
            &[shadow(4.0, 3.0, 45.0, 0.4)],
            &three_d(None, Some((5.0, 2.5))),
        ),
        27 => s(
            &geometry("ellipse"),
            &frame(7.0, METAL),
            &[shadow(4.0, 3.0, 45.0, 0.4)],
            &three_d(None, Some((5.0, 2.5))),
        ),
        _ => return None,
    })
}

/// `setPictureStyle`: style `n` (0 to 27) replaces the picture's shape, outline, effects and
/// 3D; none takes them off and makes it a rectangle again.
pub(crate) fn apply(deck: &mut Deck, shape: &str, n: Option<usize>) -> Result<(), Error> {
    let xml = match n {
        Some(n) => style(n)
            .ok_or_else(|| Error::invalid(format!("Pictures have 28 styles, 0 to 27, not {n}")))?,
        None => geometry("rect"),
    };
    let look: ShapeProps = super::element(&format!("<p:spPr>{xml}</p:spPr>"));
    let loc = locate(deck, shape)?;
    let ShapeChoice::Picture(p) = at_mut(deck, &loc) else {
        return Err(Error::invalid(format!("{shape:?} is not a picture")));
    };
    let props = p.sp_pr.get_or_insert_with(Box::default);
    props.geometry = look.geometry;
    props.ln = look.ln;
    props.effects = look.effects;
    props.scene3d = look.scene3d;
    props.sp3d = look.sp3d;
    Ok(())
}
