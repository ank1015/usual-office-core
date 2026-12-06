use super::{Omissions, SpreadsheetElement};
use usual_ooxml::xml::{Attribute, Element, Node};

// SpreadsheetML indexes light1/dark1 and light2/dark2 before the six accents.
const KEYS: [&str; 12] = [
    "lt1", "dk1", "lt2", "dk2", "accent1", "accent2", "accent3", "accent4", "accent5", "accent6",
    "hlink", "folHlink",
];
const OFFICE: [&str; 12] = [
    "FFFFFF", "000000", "EEECE1", "1F497D", "4F81BD", "C0504D", "9BBB59", "8064A2", "4BACC6",
    "F79646", "0000FF", "800080",
];
const INDEXED: &str = "000000 FFFFFF FF0000 00FF00 0000FF FFFF00 FF00FF 00FFFF 000000 FFFFFF FF0000 00FF00 0000FF FFFF00 FF00FF 00FFFF 800000 008000 000080 808000 800080 008080 C0C0C0 808080 9999FF 993366 FFFFCC CCFFFF 660066 FF8080 0066CC CCCCFF 000080 FF00FF FFFF00 00FFFF 800080 800000 008080 0000FF 00CCFF CCFFFF CCFFCC FFFF99 99CCFF FF99CC CC99FF FFCC99 3366FF 33CCCC 99CC00 FFCC00 FF9900 FF6600 666699 969696 003366 339966 003300 333300 993300 993366 333399 333333";
pub(super) struct Palette {
    theme: Vec<String>,
    indexed: Vec<String>,
}
impl Palette {
    pub fn new(theme: Option<&Element>, styles: Option<&Element>) -> Self {
        let drawing = super::drawings::DML;
        let scheme = theme
            .and_then(|t| t.child(drawing, "themeElements"))
            .and_then(|e| e.child(drawing, "clrScheme"));
        let theme = KEYS
            .iter()
            .zip(OFFICE)
            .map(|(k, default)| {
                scheme
                    .and_then(|s| s.child(drawing, k))
                    .and_then(|c| c.elements().next())
                    .and_then(|rgb| rgb.a("lastClr").or_else(|| rgb.a("val")))
                    .unwrap_or(default)
                    .to_owned()
            })
            .collect();
        let indexed = styles
            .and_then(|s| s.child_s("colors"))
            .and_then(|c| c.child_s("indexedColors"))
            .map_or_else(
                || INDEXED.split(' ').map(str::to_owned).collect(),
                |c| {
                    c.children_s("rgbColor")
                        .filter_map(|c| c.a("rgb").map(str::to_owned))
                        .collect()
                },
            );
        Self { theme, indexed }
    }
    /// The theme's colours as `#rrggbb`, in the order cells' colours index them.
    pub fn theme_colors(&self) -> Vec<String> {
        self.theme
            .iter()
            .map(|raw| {
                let raw = raw
                    .strip_prefix("FF")
                    .filter(|s| s.len() == 6)
                    .unwrap_or(raw);
                if raw.len() == 6 && raw.bytes().all(|b| b.is_ascii_hexdigit()) {
                    format!("#{}", raw.to_ascii_lowercase())
                } else {
                    "#000000".into()
                }
            })
            .collect()
    }
    pub fn resolve(&self, e: &mut Element, omitted: &mut Omissions) {
        if e.a("rgb").is_none()
            && matches!(
                e.name.as_str(),
                "color" | "fgColor" | "bgColor" | "tabColor"
            )
        {
            let color = |key, colors: &Vec<String>| {
                e.a(key)
                    .and_then(|s| s.parse::<usize>().ok())
                    .and_then(|i| colors.get(i))
                    .cloned()
            };
            if let Some(raw) =
                color("theme", &self.theme).or_else(|| color("indexed", &self.indexed))
            {
                let raw = raw
                    .strip_prefix("FF")
                    .filter(|s| s.len() == 6)
                    .unwrap_or(&raw);
                let tint = e
                    .a("tint")
                    .and_then(|s| s.parse::<f64>().ok())
                    .unwrap_or(0.)
                    .clamp(-1., 1.);
                if let Ok(rgb) = u32::from_str_radix(raw, 16) {
                    e.attributes.push(Attribute {
                        ns: "".into(),
                        name: "rgb".into(),
                        value: format!("{:06X}", tinted(rgb, tint)),
                    });
                }
            } else if e.a("indexed").is_some_and(|s| s != "64" && s != "65") {
                omitted.insert("unknown indexed colour".into());
            }
        }
        for child in &mut e.children {
            if let Node::Element(el) = child {
                self.resolve(el, omitted);
            }
        }
    }
}
// Excel applies tint to HLS luminance, leaving hue and saturation fixed.
#[allow(clippy::cast_sign_loss)]
fn tinted(rgb: u32, tint: f64) -> u32 {
    if tint == 0. {
        return rgb & 0x00ff_ffff;
    }
    let channel = |shift: u32| f64::from((rgb >> shift) & 255) / 255.;
    let values = [channel(16), channel(8), channel(0)];
    let lo = values.into_iter().fold(1., f64::min);
    let hi = values.into_iter().fold(0., f64::max);
    let l = (lo + hi) * 0.5;
    let chroma = hi - lo;
    let new_l = if tint < 0. {
        l * (1. + tint)
    } else {
        l + (1. - l) * tint
    };
    let sat = if chroma == 0. {
        0.
    } else {
        chroma / (1. - (2. * l - 1.).abs())
    };
    let new_chroma = (1. - (2. * new_l - 1.).abs()) * sat;
    values.into_iter().fold(0, |acc, c| {
        let value = if chroma == 0. {
            new_l
        } else {
            new_l + (c - l) * new_chroma / chroma
        };
        (acc << 8) | ((255. * value.clamp(0., 1.)).round() as u32)
    })
}
