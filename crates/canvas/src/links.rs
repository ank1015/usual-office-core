//! Data links into and out of a canvas (CANVAS-LINK): the `links` and `anchors` sections and
//! the operations on them that need no element tree. Linking and breaking elements, writing a
//! link's value into the elements that name it, a link's uses and `linkValue` need the tree and
//! come with the elements module.

use serde::{Deserialize, Serialize};

use crate::apply::Tx;
use crate::change::ChangeKind;
use crate::error::{Error, Result};
use crate::model::State;
use crate::op::CanvasOp;
use crate::util::{check_id, check_name, same_name};

/// A link an element shows (CANVAS-LINK-001), as a document's link object with `reference`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Canvas"))]
pub struct Link {
    pub id: String,
    #[cfg_attr(feature = "tsify", tsify(type = "unknown"))]
    pub reference: serde_json::Value,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional, type = "unknown"))]
    pub cached: Option<serde_json::Value>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub checked: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional, type = "unknown"))]
    pub error: Option<serde_json::Value>,
    pub shown: String,
}

impl Link {
    /// The asset a cached picture is kept in (CANVAS-LINK-009).
    pub fn cached_asset(&self) -> Option<&str> {
        let cached = self.cached.as_ref()?;
        if cached.get("type")?.as_str()? != "picture" {
            return None;
        }
        cached.get("asset")?.as_str()
    }
}

/// A named place on one element (CANVAS-LINK-006).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Canvas"))]
pub struct Anchor {
    pub id: String,
    pub name: String,
    pub frame: String,
    pub element: String,
}

/// A link as `canvas.links()` lists it.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Canvas"))]
pub struct LinkView {
    pub id: String,
    #[cfg_attr(feature = "tsify", tsify(type = "unknown"))]
    pub reference: serde_json::Value,
    pub shown: String,
    #[cfg_attr(feature = "tsify", tsify(type = "unknown"))]
    pub cached: Option<serde_json::Value>,
    pub checked: Option<u64>,
    #[cfg_attr(feature = "tsify", tsify(type = "unknown"))]
    pub error: Option<serde_json::Value>,
    pub uses: Vec<LinkUse>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Canvas"))]
pub struct LinkUse {
    pub frame: String,
    pub element: String,
}

/// A reference's shape (LINK-REF-001): `{ file, part?, at, shown }`, `at` either `{ anchor }` or
/// `{ range }`.
///
/// # Errors
///
/// `invalid_value` naming what is wrong.
pub fn check_reference(reference: &serde_json::Value) -> Result<()> {
    use serde_json::Value;
    let bad = |what: &str| Err(Error::invalid(format!("a link's reference: {what}")));
    let Value::Object(map) = reference else {
        return bad("it is { file, part?, at, shown }");
    };
    if let Some(key) = map
        .keys()
        .find(|k| !["file", "part", "at", "shown"].contains(&k.as_str()))
    {
        return bad(&format!("{key:?} is not one of its fields"));
    }
    match map.get("file") {
        Some(Value::String(f)) if !f.is_empty() => {}
        _ => return bad("file is the workbook's id"),
    }
    match map.get("part") {
        None | Some(Value::String(_)) => {}
        _ => return bad("part is the id of a document or sheet"),
    }
    match map.get("shown") {
        Some(Value::String(_)) => {}
        _ => return bad("shown is its text form"),
    }
    let Some(Value::Object(at)) = map.get("at") else {
        return bad("at is { anchor } or { range }");
    };
    let one = |key: &str| matches!(at.get(key), Some(Value::String(v)) if !v.is_empty());
    if at.len() != 1 || !(one("anchor") || one("range")) {
        return bad("at is { anchor } or { range }");
    }
    Ok(())
}

impl State {
    /// `canvas.links({ frame? })` (CANVAS-LINK-005): with `frame`, the links used there, each
    /// with its uses there.
    pub fn links_read(&self, frame: Option<&str>) -> Vec<LinkView> {
        let uses = self.link_uses(frame);
        self.links
            .iter()
            .map(|link| LinkView {
                id: link.id.clone(),
                reference: link.reference.clone(),
                shown: link.shown.clone(),
                cached: link.cached.clone(),
                checked: link.checked,
                error: link.error.clone(),
                uses: uses
                    .iter()
                    .filter(|(l, _)| *l == link.id)
                    .map(|(_, u)| u.clone())
                    .collect(),
            })
            .filter(|view| frame.is_none() || !view.uses.is_empty())
            .collect()
    }

    fn anchor_name_taken(&self, name: &str, except: Option<&str>) -> bool {
        self.anchors
            .iter()
            .any(|a| Some(a.id.as_str()) != except && same_name(&a.name, name))
    }

