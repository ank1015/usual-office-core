//! Compact XML-string Serde bridges for `PresentationML` / `DrawingML` DOM types.
//!
//! Instead of deriving hundreds of JSON `Serialize`/`Deserialize` visitors for every XML struct,
//! all XML parts serialize as a single compact XML string via [`XmlElement::write`] /
//! [`XmlElement::read`] (preserving Rust `plain` fields via the internal `uo:` namespace).

use serde::{Deserialize, Deserializer, Serialize, Serializer};
use usual_drawingml::table::TableStyleList;
use usual_drawingml::theme::ThemeXml;
use usual_drawingml::xml::{
    Child, Cx, Kept, KeptAttr, KeptChild, Out, Raw, XmlChoice, XmlElement, read_internal,
    write_internal,
};

use crate::pml::{
    CommentAuthorListXml, CommentListXml, CorePropsXml, IdEntry, LayoutXml, MasterXml,
    ModernAuthorListXml, ModernCommentListXml, NotesMasterXml, NotesXml, PresentationPropsXml,
    PresentationXml, ShapeChoice, SlideXml,
};

/// A root `PresentationML` / `DrawingML` XML element with its canonical root tag name.
pub trait XmlRoot: XmlElement {
    const ROOT: &'static str;
}

macro_rules! impl_xml_root {
    ($($ty:ty => $root:literal),* $(,)?) => {
        $(
            impl XmlRoot for $ty {
                const ROOT: &'static str = $root;
            }
        )*
    };
}

impl_xml_root! {
    ThemeXml => "a:theme",
    MasterXml => "p:sldMaster",
    LayoutXml => "p:sldLayout",
    SlideXml => "p:sld",
    NotesXml => "p:notes",
    NotesMasterXml => "p:notesMaster",
    PresentationXml => "p:presentation",
    PresentationPropsXml => "p:presentationPr",
    CommentListXml => "p:cmLst",
    CommentAuthorListXml => "p:cmAuthorLst",
    ModernCommentListXml => "p188:cmLst",
    ModernAuthorListXml => "p188:authorLst",
    CorePropsXml => "cp:coreProperties",
    TableStyleList => "a:tblStyleLst",
    IdEntry => "p:id",
}

/// Serde bridge for any `T: XmlRoot`, encoding it as a compact internal XML string.
pub mod root {
    use super::{Deserialize, Deserializer, Serializer, XmlRoot, read_internal, write_internal};

    pub fn serialize<T: XmlRoot, S: Serializer>(value: &T, s: S) -> Result<S::Ok, S::Error> {
        let xml = write_internal(value, T::ROOT);
        s.serialize_str(&xml)
    }

    pub fn deserialize<'de, T: XmlRoot, D: Deserializer<'de>>(d: D) -> Result<T, D::Error> {
        let xml = String::deserialize(d)?;
        read_internal::<T>(&xml).map_err(serde::de::Error::custom)
    }
}

/// Serde bridge for `Vec<ShapeChoice>` (used in `Clip`), encoding shapes inside `<uo:shapes>`.
pub mod shapes {
    use super::{Child, Cx, Deserialize, Deserializer, Out, Serializer, ShapeChoice, XmlChoice};

    pub fn serialize<S: Serializer>(shapes: &[ShapeChoice], s: S) -> Result<S::Ok, S::Error> {
        let mut out = Out::internal();
        out.start("uo:shapes", &[]);
        for shape in shapes {
            shape.write(&mut out);
        }
        out.end("uo:shapes");
        s.serialize_str(&out.finish_string())
    }

    pub fn deserialize<'de, D: Deserializer<'de>>(d: D) -> Result<Vec<ShapeChoice>, D::Error> {
        let xml = String::deserialize(d)?;
        if xml.is_empty() {
            return Ok(Vec::new());
        }
        let root = usual_ooxml::tree::parse_internal(&xml).map_err(serde::de::Error::custom)?;
        let cx = Cx::internal(&xml);
        let mut out = Vec::new();
        for child in &root.children {
            if let Child::Element(n) = child {
                if ShapeChoice::accepts(n) {
                    out.push(ShapeChoice::read(n, &cx));
                } else if let Some(other) = ShapeChoice::other(n, &cx) {
                    out.push(other);
                }
            }
        }
        Ok(out)
    }
}

/// Serde bridge for a single [`ShapeChoice`] (used in surgical `RestoreShape`), encoded inside `<uo:shape>`.
pub mod shape_choice {
    use super::{Child, Cx, Deserialize, Deserializer, Out, Serializer, ShapeChoice, XmlChoice};

    pub fn serialize<S: Serializer>(shape: &ShapeChoice, s: S) -> Result<S::Ok, S::Error> {
        let mut out = Out::internal();
        out.start("uo:shape", &[]);
        shape.write(&mut out);
        out.end("uo:shape");
        s.serialize_str(&out.finish_string())
    }

