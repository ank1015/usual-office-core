//! How a `DrawingML` or `PresentationML` element becomes a Rust value and back, without losing what
//! the value does not model.
//!
//! An element type lists the attributes and children it understands, in schema order. Reading
//! takes those; every other attribute, and every other child element as its original text, is
//! kept in [`Kept`] with the place it had among the understood children. Writing puts each kept
//! child back in that place. So a part read and written again has the same elements, in the same
//! order, with the same attributes: what the crate calls the same content (see the crate docs).
//!
//! An attribute value is understood only when writing the value back gives the same text (`"07"`
//! is kept as written, not read as 7). Booleans are the exception: `true` and `false` are read
//! and written as `1` and `0`, which XML Schema defines as the same values.

use serde::{Deserialize, Serialize};
use std::borrow::Cow;
pub use usual_ooxml::tree::{Attr, Child, Node, Out, names};

/// What reading needs besides the element: the text of the part, for kept fragments.
#[derive(Debug, Clone, Copy)]
pub struct Cx<'a> {
    pub src: &'a str,
}

impl<'a> Cx<'a> {
    pub fn new(src: &'a str) -> Self {
        Self { src }
    }

    /// An element's original text.
    pub fn raw(&self, node: &Node) -> &'a str {
        &self.src[node.span.clone()]
    }
}

/// An element type: read from an element of any name, written under the name its parent gives.
pub trait XmlElement: Sized {
    fn read(node: &Node, cx: &Cx<'_>) -> Self;
    fn write(&self, out: &mut Out, qname: &str);
}

/// One of a set of elements (a choice in the schema), each its own name.
pub trait XmlChoice: Sized {
    fn accepts(node: &Node) -> bool;
    fn read(node: &Node, cx: &Cx<'_>) -> Self;
    fn write(&self, out: &mut Out);
    /// For a list of these, an element that is none of them, kept in its place in the list.
    fn other(_node: &Node, _cx: &Cx<'_>) -> Option<Self> {
        None
    }
}

/// An attribute's value type.
pub trait AttrValue: Sized {
    fn parse(text: &str) -> Option<Self>;
    fn format(&self) -> Cow<'_, str>;
}

impl AttrValue for String {
    fn parse(text: &str) -> Option<Self> {
        Some(text.to_owned())
    }
    fn format(&self) -> Cow<'_, str> {
        Cow::Borrowed(self)
    }
}

impl AttrValue for bool {
    fn parse(text: &str) -> Option<Self> {
        match text {
            "1" | "true" => Some(true),
            "0" | "false" => Some(false),
            _ => None,
        }
    }
    fn format(&self) -> Cow<'_, str> {
        Cow::Borrowed(if *self { "1" } else { "0" })
    }
}

macro_rules! int_attr {
    ($($t:ty),*) => {$(
        impl AttrValue for $t {
            fn parse(text: &str) -> Option<Self> {
                let v: $t = text.parse().ok()?;
                (v.to_string() == text).then_some(v)
            }
            fn format(&self) -> Cow<'_, str> {
                Cow::Owned(self.to_string())
            }
        }
    )*};
}
int_attr!(i32, i64, u32, u64);

/// An attribute kept as the file wrote it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct KeptAttr {
    /// Its name as written, with its prefix.
    pub name: String,
    pub value: String,
}

/// An element kept as the file wrote it, with the namespaces it uses that it does not declare.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Default)]
pub struct Raw {
    pub xml: String,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub ns: Vec<(String, String)>,
}

impl Raw {
    pub fn of(node: &Node, cx: &Cx<'_>) -> Self {
        Self {
            xml: cx.raw(node).to_owned(),
            ns: node.needed_namespaces(),
        }
    }

    pub fn write(&self, out: &mut Out) {
        out.raw(&self.xml, &self.ns);
    }