    /// The next hidden anchor name, `_Ref1`, `_Ref2`, … (LINK-ANCHOR-001).
    pub fn next_hidden_anchor(&self) -> String {
        (1..)
            .map(|n| format!("_Ref{n}"))
            .find(|name| !self.anchor_name_taken(name, None))
            .expect("some number is free")
    }
}

impl Tx<'_> {
    fn link_index(&self, link: &str) -> Result<usize> {
        self.s
            .links
            .iter()
            .position(|l| l.id == link)
            .ok_or_else(|| Error::not_found("link", link))
    }

    fn link_changed(&mut self, link: &str) {
        let change = self.change(ChangeKind::LinkChanged).id(link);
        self.record(change);
    }

    pub fn set_link(&mut self, link: &str, reference: serde_json::Value) -> Result<()> {
        let index = self.link_index(link)?;
        check_reference(&reference)?;
        let old = self.s.links[index].clone();
        if old.reference == reference {
            return Ok(());
        }
        let l = &mut self.s.links[index];
        l.reference = reference;
        l.cached = None;
        self.link_changed(link);
        self.undo(CanvasOp::RestoreLink {
            link: link.into(),
            state: Some(old),
            index: None,
        });
        Ok(())
    }

    /// `refreshLink` (CANVAS-LINK-003, -009): a new value in the link and every element naming
    /// it, consequentially. A cached picture's asset no link caches and nothing names any more
    /// is deleted.
    pub fn refresh_link(
        &mut self,
        link: &str,
        cached: Option<serde_json::Value>,
        checked: u64,
        error: Option<serde_json::Value>,
        shown: Option<String>,
        bytes: Option<&crate::op::Bytes>,
    ) -> Result<()> {
        let index = self.link_index(link)?;
        if let Some(bytes) = bytes {
            self.picture_asset(cached.as_ref(), bytes)?;
        }
        let old = self.s.links[index].clone();
        let mut new = old.clone();
        new.cached = cached;
        new.checked = Some(checked);
        new.error = error;
        if let Some(shown) = shown {
            new.shown = shown;
        }
        let new = self.refresh_writes(new);
        let same_value =
            new.cached == old.cached && new.error == old.error && new.shown == old.shown;
        if same_value {
            return Ok(());
        }
        if let Some(asset) = new.cached_asset()
            && self.s.asset(asset).is_none()
        {
            return Err(Error::not_found("asset", asset));
        }
        self.s.links[index] = new.clone();
        self.link_changed(link);
        self.undo(CanvasOp::RestoreLink {
            link: link.into(),
            state: Some(old.clone()),
            index: None,
        });
        self.write_link_frames(&new)?;
        // spec: an old picture is deleted only when nothing at all uses it (versions included),
        // so that restoring a version keeps its picture.
        if let Some(asset) = old.cached_asset()
            && new.cached_asset() != Some(asset)
            && !self.s.links.iter().any(|l| l.cached_asset() == Some(asset))
            && self.s.asset(asset).is_some()
            && crate::assets::first_use(&self.s, asset).is_none()
        {
            self.remove_asset(asset)?;
        }
        Ok(())
    }

    /// A new picture's asset (CANVAS-LINK-009), under the id the caller gives in `cached`; an
    /// asset of that id with the same bytes is the one already there.
    fn picture_asset(
        &mut self,
        cached: Option<&serde_json::Value>,
        bytes: &crate::op::Bytes,
    ) -> Result<()> {
        let picture =
            cached.filter(|c| c.get("type").and_then(serde_json::Value::as_str) == Some("picture"));
        let Some(picture) = picture else {
            return Err(Error::invalid("bytes come with a picture value"));
        };
        let field = |name: &str| picture.get(name).and_then(serde_json::Value::as_str);
        let asset = field("asset").ok_or_else(|| {
            Error::invalid("a picture value names its asset: the id to add it as")
        })?;
        if let Some(existing) = self.s.asset(asset)
            && existing.bytes.as_slice() == bytes.data()
        {
            return Ok(());
        }
        let format = field("format").unwrap_or("png").to_ascii_lowercase();
        let mime = match format.as_str() {
            "svg" => "image/svg+xml".to_owned(),
            "jpg" => "image/jpeg".to_owned(),
            other => format!("image/{other}"),
        };
        let name = format!("{asset}.{format}");
        self.add_asset(asset, &name, &mime, bytes, None, None)
    }