    pub fn deserialize<'de, D: Deserializer<'de>>(d: D) -> Result<ShapeChoice, D::Error> {
        let xml = String::deserialize(d)?;
        let root = usual_ooxml::tree::parse_internal(&xml).map_err(serde::de::Error::custom)?;
        let cx = Cx::internal(&xml);
        for child in &root.children {
            if let Child::Element(n) = child {
                if ShapeChoice::accepts(n) {
                    return Ok(ShapeChoice::read(n, &cx));
                }
                if let Some(other) = ShapeChoice::other(n, &cx) {
                    return Ok(other);
                }
            }
        }
        Err(serde::de::Error::custom(
            "expected a shape element inside <uo:shape>",
        ))
    }
}

/// Serde bridge for `Option<Box<TextBody>>` (used in surgical `RestoreText`), encoded as compact `<p:txBody>` XML.
pub mod opt_text_body {
    use super::{Deserialize, Deserializer, Serializer, read_internal, write_internal};
    use usual_drawingml::text::TextBody;

    #[allow(clippy::ref_option)]
    pub fn serialize<S: Serializer>(
        value: &Option<Box<TextBody>>,
        s: S,
    ) -> Result<S::Ok, S::Error> {
        match value {
            Some(tb) => s.serialize_some(&write_internal(tb.as_ref(), "p:txBody")),
            None => s.serialize_none(),
        }
    }

    pub fn deserialize<'de, D: Deserializer<'de>>(d: D) -> Result<Option<Box<TextBody>>, D::Error> {
        let xml = Option::<String>::deserialize(d)?;
        match xml {
            Some(s) => read_internal::<TextBody>(&s)
                .map(Box::new)
                .map(Some)
                .map_err(serde::de::Error::custom),
            None => Ok(None),
        }
    }
}

type KeptChildWire = (u16, String, Vec<(String, String)>);

/// Compact Serde representation of standalone [`Kept`] values (`Section.kept`, `CustomShow.kept`,
/// `Deck.sections_kept`), keeping `usual-drawingml` completely free of `serde`.
#[derive(Serialize, Deserialize, Default)]
#[serde(default)]
struct KeptWire {
    #[serde(skip_serializing_if = "Vec::is_empty")]
    attrs: Vec<(String, String)>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    children: Vec<KeptChildWire>,
}

fn kept_to_wire(kept: &Kept) -> KeptWire {
    KeptWire {
        attrs: kept
            .attrs()
            .iter()
            .map(|a| (a.name.clone(), a.value.clone()))
            .collect(),
        children: kept
            .children()
            .iter()
            .map(|c| (c.slot, c.raw.xml.clone(), c.raw.ns.clone()))
            .collect(),
    }
}

fn kept_from_wire(wire: KeptWire) -> Kept {
    let mut kept = Kept::default();
    if !wire.attrs.is_empty() {
        let attrs = kept.attrs_mut();
        attrs.reserve(wire.attrs.len());
        for (name, value) in wire.attrs {
            attrs.push(KeptAttr { name, value });
        }
    }
    if !wire.children.is_empty() {
        let children = kept.children_mut();
        children.reserve(wire.children.len());
        for (slot, xml, ns) in wire.children {
            children.push(KeptChild {
                slot,
                raw: Raw { xml, ns },
            });
        }
    }
    kept
}

/// Serde bridge for standalone [`Kept`] fields.
pub mod kept {
    use super::{
        Deserialize, Deserializer, Kept, KeptWire, Serialize, Serializer, kept_from_wire,
        kept_to_wire,
    };

    pub fn serialize<S: Serializer>(kept: &Kept, s: S) -> Result<S::Ok, S::Error> {
        kept_to_wire(kept).serialize(s)
    }

    pub fn deserialize<'de, D: Deserializer<'de>>(d: D) -> Result<Kept, D::Error> {
        Ok(kept_from_wire(KeptWire::deserialize(d)?))
    }
}

/// Serde bridge for `Option<Kept>` fields (e.g. `DeckParts.sections_kept`).
pub mod opt_kept {
    use super::{
        Deserialize, Deserializer, Kept, KeptWire, Serialize, Serializer, kept_from_wire,
        kept_to_wire,
    };

    #[allow(clippy::ref_option, reason = "serde(with) requires &Option<T>")]
    pub fn serialize<S: Serializer>(kept: &Option<Kept>, s: S) -> Result<S::Ok, S::Error> {
        match kept {
            Some(k) => Some(kept_to_wire(k)).serialize(s),
            None => s.serialize_none(),
        }
    }

    pub fn deserialize<'de, D: Deserializer<'de>>(d: D) -> Result<Option<Kept>, D::Error> {
        Ok(Option::<KeptWire>::deserialize(d)?.map(kept_from_wire))
    }
}

/// Wrapper for deserializing a standalone `Kept` via `usual_base::de_map!`.
#[cfg(feature = "json-snapshots")]
#[derive(Default)]
pub(crate) struct KeptField(pub Kept);

#[cfg(feature = "json-snapshots")]
impl<'de> Deserialize<'de> for KeptField {
    fn deserialize<D: Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        kept::deserialize(d).map(Self)
    }
}