    /// Its text, standing alone: with the namespaces it uses declared on its element.
    pub fn standalone(&self) -> String {
        let mut out = Out::bare();
        out.raw(&self.xml, &self.ns);
        String::from_utf8(out.finish()).unwrap_or_default()
    }

    /// Its element, read again from [`Raw::standalone`]'s text (where its spans are).
    pub fn parse(&self) -> Option<Node> {
        usual_ooxml::tree::parse(&self.standalone()).ok()
    }
}

/// A kept child element and its place: after the understood children before index `slot` of
/// its parent's list.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct KeptChild {
    pub slot: u16,
    pub raw: Raw,
}

impl Serialize for KeptChild {
    fn serialize<S: serde::Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
        use serde::ser::SerializeMap;
        let count = 1 + usize::from(self.slot != 0) + usize::from(!self.raw.ns.is_empty());
        let mut map = s.serialize_map(Some(count))?;
        if self.slot != 0 {
            map.serialize_entry("slot", &self.slot)?;
        }
        map.serialize_entry("xml", &self.raw.xml)?;
        if !self.raw.ns.is_empty() {
            map.serialize_entry("ns", &self.raw.ns)?;
        }
        map.end()
    }
}

impl<'de> Deserialize<'de> for KeptChild {
    fn deserialize<D: serde::Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        struct V;
        impl<'de> serde::de::Visitor<'de> for V {
            type Value = KeptChild;
            fn expecting(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
                f.write_str("a kept child element")
            }
            fn visit_map<A: serde::de::MapAccess<'de>>(
                self,
                mut map: A,
            ) -> Result<Self::Value, A::Error> {
                let mut slot: u16 = 0;
                let mut xml: Option<String> = None;
                let mut ns: Vec<(String, String)> = Vec::new();
                while let Some(k) = map.next_key::<std::borrow::Cow<'de, str>>()? {
                    match k.as_ref() {
                        "slot" => slot = map.next_value()?,
                        "xml" => xml = Some(map.next_value()?),
                        "ns" => ns = map.next_value()?,
                        _ => {
                            let _ = map.next_value::<serde::de::IgnoredAny>()?;
                        }
                    }
                }
                let xml = xml.ok_or_else(|| serde::de::Error::missing_field("xml"))?;
                Ok(KeptChild {
                    slot,
                    raw: Raw { xml, ns },
                })
            }
        }
        d.deserialize_map(V)
    }
}

/// What an element has that its type does not model.
#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(default)]
struct KeptInner {
    #[serde(skip_serializing_if = "Vec::is_empty")]
    attrs: Vec<KeptAttr>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    children: Vec<KeptChild>,
}

/// What an element has that its type does not model.
///
/// Boxed behind an `Option<Box<_>>` so empty `Kept` costs a single pointer (8 bytes on 64-bit,
/// 4 bytes on wasm32) with zero heap allocations on every XML leaf node.
#[derive(Debug, Clone, Default)]
pub struct Kept(Option<Box<KeptInner>>);

impl PartialEq for Kept {
    fn eq(&self, other: &Self) -> bool {
        self.attrs() == other.attrs() && self.children() == other.children()
    }
}

impl Eq for Kept {}

impl Serialize for Kept {
    fn serialize<S: serde::Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        match &self.0 {
            Some(inner) => inner.serialize(serializer),
            None => KeptInner::default().serialize(serializer),
        }
    }
}

impl<'de> Deserialize<'de> for Kept {
    fn deserialize<D: serde::Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        let inner = KeptInner::deserialize(deserializer)?;
        if inner.attrs.is_empty() && inner.children.is_empty() {
            Ok(Self(None))
        } else {
            Ok(Self(Some(Box::new(inner))))
        }
    }
}

impl Kept {
    #[inline]
    pub fn is_empty(&self) -> bool {
        self.0
            .as_ref()
            .is_none_or(|k| k.attrs.is_empty() && k.children.is_empty())
    }

