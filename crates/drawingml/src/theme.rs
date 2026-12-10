//! Themes (ECMA-376 Part 1, §20.1.6): the colour scheme, the font scheme, the format scheme's
//! style matrix, and object defaults.

use crate::color::{ColorHolder, Rgba};
use crate::props::{Effects, Fill, Line, Scene3d, Shape3d, ShapeProps, ShapeStyle};
use crate::text::{BodyProps, ListStyle, TextFont};
use crate::xml_element;

xml_element! {
    /// `a:clrScheme`: the twelve colours.
    pub struct ColorScheme {
        attrs { name: String = "name" }
        children {
            dk1: Option<Box<ColorHolder>> = one "a:dk1",
            lt1: Option<Box<ColorHolder>> = one "a:lt1",
            dk2: Option<Box<ColorHolder>> = one "a:dk2",
            lt2: Option<Box<ColorHolder>> = one "a:lt2",
            accent1: Option<Box<ColorHolder>> = one "a:accent1",
            accent2: Option<Box<ColorHolder>> = one "a:accent2",
            accent3: Option<Box<ColorHolder>> = one "a:accent3",
            accent4: Option<Box<ColorHolder>> = one "a:accent4",
            accent5: Option<Box<ColorHolder>> = one "a:accent5",
            accent6: Option<Box<ColorHolder>> = one "a:accent6",
            hlink: Option<Box<ColorHolder>> = one "a:hlink",
            fol_hlink: Option<Box<ColorHolder>> = one "a:folHlink",
        }
    }
}

impl ColorScheme {
    /// A colour by its scheme name (`dk1` … `folHlink`), worked out on its own.
    pub fn get(&self, name: &str) -> Option<Rgba> {
        struct Alone;
        impl crate::color::ColorContext for Alone {
            fn scheme(&self, _: &str) -> Option<Rgba> {
                None
            }
        }
        let holder = match name {
            "dk1" => &self.dk1,
            "lt1" => &self.lt1,
            "dk2" => &self.dk2,
            "lt2" => &self.lt2,
            "accent1" => &self.accent1,
            "accent2" => &self.accent2,
            "accent3" => &self.accent3,
            "accent4" => &self.accent4,
            "accent5" => &self.accent5,
            "accent6" => &self.accent6,
            "hlink" => &self.hlink,
            "folHlink" => &self.fol_hlink,
            _ => return None,
        };
        Some(holder.as_ref()?.color.as_ref()?.resolve(&Alone))
    }
}

xml_element! {
    /// `a:font`: a family for a script (`Jpan`, `Hans`, …).
    pub struct ScriptFont {
        attrs { script: String = "script", typeface: String = "typeface" }
        children {}
    }
}

xml_element! {
    /// `a:majorFont`, `a:minorFont`.
    pub struct FontCollection {
        attrs {}
        children {
            latin: Option<Box<TextFont>> = one "a:latin",
            ea: Option<Box<TextFont>> = one "a:ea",
            cs: Option<Box<TextFont>> = one "a:cs",
            fonts: Vec<ScriptFont> = many "a:font",
        }
    }
}

xml_element! {
    /// `a:fontScheme`.
    pub struct FontScheme {
        attrs { name: String = "name" }
        children {
            major: Option<Box<FontCollection>> = one "a:majorFont",
            minor: Option<Box<FontCollection>> = one "a:minorFont",
        }
    }
}

xml_element! {
    /// `a:fillStyleLst`, `a:bgFillStyleLst`.
    pub struct FillList {
        attrs {}
        children { fills: Vec<Fill> = choices }
    }
}

xml_element! {
    /// `a:lnStyleLst`.
    pub struct LineList {
        attrs {}
        children { lines: Vec<Line> = many "a:ln" }
    }
}

xml_element! {
    /// `a:effectStyle`.
    pub struct EffectStyle {
        attrs {}
        children {
            effects: Option<Box<Effects>> = choice,
            scene3d: Option<Box<Scene3d>> = one "a:scene3d",
            sp3d: Option<Box<Shape3d>> = one "a:sp3d",
        }
    }
}

xml_element! {
    /// `a:effectStyleLst`.
    pub struct EffectStyleList {
        attrs {}
        children { styles: Vec<EffectStyle> = many "a:effectStyle" }
    }
}

xml_element! {
    /// `a:fmtScheme`: the style matrix.
    pub struct FormatScheme {
        attrs { name: String = "name" }
        children {
            fill_styles: Option<Box<FillList>> = one "a:fillStyleLst",
            line_styles: Option<Box<LineList>> = one "a:lnStyleLst",
            effect_styles: Option<Box<EffectStyleList>> = one "a:effectStyleLst",
            bg_fill_styles: Option<Box<FillList>> = one "a:bgFillStyleLst",
        }
    }
}

xml_element! {
    /// `a:themeElements`.
    pub struct ThemeElements {
        attrs {}
        children {
            colors: Option<Box<ColorScheme>> = one "a:clrScheme",
            fonts: Option<Box<FontScheme>> = one "a:fontScheme",
            format: Option<Box<FormatScheme>> = one "a:fmtScheme",
        }
    }
}

xml_element! {
    /// `a:spDef`, `a:lnDef`, `a:txDef`: what a new shape, line or text box gets.
    pub struct ObjectDefault {
        attrs {}
        children {
            sp_pr: Option<Box<ShapeProps>> = one "a:spPr",
            body_pr: Option<Box<BodyProps>> = one "a:bodyPr",
            lst_style: Option<Box<ListStyle>> = one "a:lstStyle",
            style: Option<Box<ShapeStyle>> = one "a:style",
        }
    }
}

xml_element! {
    /// `a:objectDefaults`.
    pub struct ObjectDefaults {
        attrs {}
        children {
            sp_def: Option<Box<ObjectDefault>> = one "a:spDef",
            ln_def: Option<Box<ObjectDefault>> = one "a:lnDef",
            tx_def: Option<Box<ObjectDefault>> = one "a:txDef",
        }
    }
}

xml_element! {
    /// `a:theme`. Extra colour schemes and custom colours are kept as written.
    pub struct ThemeXml {
        attrs { name: String = "name" }
        children {
            elements: Option<Box<ThemeElements>> = one "a:themeElements",
            object_defaults: Option<Box<ObjectDefaults>> = one "a:objectDefaults",
        }
    }
}

impl ThemeXml {
    pub fn colors(&self) -> Option<&ColorScheme> {
        self.elements.as_ref()?.colors.as_deref()
    }

    pub fn fonts(&self) -> Option<&FontScheme> {
        self.elements.as_ref()?.fonts.as_deref()
    }

    pub fn format(&self) -> Option<&FormatScheme> {
        self.elements.as_ref()?.format.as_deref()
    }

    /// A theme font reference (`+mj-lt`, `+mn-ea`, …) as its family; any other name as itself.
    pub fn font_family<'a>(&'a self, typeface: &'a str) -> &'a str {
        let Some(rest) = typeface.strip_prefix('+') else {
            return typeface;
        };
        let fonts = self.fonts();
        let collection = match rest.get(..2) {
            Some("mj") => fonts.and_then(|f| f.major.as_ref()),
            Some("mn") => fonts.and_then(|f| f.minor.as_ref()),
            _ => None,
        };
        let font = collection.and_then(|c| match rest.get(3..) {
            Some("lt") => c.latin.as_ref(),
            Some("ea") => c.ea.as_ref(),
            Some("cs") => c.cs.as_ref(),
            _ => None,
        });
        font.and_then(|f| f.typeface.as_deref()).unwrap_or(typeface)
    }
}
