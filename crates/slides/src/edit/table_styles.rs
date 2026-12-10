//! `PowerPoint`'s 74 built-in table styles (SLIDES-TABLE-004), by their GUIDs and names in the
//! gallery's order, with their definitions made from each family's pattern in the theme's
//! colours, as `PowerPoint` writes them into the files that use them.

#![allow(clippy::format_push_string)]

use crate::model::Deck;

/// A built-in style: its GUID, name, gallery group, family and colour.
pub(crate) struct Builtin {
    pub id: &'static str,
    pub name: String,
    #[cfg_attr(not(feature = "views"), allow(dead_code))]
    pub group: &'static str,
    family: Family,
    /// The scheme colour it is drawn in (`accent1`…, or the family's own for the plain one),
    /// and Dark Style 2's second.
    color: &'static str,
    second: &'static str,
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum Family {
    NoGrid,
    TableGrid,
    Themed1,
    Themed2,
    Light1,
    Light2,
    Light3,
    Medium1,
    Medium2,
    Medium3,
    Medium4,
    Dark1,
    Dark2,
}

const ACCENTS: [&str; 6] = [
    "accent1", "accent2", "accent3", "accent4", "accent5", "accent6",
];

/// Each family's GUIDs: the plain style first (where it has one), then Accent 1 to 6.
const THEMED1: [&str; 6] = [
    "{3C2FFA5D-87B4-456A-9821-1D502468CF0F}",
    "{284E427A-3D55-4303-BF80-6455036E1DE7}",
    "{69C7853C-536D-4A76-A0AE-DD22124D55A5}",
    "{775DCB02-9BB8-47FD-8907-85C794F793BA}",
    "{35758FB7-9AC5-4552-8A53-C91805E547FA}",
    "{08FB837D-C827-4EFA-A057-4D05807E0F7C}",
];
const THEMED2: [&str; 6] = [
    "{D113A9D2-9D6B-4929-AA2D-F23B5EE8CBE7}",
    "{18603FDC-E32A-4AB5-989C-0864C3EAD2B8}",
    "{306799F8-075E-4A3A-A7F6-7FBC6576F1A4}",
    "{E269D01E-BC32-4049-B463-5C60D7B0CCD2}",
    "{327F97BB-C833-4FB7-BDE5-3F7075034690}",
    "{638B1855-1B75-4FBE-930C-398BA8C253C6}",
];
const LIGHT1: [&str; 7] = [
    "{9D7B26C5-4107-4FEC-AEDC-1716B250EE53}",
    "{3B4B98B0-60AC-42C2-AFA5-B58CD77FA1E5}",
    "{0E3FDE45-AF77-4B5C-9715-49D594BDF05E}",
    "{C083E6E3-FA7D-4D7B-A595-EF9225AFEA82}",
    "{D27102A9-8310-4765-A935-A1911B00CA55}",
    "{5FD0F851-EC5A-4D38-B0AD-8093EC10F338}",
    "{68D230F3-CF80-4859-8CE7-A43EE81993B5}",
];
const LIGHT2: [&str; 7] = [
    "{7E9639D4-E3E2-4D34-9284-5A2195B3D0D7}",
    "{69012ECD-51FC-41F1-AA8D-1B2483CD663E}",
    "{72833802-FEF1-4C79-8D5D-14CF1EAF98D9}",
    "{F2DE63D5-997A-4646-A377-4702673A728D}",
    "{17292A2E-F333-43FB-9621-5CBBE7FDCDCB}",
    "{5A111915-BE36-4E01-A7E5-04B1672EAD38}",
    "{912C8C85-51F0-491E-9774-3900AFEF0FD7}",
];
const LIGHT3: [&str; 7] = [
    "{616DA210-FB5B-4158-B5E0-FEB733F419BA}",
    "{BC89EF96-8CEA-46FF-86C4-4CE0E7609802}",
    "{5DA37D80-6434-44C2-A2D6-F7EFDD36FB0D}",
    "{8799B23B-EC83-4686-B30A-512413B5E67A}",
    "{ED083AE6-46FA-4A59-8FB0-9F97EB10719F}",
    "{BDBED569-4797-4DF1-A0F4-6AAB3CD982D8}",
    "{E8B1032C-EA38-4F05-BA0D-38AFFFC7BED3}",
];
const MEDIUM1: [&str; 7] = [
    "{793D81CF-94F2-401A-BA57-92F5A7B2D0C5}",
    "{B301B821-A1FF-4177-AEE7-76D212191A09}",
    "{9DCAF9ED-07DC-4A11-8D7F-57B35C25682E}",
    "{1FECB4D8-DB02-4DC6-A0A2-4F2EBAE1DC90}",
    "{1E171933-4619-4E11-9A3F-F7608DF75F80}",
    "{FABFCF23-3B69-468F-B69F-88F6DE6A72F2}",
    "{10A1B5D5-9B99-4C35-A422-299274C87663}",
];
const MEDIUM2: [&str; 7] = [
    "{073A0DAA-6AF3-43AB-8588-CEC1D06C72B9}",
    "{5C22544A-7EE6-4342-B048-85BDC9FD1C3A}",
    "{21E4AEA4-8DFA-4A89-87EB-49C32662AFE8}",
    "{F5AB1C69-6EDB-4FF4-983F-18BD219EF322}",
    "{00A15C55-8517-42AA-B614-E9B94910E393}",
    "{7DF18680-E054-41AD-8BC1-D1AEF772440D}",
    "{93296810-A885-4BE3-A3E7-6D5BEEA58F35}",
];
const MEDIUM3: [&str; 7] = [
    "{8EC20E35-A176-4012-BC5E-935CFFF8708E}",
    "{6E25E649-3F16-4E02-A733-19D2CDBF48F0}",
    "{85BE263C-DBD7-4A20-BB59-AAB30ACAA65A}",
    "{EB344D84-9AFB-497E-A393-DC336BA19D2E}",
    "{EB9631B5-78F2-41C9-869B-9F39066F8104}",
    "{74C1A8A3-306A-4EB7-A6B1-4F7E0EB9C5D6}",
    "{2A488322-F2BA-4B5B-9748-0D474271808F}",
];
const MEDIUM4: [&str; 7] = [
    "{D7AC3CCA-C797-4891-BE02-D94E43425B78}",
    "{69CF1AB2-1976-4502-BF36-3FF5EA218861}",
    "{8A107856-5554-42FB-B03E-39F5DBC370BA}",
    "{0505E3EF-67EA-436B-97B2-0124C06EBD24}",
    "{C4B1156A-380E-4F78-BDF5-A606A8083BF9}",
    "{22838BEF-8BB2-4498-84A7-C5851F593DF1}",
    "{16D9F66E-5EB9-4882-86FB-DCBF35E3C3E4}",
];
const DARK1: [&str; 7] = [
    "{E8034E78-7F5D-4C2E-B375-FC64B27BC917}",
    "{125E5076-3810-47DD-B79F-674D7AD40C01}",
    "{37CE84F3-28C3-443E-9E96-99CF82512B78}",
    "{D03447BB-5D67-496B-8E87-E561075AD55C}",
    "{E929F9F4-4A8F-4326-A1B4-22849713DDAB}",
    "{8FD4443E-F989-4FC4-A0C8-D5A2AF1F390B}",
    "{AF606853-7671-496A-8E4F-DF71F8EC918B}",
];
const DARK2: [&str; 4] = [
    "{5202B0CA-FC54-4496-8BCA-5EF66A818D29}",
    "{0660B408-B3CF-4A94-85FC-2B1E0A45F4A2}",
    "{91EBBBCC-DAD2-459C-BE2E-F6DE35CF9A28}",
    "{46F890A9-2807-4EBB-B81D-B2AA78EC7F39}",
];

/// Every built-in style in the gallery's order: Light, Medium, Dark.
pub(crate) fn builtins() -> Vec<Builtin> {
    let mut out = Vec::new();
    let one = |id, name: &str, group, family, color| Builtin {
        id,
        name: name.to_owned(),
        group,
        family,
        color,
        second: "",
    };
    let family = |out: &mut Vec<Builtin>, ids: &[&'static str], name: &str, group, f, plain| {
        let accents = if ids.len() == 7 {
            out.push(one(ids[0], name, group, f, plain));
            &ids[1..]
        } else {
            ids
        };
        for (i, id) in accents.iter().enumerate() {
            out.push(one(
                id,
                &format!("{name} - Accent {}", i + 1),
                group,
                f,
                ACCENTS[i],
            ));
        }
    };
    out.push(one(
        "{2D5ABB26-0587-4C30-8999-92F81FD0307C}",
        "No Style, No Grid",
        "light",
        Family::NoGrid,
        "tx1",
    ));
    family(
        &mut out,
        &THEMED1,
        "Themed Style 1",
        "light",
        Family::Themed1,
        "dk1",
    );
    out.push(one(
        "{5940675A-B579-460E-94D1-54222C63F5DA}",
        "No Style, Table Grid",
        "light",
        Family::TableGrid,
        "tx1",
    ));
    family(
        &mut out,
        &THEMED2,
        "Themed Style 2",
        "light",
        Family::Themed2,
        "dk1",
    );
    family(
        &mut out,
        &LIGHT1,
        "Light Style 1",
        "light",
        Family::Light1,
        "tx1",
    );
    family(
        &mut out,
        &LIGHT2,
        "Light Style 2",
        "light",
        Family::Light2,
        "tx1",
    );
    family(
        &mut out,
        &LIGHT3,
        "Light Style 3",
        "light",
        Family::Light3,
        "tx1",
    );
    family(
        &mut out,
        &MEDIUM1,
        "Medium Style 1",
        "medium",
        Family::Medium1,
        "dk1",
    );
    family(
        &mut out,
        &MEDIUM2,
        "Medium Style 2",
        "medium",
        Family::Medium2,
        "dk1",
    );
    family(
        &mut out,
        &MEDIUM3,
        "Medium Style 3",
        "medium",
        Family::Medium3,
        "dk1",
    );
    family(
        &mut out,
        &MEDIUM4,
        "Medium Style 4",
        "medium",
        Family::Medium4,
        "dk1",
    );
    family(
        &mut out,
        &DARK1,
        "Dark Style 1",
        "dark",
        Family::Dark1,
        "dk1",
    );
    let pairs = [
        ("dk1", "dk1"),
        ("accent1", "accent2"),
        ("accent3", "accent4"),
        ("accent5", "accent6"),
    ];
    for (i, (id, (a, b))) in DARK2.iter().zip(pairs).enumerate() {
        let name = if i == 0 {
            "Dark Style 2".to_owned()
        } else {
            format!("Dark Style 2 - Accent {}/Accent {}", i * 2 - 1, i * 2)
        };
        out.push(Builtin {
            id,
            name,
            group: "dark",
            family: Family::Dark2,
            color: a,
            second: b,
        });
    }
    out
}

fn clr(c: &str, mods: &str) -> String {
    format!("<a:schemeClr val=\"{c}\">{mods}</a:schemeClr>").replace("\"></a:schemeClr>", "\"/>")
}

fn tint(c: &str, v: u32) -> String {
    clr(c, &format!("<a:tint val=\"{v}\"/>"))
}

fn shade(c: &str, v: u32) -> String {
    clr(c, &format!("<a:shade val=\"{v}\"/>"))
}

fn alpha(c: &str, v: u32) -> String {
    clr(c, &format!("<a:alpha val=\"{v}\"/>"))
}

fn fill(color: &str) -> String {
    format!("<a:fill><a:solidFill>{color}</a:solidFill></a:fill>")
}

const NO_FILL: &str = "<a:fill><a:noFill/></a:fill>";

fn ln(w: u32, color: &str) -> String {
    format!("<a:ln w=\"{w}\" cmpd=\"sng\"><a:solidFill>{color}</a:solidFill></a:ln>")
}

const NO_LINE: &str = "<a:ln><a:noFill/></a:ln>";

/// Borders: each side with its line.
fn borders(sides: &[(&str, &str)]) -> String {
    sides
        .iter()
        .map(|(side, line)| format!("<a:{side}>{line}</a:{side}>"))
        .collect()
}

fn all_borders(line: &str) -> String {
    borders(&[
        ("left", line),
        ("right", line),
        ("top", line),
        ("bottom", line),
        ("insideH", line),
        ("insideV", line),
    ])
}

/// The whole table's text: the minor font in a colour.
fn text(bold: bool, color: &str) -> String {
    format!(
        "<a:tcTxStyle{}><a:fontRef idx=\"minor\"><a:prstClr val=\"black\"/></a:fontRef>{color}</a:tcTxStyle>",
        if bold { " b=\"on\"" } else { "" }
    )
}

const BOLD: &str = "<a:tcTxStyle b=\"on\"/>";

fn part(name: &str, text: &str, borders: &str, fill: &str) -> String {
    let bdr = if borders.is_empty() {
        "<a:tcBdr/>".to_owned()
    } else {
        format!("<a:tcBdr>{borders}</a:tcBdr>")
    };
    format!("<a:{name}>{text}<a:tcStyle>{bdr}{fill}</a:tcStyle></a:{name}>")
}

/// A style's parts in the schema's order.
struct Parts {
    whole: String,
    band_h: String,
    band_v: String,
    last_col: String,
    first_col: String,
    last_row: String,
    first_row: String,
}

impl Parts {
    fn xml(&self) -> String {
        format!(
            "{}{}{}{}{}{}{}{}{}",
            self.whole,
            self.band_h,
            part("band2H", "", "", ""),
            self.band_v,
            part("band2V", "", "", ""),
            self.last_col,
            self.first_col,
            self.last_row,
            self.first_row,
        )
    }
}

/// A built-in style's definition, `a:tblStyle`.
pub(crate) fn definition(b: &Builtin) -> String {
    let c = b.color;
    let col = clr(c, "");
    let lt1 = clr("lt1", "");
    let dk1 = clr("dk1", "");
    let bands = |f: &str| (part("band1H", "", "", f), part("band1V", "", "", f));
    let strong = |name: &str| part(name, BOLD, "", "");
    let parts = match b.family {
        Family::NoGrid => Parts {
            whole: part(
                "wholeTbl",
                &text(false, &clr("tx1", "")),
                &all_borders(NO_LINE),
                NO_FILL,
            ),
            band_h: part("band1H", "", "", ""),
            band_v: part("band1V", "", "", ""),
            last_col: strong("lastCol"),
            first_col: strong("firstCol"),
            last_row: strong("lastRow"),
            first_row: strong("firstRow"),
        },
        Family::TableGrid => {
            return format!(
                "<a:tblStyle styleId=\"{}\" styleName=\"{}\">{}</a:tblStyle>",
                b.id,
                b.name,
                part(
                    "wholeTbl",
                    &text(false, &clr("tx1", "")),
                    &all_borders(&ln(12_700, &clr("tx1", ""))),
                    NO_FILL
                )
            );
        }
        Family::Themed1 => {
            let (h, v) = bands(&fill(&alpha(c, 40_000)));
            Parts {
                whole: part(
                    "wholeTbl",
                    &text(false, &dk1),
                    &all_borders(&ln(12_700, &col)),
                    NO_FILL,
                ),
                band_h: h,
                band_v: v,
                last_col: strong("lastCol"),
                first_col: strong("firstCol"),
                last_row: part(
                    "lastRow",
                    BOLD,
                    &borders(&[("top", &ln(25_400, &col))]),
                    NO_FILL,
                ),
                first_row: part("firstRow", &text(true, &lt1), "", &fill(&col)),
            }
        }
        Family::Themed2 => {
            let (h, v) = bands(&fill(&alpha("lt1", 20_000)));
            let outer = ln(12_700, &tint(c, 50_000));
            let inner = ln(12_700, &lt1);
            Parts {
                whole: part(
                    "wholeTbl",
                    &text(false, &lt1),
                    &borders(&[
                        ("left", &outer),
                        ("right", &outer),
                        ("top", &outer),
                        ("bottom", &outer),
                        ("insideH", &inner),
                        ("insideV", &inner),
                    ]),
                    &fill(&col),
                ),
                band_h: h,
                band_v: v,
                last_col: strong("lastCol"),
                first_col: strong("firstCol"),
                last_row: part("lastRow", BOLD, &borders(&[("top", &ln(25_400, &lt1))]), ""),
                first_row: part(
                    "firstRow",
                    BOLD,
                    &borders(&[("bottom", &ln(25_400, &lt1))]),
                    "",
                ),
            }
        }
        Family::Light1 => {
            let (h, v) = bands(&fill(&alpha(c, 20_000)));
            let line = ln(12_700, &col);
            Parts {
                whole: part(
                    "wholeTbl",
                    &text(false, &clr("tx1", "")),
                    &borders(&[
                        ("left", NO_LINE),
                        ("right", NO_LINE),
                        ("top", &line),
                        ("bottom", &line),
                        ("insideH", NO_LINE),
                        ("insideV", NO_LINE),
                    ]),
                    NO_FILL,
                ),
                band_h: h,
                band_v: v,
                last_col: strong("lastCol"),
                first_col: strong("firstCol"),
                last_row: part("lastRow", BOLD, &borders(&[("top", &line)]), NO_FILL),
                first_row: part("firstRow", BOLD, &borders(&[("bottom", &line)]), NO_FILL),
            }
        }
        Family::Light2 => {
            let line = ln(12_700, &col);
            Parts {
                whole: part(
                    "wholeTbl",
                    &text(false, &clr("tx1", "")),
                    &borders(&[
                        ("left", &line),
                        ("right", &line),
                        ("top", &line),
                        ("bottom", &line),
                        ("insideH", NO_LINE),
                        ("insideV", NO_LINE),
                    ]),
                    NO_FILL,
                ),
                band_h: part(
                    "band1H",
                    "",
                    &borders(&[("top", &line), ("bottom", &line)]),
                    "",
                ),
                band_v: part(
                    "band1V",
                    "",
                    &borders(&[("left", &line), ("right", &line)]),
                    "",
                ),
                last_col: strong("lastCol"),
                first_col: strong("firstCol"),
                last_row: part(
                    "lastRow",
                    BOLD,
                    &borders(&[("top", &ln(38_100, &col))]),
                    NO_FILL,
                ),
                first_row: part("firstRow", &text(true, &clr("bg1", "")), "", &fill(&col)),
            }
        }
        Family::Light3 => {
            let line = ln(12_700, &col);
            let (h, v) = bands(&fill(&alpha(c, 20_000)));
            Parts {
                whole: part(
                    "wholeTbl",
                    &text(false, &clr("tx1", "")),
                    &all_borders(&line),
                    NO_FILL,
                ),
                band_h: h,
                band_v: v,
                last_col: strong("lastCol"),
                first_col: strong("firstCol"),
                last_row: part(
                    "lastRow",
                    BOLD,
                    &borders(&[("top", &ln(38_100, &col))]),
                    NO_FILL,
                ),
                first_row: part(
                    "firstRow",
                    &text(true, &col),
                    &borders(&[("bottom", &ln(25_400, &col))]),
                    NO_FILL,
                ),
            }
        }
        Family::Medium1 => {
            let line = ln(12_700, &col);
            let (h, v) = bands(&fill(&tint(c, 20_000)));
            Parts {
                whole: part(
                    "wholeTbl",
                    &text(false, &dk1),
                    &borders(&[
                        ("left", &line),
                        ("right", &line),
                        ("top", &line),
                        ("bottom", &line),
                        ("insideH", &line),
                        ("insideV", NO_LINE),
                    ]),
                    &fill(&lt1),
                ),
                band_h: h,
                band_v: v,
                last_col: strong("lastCol"),
                first_col: strong("firstCol"),
                last_row: part(
                    "lastRow",
                    BOLD,
                    &borders(&[("top", &ln(50_800, &col))]),
                    &fill(&lt1),
                ),
                first_row: part("firstRow", &text(true, &lt1), "", &fill(&col)),
            }
        }
        Family::Medium2 => {
            let (h, v) = bands(&fill(&tint(c, 40_000)));
            let solid = |name: &str, bdr: &str| part(name, &text(true, &lt1), bdr, &fill(&col));
            Parts {
                whole: part(
                    "wholeTbl",
                    &text(false, &dk1),
                    &all_borders(&ln(12_700, &lt1)),
                    &fill(&tint(c, 20_000)),
                ),
                band_h: h,
                band_v: v,
                last_col: solid("lastCol", ""),
                first_col: solid("firstCol", ""),
                last_row: solid("lastRow", &borders(&[("top", &ln(38_100, &lt1))])),
                first_row: solid("firstRow", &borders(&[("bottom", &ln(38_100, &lt1))])),
            }
        }
        Family::Medium3 => {
            let rule = ln(25_400, &dk1);
            let (h, v) = bands(&fill(&tint("dk1", 20_000)));
            let solid = |name: &str| part(name, &text(true, &lt1), "", &fill(&col));
            Parts {
                whole: part(
                    "wholeTbl",
                    &text(false, &dk1),
                    &borders(&[
                        ("left", NO_LINE),
                        ("right", NO_LINE),
                        ("top", &rule),
                        ("bottom", &rule),
                        ("insideH", NO_LINE),
                        ("insideV", NO_LINE),
                    ]),
                    &fill(&lt1),
                ),
                band_h: h,
                band_v: v,
                last_col: solid("lastCol"),
                first_col: solid("firstCol"),
                last_row: part(
                    "lastRow",
                    BOLD,
                    &borders(&[("top", &ln(38_100, &dk1))]),
                    &fill(&lt1),
                ),
                first_row: part(
                    "firstRow",
                    &text(true, &lt1),
                    &borders(&[("bottom", &ln(38_100, &dk1))]),
                    &fill(&col),
                ),
            }
        }
        Family::Medium4 => {
            let (h, v) = bands(&fill(&tint(c, 40_000)));
            Parts {
                whole: part(
                    "wholeTbl",
                    &text(false, &dk1),
                    &all_borders(&ln(12_700, &col)),
                    &fill(&tint(c, 20_000)),
                ),
                band_h: h,
                band_v: v,
                last_col: strong("lastCol"),
                first_col: strong("firstCol"),
                last_row: part(
                    "lastRow",
                    BOLD,
                    &borders(&[("top", &ln(25_400, &col))]),
                    &fill(&tint(c, 20_000)),
                ),
                first_row: part("firstRow", &text(true, &col), "", &fill(&tint(c, 20_000))),
            }
        }
        Family::Dark1 => {
            let (h, v) = bands(&fill(&shade(c, 40_000)));
            let edge = ln(38_100, &lt1);
            Parts {
                whole: part("wholeTbl", &text(false, &lt1), "", &fill(&shade(c, 20_000))),
                band_h: h,
                band_v: v,
                last_col: part(
                    "lastCol",
                    BOLD,
                    &borders(&[("left", &edge)]),
                    &fill(&shade(c, 60_000)),
                ),
                first_col: part(
                    "firstCol",
                    BOLD,
                    &borders(&[("right", &edge)]),
                    &fill(&shade(c, 60_000)),
                ),
                last_row: part(
                    "lastRow",
                    BOLD,
                    &borders(&[("top", &edge)]),
                    &fill(&shade(c, 20_000)),
                ),
                first_row: part(
                    "firstRow",
                    BOLD,
                    &borders(&[("bottom", &edge)]),
                    &fill(&dk1),
                ),
            }
        }
        Family::Dark2 => {
            let (h, v) = bands(&fill(&tint(c, 40_000)));
            Parts {
                whole: part("wholeTbl", &text(false, &dk1), "", &fill(&tint(c, 20_000))),
                band_h: h,
                band_v: v,
                last_col: strong("lastCol"),
                first_col: strong("firstCol"),
                last_row: part(
                    "lastRow",
                    BOLD,
                    &borders(&[("top", &ln(50_800, &dk1))]),
                    &fill(&tint(c, 20_000)),
                ),
                first_row: part("firstRow", &text(true, &lt1), "", &fill(&clr(b.second, ""))),
            }
        }
    };
    format!(
        "<a:tblStyle styleId=\"{}\" styleName=\"{}\">{}</a:tblStyle>",
        b.id,
        b.name,
        parts.xml()
    )
}

/// Puts a built-in style's definition into the deck's table styles, when it is a built-in the
/// deck does not hold yet. Answers whether the deck holds the style now.
pub(crate) fn ensure(deck: &mut Deck, id: &str) -> bool {
    let held = |deck: &Deck| {
        deck.table_styles.as_ref().is_some_and(|p| {
            p.xml
                .styles
                .iter()
                .any(|s| s.style_id.as_deref() == Some(id))
        })
    };
    if held(deck) {
        return true;
    }
    let Some(b) = builtins().into_iter().find(|b| b.id == id) else {
        return false;
    };
    // The part, as a new table makes it.
    if deck.table_styles.is_none() {
        crate::model::rel_id(
            &mut std::sync::Arc::make_mut(&mut deck.presentation).rels,
            "tableStyles",
            "ppt/tableStyles.xml",
        );
    }
    let part = deck.table_styles.get_or_insert_with(|| {
        std::sync::Arc::new(crate::model::Part {
            path: "ppt/tableStyles.xml".into(),
            xml: usual_drawingml::table::TableStyleList {
                def: Some("{5C22544A-7EE6-4342-B048-85BDC9FD1C3A}".into()),
                ..Default::default()
            },
            rels: Vec::new(),
        })
    });
    std::sync::Arc::make_mut(part)
        .xml
        .styles
        .push(super::element(&definition(&b)));
    true
}