    #[inline]
    pub fn attrs(&self) -> &[KeptAttr] {
        self.0.as_deref().map_or(&[], |k| k.attrs.as_slice())
    }

    #[inline]
    pub fn children(&self) -> &[KeptChild] {
        self.0.as_deref().map_or(&[], |k| k.children.as_slice())
    }

    pub fn attrs_mut(&mut self) -> &mut Vec<KeptAttr> {
        &mut self.0.get_or_insert_with(Box::default).attrs
    }

    pub fn children_mut(&mut self) -> &mut Vec<KeptChild> {
        &mut self.0.get_or_insert_with(Box::default).children
    }

    pub fn attr(&mut self, a: &Attr) {
        self.attrs_mut().push(KeptAttr {
            name: a.qname(),
            value: a.value.clone(),
        });
    }

    pub fn child(&mut self, slot: u16, node: &Node, cx: &Cx<'_>) {
        self.children_mut().push(KeptChild {
            slot,
            raw: Raw::of(node, cx),
        });
    }

    /// Text that an element of elements has, other than white space between them.
    pub fn text(&mut self, slot: u16, text: &str) {
        if !text.trim().is_empty() {
            let xml = usual_ooxml::xml::escape(text);
            self.children_mut().push(KeptChild {
                slot,
                raw: Raw {
                    xml,
                    ns: Vec::new(),
                },
            });
        }
    }

    pub fn write_slot(&self, slot: u16, out: &mut Out) {
        for c in self.children().iter().filter(|c| c.slot == slot) {
            c.raw.write(out);
        }
    }

    /// The kept `extLst` child's extension of a URI, read again.
    pub fn extension(&self, uri: &str) -> Option<Node> {
        for c in self.children() {
            if !c.raw.xml.contains(uri) {
                continue;
            }
            let node = c.raw.parse()?;
            if node.local == "extLst" {
                for ext in node.elements() {
                    if ext.attr("uri") == Some(uri) {
                        return Some(ext.clone());
                    }
                }
            }
        }
        None
    }
}

/// Whether a value is its type's default, so that the native file leaves it out.
#[inline]
pub fn is_default<T: Default + PartialEq>(value: &T) -> bool {
    *value == T::default()
}

/// A value taking what it does not set from another: the inheritance of `DrawingML`'s properties.
pub trait Inherit {
    fn inherit_from(&mut self, from: &Self);
}

impl<T: Clone> Inherit for Option<T> {
    fn inherit_from(&mut self, from: &Self) {
        if self.is_none() {
            self.clone_from(from);
        }
    }
}

impl<T: Clone> Inherit for Vec<T> {
    fn inherit_from(&mut self, from: &Self) {
        if self.is_empty() {
            self.clone_from(from);
        }
    }
}