    pub fn restore_link(
        &mut self,
        link: &str,
        state: Option<crate::links::Link>,
        index: Option<usize>,
    ) -> Result<()> {
        if let Some(state) = &state {
            check_reference(&state.reference)?;
        }
        let current = self.s.links.iter().position(|l| l.id == link);
        match (current, state) {
            (None, None) => Ok(()),
            (Some(i), None) => {
                let old = self.s.links.remove(i);
                let change = self.change(ChangeKind::LinkDeleted).id(link);
                self.record(change);
                self.undo(CanvasOp::RestoreLink {
                    link: link.into(),
                    state: Some(old),
                    index: Some(i),
                });
                Ok(())
            }
            (Some(i), Some(state)) => {
                if state.id != link {
                    return Err(Error::invalid("a link's state keeps its id"));
                }
                if self.s.links[i] == state {
                    return Ok(());
                }
                let old = std::mem::replace(&mut self.s.links[i], state);
                self.link_changed(link);
                self.undo(CanvasOp::RestoreLink {
                    link: link.into(),
                    state: Some(old),
                    index: None,
                });
                Ok(())
            }
            (None, Some(state)) => {
                if state.id != link {
                    return Err(Error::invalid("a link's state keeps its id"));
                }
                check_id(link)?;
                if self.s.id_in_use(link) {
                    return Err(Error::duplicate_id(link));
                }
                let i = index.unwrap_or(self.s.links.len()).min(self.s.links.len());
                self.s.links.insert(i, state);
                let change = self.change(ChangeKind::LinkCreated).id(link);
                self.record(change);
                self.undo(CanvasOp::RestoreLink {
                    link: link.into(),
                    state: None,
                    index: None,
                });
                Ok(())
            }
        }
    }

    fn anchor_change(
        &self,
        kind: ChangeKind,
        anchor: &crate::links::Anchor,
    ) -> crate::change::Change {
        let mut change = self.change(kind).frame(&anchor.frame).id(&anchor.id);
        change.page = self.s.frame(&anchor.frame).map(|f| f.page.clone());
        change
    }

    fn anchor_name(&self, name: &str, except: Option<&str>) -> Result<String> {
        let name = check_name(name, 100, "anchor name")?;
        if self.s.anchor_name_taken(&name, except) {
            return Err(Error::new(
                "duplicate_name",
                format!("an anchor is already named {name:?}"),
            ));
        }
        Ok(name)
    }

    pub fn add_anchor(
        &mut self,
        id: &str,
        frame: &str,
        element: &str,
        name: Option<String>,
    ) -> Result<()> {
        check_id(id)?;
        if self.s.id_in_use(id) {
            return Err(Error::duplicate_id(id));
        }
        let mut meter = self.s.meter();
        let (_, d, node) = self.s.element_node(frame, element, &mut meter)?;
        if !crate::doc::in_body(d, node) {
            return Err(Error::invalid("an anchor is on an element in the body"));
        }
        if self
            .s
            .anchors
            .iter()
            .any(|a| a.frame == frame && a.element == element)
        {
            return Err(Error::invalid(format!(
                "element {element} already has an anchor"
            )));
        }
        let name = match name {
            Some(name) => self.anchor_name(&name, None)?,
            None => self.s.next_hidden_anchor(),
        };
        let anchor = crate::links::Anchor {
            id: id.into(),
            name,
            frame: frame.into(),
            element: element.into(),
        };
        let change = self.anchor_change(ChangeKind::AnchorCreated, &anchor);
        self.s.anchors.push(anchor);
        self.record(change);
        self.undo(CanvasOp::RemoveAnchor { anchor: id.into() });
        Ok(())
    }

    fn anchor_index(&self, anchor: &str) -> Result<usize> {
        self.s
            .anchors
            .iter()
            .position(|a| a.id == anchor)
            .ok_or_else(|| Error::not_found("anchor", anchor))
    }

    pub fn rename_anchor(&mut self, anchor: &str, name: &str) -> Result<()> {
        let index = self.anchor_index(anchor)?;
        let name = self.anchor_name(name, Some(anchor))?;
        if self.s.anchors[index].name == name {
            return Ok(());
        }
        let old = std::mem::replace(&mut self.s.anchors[index].name, name);
        let change = self
            .anchor_change(ChangeKind::AnchorChanged, &self.s.anchors[index].clone())
            .fields(vec!["name".into()]);
        self.record(change);
        self.undo(CanvasOp::RenameAnchor {
            anchor: anchor.into(),
            name: old,
        });
        Ok(())
    }

    pub fn remove_anchor(&mut self, anchor: &str) -> Result<()> {
        let index = self.anchor_index(anchor)?;
        let old = self.s.anchors.remove(index);
        self.s.removed_anchors.insert(old.id.clone());
        let change = self.anchor_change(ChangeKind::AnchorDeleted, &old);
        self.record(change);
        self.undo(CanvasOp::RestoreAnchor { anchor: old, index });
        Ok(())
    }

    pub fn restore_anchor(&mut self, anchor: crate::links::Anchor, index: usize) -> Result<()> {
        check_id(&anchor.id)?;
        // Only a removed anchor comes back under its id.
        if !self.s.removed_anchors.remove(&anchor.id) || self.s.id_in_use(&anchor.id) {
            return Err(Error::duplicate_id(&anchor.id));
        }
        let name = self.anchor_name(&anchor.name, None)?;
        let anchor = crate::links::Anchor { name, ..anchor };
        let change = self.anchor_change(ChangeKind::AnchorCreated, &anchor);
        let id = anchor.id.clone();
        let index = index.min(self.s.anchors.len());
        self.s.anchors.insert(index, anchor);
        self.record(change);
        self.undo(CanvasOp::RemoveAnchor { anchor: id });
        Ok(())
    }
}