/// Attributes being written: those understood, then those kept.
pub fn write_start(out: &mut Out, qname: &str, attrs: &[(&str, Cow<'_, str>)], kept: &Kept) {
    let mut all: Vec<(&str, &str)> = attrs.iter().map(|(k, v)| (*k, v.as_ref())).collect();
    for a in kept.attrs() {
        all.push((&a.name, &a.value));
    }
    out.start(qname, &all);
}

// The children of an element type, by how they occur.
#[doc(hidden)]
pub mod child {
    use super::{Cx, Node, Out, XmlChoice, XmlElement};

    pub fn read_one<T: XmlElement>(f: &mut Option<T>, q: &str, n: &Node, cx: &Cx<'_>) -> bool {
        if f.is_none() && n.is(q) {
            *f = Some(T::read(n, cx));
            true
        } else {
            false
        }
    }
    pub fn write_one<T: XmlElement>(f: &Option<T>, q: &str, out: &mut Out) {
        if let Some(v) = f {
            v.write(out, q);
        }
    }
    pub fn read_many<T: XmlElement>(f: &mut Vec<T>, q: &str, n: &Node, cx: &Cx<'_>) -> bool {
        if n.is(q) {
            f.push(T::read(n, cx));
            true
        } else {
            false
        }
    }
    pub fn write_many<T: XmlElement>(f: &[T], q: &str, out: &mut Out) {
        for v in f {
            v.write(out, q);
        }
    }
    pub fn read_choice<T: XmlChoice>(f: &mut Option<T>, n: &Node, cx: &Cx<'_>) -> bool {
        if f.is_none() && T::accepts(n) {
            *f = Some(T::read(n, cx));
            true
        } else {
            false
        }
    }
    pub fn write_choice<T: XmlChoice>(f: &Option<T>, out: &mut Out) {
        if let Some(v) = f {
            v.write(out);
        }
    }
    pub fn read_choices<T: XmlChoice>(f: &mut Vec<T>, n: &Node, cx: &Cx<'_>) -> bool {
        if T::accepts(n) {
            f.push(T::read(n, cx));
            true
        } else {
            false
        }
    }
    pub fn other_choices<T: XmlChoice>(f: &mut Vec<T>, n: &Node, cx: &Cx<'_>) -> bool {
        match T::other(n, cx) {
            Some(v) => {
                f.push(v);
                true
            }
            None => false,
        }
    }
    pub fn write_choices<T: XmlChoice>(f: &[T], out: &mut Out) {
        for v in f {
            v.write(out);
        }
    }
}

#[doc(hidden)]
#[macro_export]
macro_rules! __child {
    (read one, $f:expr, $n:expr, $cx:expr, $q:literal) => {
        $crate::xml::child::read_one($f, $q, $n, $cx)
    };
    (read many, $f:expr, $n:expr, $cx:expr, $q:literal) => {
        $crate::xml::child::read_many($f, $q, $n, $cx)
    };
    (read choice, $f:expr, $n:expr, $cx:expr) => {
        $crate::xml::child::read_choice($f, $n, $cx)
    };
    (read choices, $f:expr, $n:expr, $cx:expr) => {
        $crate::xml::child::read_choices($f, $n, $cx)
    };
    (other choices, $f:expr, $n:expr, $cx:expr) => {
        $crate::xml::child::other_choices($f, $n, $cx)
    };
    (other $kind:ident, $f:expr, $n:expr, $cx:expr $(, $q:literal)?) => {
        false
    };
    (write one, $f:expr, $out:expr, $q:literal) => {
        $crate::xml::child::write_one($f, $q, $out)
    };
    (write many, $f:expr, $out:expr, $q:literal) => {
        $crate::xml::child::write_many($f, $q, $out)
    };
    (write choice, $f:expr, $out:expr) => {
        $crate::xml::child::write_choice($f, $out)
    };
    (write choices, $f:expr, $out:expr) => {
        $crate::xml::child::write_choices($f, $out)
    };
}

/// An element type: its plain fields (not in the XML), its attributes (`name: Type = "qname"`)
/// and its children in schema order (`name: Type = one "qname" | many "qname" | choice |
/// choices`). Every attribute is an `Option`; `one` and `choice` children are `Option`s, `many`
/// and `choices` ones `Vec`s.
#[macro_export]
macro_rules! xml_element {
    (
        $(#[$m:meta])*
        pub struct $Name:ident {
            $(plain { $( $(#[$pm:meta])* $pf:ident : $pt:ty ),* $(,)? })?
            attrs { $( $(#[$am:meta])* $af:ident : $at:ty = $aq:literal ),* $(,)? }
            children { $( $(#[$cm:meta])* $cf:ident : $ct:ty = $ck:ident $( $cq:literal )? ),* $(,)? }
        }
    ) => {
        $(#[$m])*
        #[derive(Debug, Clone, Default, PartialEq, serde::Serialize, serde::Deserialize)]
        #[serde(rename_all = "camelCase", default)]
        pub struct $Name {
            $($(
                $(#[$pm])*
                #[serde(skip_serializing_if = "::usual_drawingml::xml::is_default")]
                pub $pf: $pt,
            )*)?
            $(
                $(#[$am])*
                #[serde(skip_serializing_if = "Option::is_none")]
                pub $af: Option<$at>,
            )*
            $(
                $(#[$cm])*
                #[serde(skip_serializing_if = "::usual_drawingml::xml::is_default")]
                pub $cf: $ct,
            )*
            #[serde(skip_serializing_if = "::usual_drawingml::xml::Kept::is_empty")]
            pub kept: $crate::xml::Kept,
        }

        impl $Name {
            /// Takes every property it does not set from `from`.
            #[allow(unused_variables)]
            pub fn inherit(&mut self, from: &Self) {
                $( $crate::xml::Inherit::inherit_from(&mut self.$af, &from.$af); )*
                $( $crate::xml::Inherit::inherit_from(&mut self.$cf, &from.$cf); )*
            }
        }

        impl $crate::xml::XmlElement for $Name {
            #[allow(unused_variables, unused_mut, unused_assignments, clippy::redundant_closure_call)]
            fn read(node: &$crate::xml::Node, cx: &$crate::xml::Cx<'_>) -> Self {
                let mut v = Self::default();
                for a in &node.attrs {
                    $(
                        if !a.is_declaration() && $crate::xml::names(&a.ns, &a.local, $aq) {
                            if let Some(x) = <$at as $crate::xml::AttrValue>::parse(&a.value) {
                                v.$af = Some(x);
                                continue;
                            }
                        }
                    )*
                    v.kept.attr(a);
                }
                let mut slot: u16 = 0;
                for child in &node.children {
                    let n = match child {
                        $crate::xml::Child::Element(n) => n,
                        $crate::xml::Child::Text(t) => {
                            v.kept.text(slot, t);
                            continue;
                        }
                    };
                    let mut i: u16 = 0;
                    let mut found = false;
                    $(
                        if !found && $crate::__child!(read $ck, &mut v.$cf, n, cx $(, $cq)?) {
                            slot = slot.max(i + 1);
                            found = true;
                        }
                        i += 1;
                    )*
                    if found {
                        continue;
                    }
                    i = 0;
                    $(
                        if !found && $crate::__child!(other $ck, &mut v.$cf, n, cx $(, $cq)?) {
                            slot = slot.max(i + 1);
                            found = true;
                        }
                        i += 1;
                    )*
                    if !found {
                        // An extension list is always an element's last child, whatever the
                        // file leaves out before it, so it stays last when the model adds one.
                        let last = if n.local == "extLst" { i } else { slot };
                        v.kept.child(last, n, cx);
                    }
                }
                v
            }

            #[allow(unused_variables, unused_mut, unused_assignments)]
            fn write(&self, out: &mut $crate::xml::Out, qname: &str) {
                let mut attrs: Vec<(&str, std::borrow::Cow<'_, str>)> = Vec::new();
                $(
                    if let Some(x) = &self.$af {
                        attrs.push(($aq, $crate::xml::AttrValue::format(x)));
                    }
                )*
                $crate::xml::write_start(out, qname, &attrs, &self.kept);
                let mut i: u16 = 0;
                $(
                    self.kept.write_slot(i, out);
                    $crate::__child!(write $ck, &self.$cf, out $(, $cq)?);
                    i += 1;
                )*
                self.kept.write_slot(i, out);
                out.end(qname);
            }
        }
    };
}

/// A choice of elements: each variant an element type under its own name. `other Variant`
/// keeps, in a list of these, any other element but `extLst` as [`Raw`] in its place.
#[macro_export]
macro_rules! xml_choice {
    (
        $(#[$m:meta])*
        pub enum $Name:ident {
            $( $(#[$vm:meta])* $V:ident($T:ty) = $q:literal ),* $(,)?
        }
        $(other $O:ident)?
    ) => {
        $(#[$m])*
        #[derive(Debug, Clone, PartialEq, serde::Serialize, serde::Deserialize)]
        #[serde(rename_all = "camelCase")]
        pub enum $Name {
            $( $(#[$vm])* $V($T), )*
            $( $O(Box<$crate::xml::Raw>), )?
        }

        impl $crate::xml::XmlChoice for $Name {
            fn accepts(node: &$crate::xml::Node) -> bool {
                $( node.is($q) )||*
            }
            fn read(node: &$crate::xml::Node, cx: &$crate::xml::Cx<'_>) -> Self {
                $(
                    if node.is($q) {
                        return Self::$V(<$T as $crate::xml::XmlElement>::read(node, cx));
                    }
                )*
                unreachable!("read only what it accepts")
            }
            fn write(&self, out: &mut $crate::xml::Out) {
                match self {
                    $( Self::$V(v) => $crate::xml::XmlElement::write(v, out, $q), )*
                    $( Self::$O(raw) => $crate::xml::Raw::write(raw, out), )?
                }
            }
            $(
                fn other(node: &$crate::xml::Node, cx: &$crate::xml::Cx<'_>) -> Option<Self> {
                    (node.local != "extLst").then(|| Self::$O(Box::new($crate::xml::Raw::of(node, cx))))
                }
            )?
        }
    };
}

xml_element! {
    /// An element of nothing but what it keeps: `<a:noFill/>` and the like.
    pub struct Empty {
        attrs {}
        children {}
    }
}

/// An element holding only text, such as `a:t`.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct Text {
    pub text: String,
    #[serde(skip_serializing_if = "Kept::is_empty")]
    pub kept: Kept,
}

impl XmlElement for Text {
    fn read(node: &Node, cx: &Cx<'_>) -> Self {
        let mut kept = Kept::default();
        for a in &node.attrs {
            kept.attr(a);
        }
        for n in node.elements() {
            kept.child(0, n, cx);
        }
        Self {
            text: node.text(),
            kept,
        }
    }

    fn write(&self, out: &mut Out, qname: &str) {
        write_start(out, qname, &[], &self.kept);
        out.text(&self.text);
        self.kept.write_slot(0, out);
        out.end(qname);
    }
}

/// An element kept whole as a typed field (a child the model holds but does not read).
impl XmlElement for Raw {
    fn read(node: &Node, cx: &Cx<'_>) -> Self {
        Raw::of(node, cx)
    }
    fn write(&self, out: &mut Out, _qname: &str) {
        Raw::write(self, out);
    }
}

/// Reads a part's root as an element type.
///
/// # Errors
///
/// When the part is not XML.
pub fn read_part<T: XmlElement>(bytes: &[u8]) -> Result<(T, Node), String> {
    let text = usual_ooxml::tree::text_of(bytes)?;
    let root = usual_ooxml::tree::parse(text)?;
    let value = T::read(&root, &Cx::new(text));
    Ok((value, root))
}

/// Writes a part whose root is an element type.
pub fn write_part<T: XmlElement>(value: &T, qname: &str) -> Vec<u8> {
    let mut out = Out::new();
    value.write(&mut out, qname);
    out.finish()
}

impl<T: XmlElement> XmlElement for Box<T> {
    fn read(node: &Node, cx: &Cx<'_>) -> Self {
        Box::new(T::read(node, cx))
    }
    fn write(&self, out: &mut Out, qname: &str) {
        (**self).write(out, qname);
    }
}

impl<T: XmlChoice> XmlChoice for Box<T> {
    fn accepts(node: &Node) -> bool {
        T::accepts(node)
    }
    fn read(node: &Node, cx: &Cx<'_>) -> Self {
        Box::new(T::read(node, cx))
    }
    fn write(&self, out: &mut Out) {
        (**self).write(out);
    }
    fn other(node: &Node, cx: &Cx<'_>) -> Option<Self> {
        T::other(node, cx).map(Box::new)
    }
}
