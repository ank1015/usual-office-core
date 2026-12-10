//! The native canvas file, `usual-office/canvas` version 1 (CANVAS-MODEL-002).

use std::collections::{BTreeMap, BTreeSet};
use std::sync::Arc;

use serde::{Deserialize, Serialize};

use crate::comments::{CommentAnchor, Thread};
use crate::error::{Error, Result};
use crate::links::{Anchor, Link};
use crate::model::{
    Asset, FontFace, Frame, FrameRecord, Guide, Kind, MAX_ASSET_BYTES, MAX_ASSETS, MAX_FRAMES,
    MAX_GUIDES, MAX_PAGES, MAX_SOURCE_BYTES, MAX_VERSIONS, Page, PageSlot, State,
};
use crate::util::{base64_decode, base64_encode, check_id, check_name, colour_rgb, same_name};

pub const FORMAT: &str = "usual-office/canvas";
pub const VERSION: u64 = 1;

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct FileAsset {
    id: String,
    name: String,
    mime: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    font: Option<FontFace>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    data: Option<String>,
}

#[derive(Debug, Default, Serialize, Deserialize)]
struct Storybook {
    #[serde(default)]
    sources: Vec<serde_json::Value>,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct CanvasFile {
    format: String,
    version: u64,
    #[serde(default)]
    kind: Kind,
    revision: u64,
    pages: Vec<Page>,
    #[serde(default)]
    frames: Vec<FrameRecord>,
    #[serde(default)]
    guides: Vec<Guide>,
    #[serde(default)]
    assets: Vec<FileAsset>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    components: Vec<crate::components::ComponentDef>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    publication: Option<crate::components::Publication>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    tokens: Vec<crate::tokens::Token>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    themes: Vec<crate::tokens::Theme>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    comments: Vec<Thread>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    links: Vec<Link>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    anchors: Vec<Anchor>,
    /// spec: not in CANVAS-MODEL-002. The ids of removed anchors, never given again
    /// (CANVAS-LINK-006).
    #[serde(default, skip_serializing_if = "BTreeSet::is_empty")]
    removed_anchors: BTreeSet<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    storybook: Option<Storybook>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct FileAssetRef<'a> {
    id: &'a str,
    name: &'a str,
    mime: &'a str,
    #[serde(skip_serializing_if = "Option::is_none")]
    font: Option<&'a FontFace>,
    #[serde(skip_serializing_if = "Option::is_none")]
    data: Option<String>,
}

#[derive(Serialize)]
struct StorybookRef<'a> {
    sources: &'a [serde_json::Value],
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct FrameRecordRef<'a> {
    id: &'a str,
    page: &'a str,
    name: &'a str,
    #[serde(serialize_with = "crate::util::num")]
    x: f64,
    #[serde(serialize_with = "crate::util::num")]
    y: f64,
    #[serde(serialize_with = "crate::util::num")]
    width: f64,
    #[serde(serialize_with = "crate::util::num")]
    height: f64,
    #[serde(
        skip_serializing_if = "crate::util::is_zero",
        serialize_with = "crate::util::num"
    )]
    rotation: f64,
    #[serde(skip_serializing_if = "crate::util::is_false")]
    hidden: bool,
    #[serde(skip_serializing_if = "crate::util::is_false")]
    locked: bool,
    #[serde(skip_serializing_if = "crate::util::is_false")]
    standalone: bool,
    html: &'a str,
    element_ids: Vec<[u32; 2]>,
    next_element_id: u32,
    revision: u64,
    created_at: u64,
    created_by: &'a crate::context::Author,
    updated_at: u64,
    updated_by: &'a crate::context::Author,
    #[serde(skip_serializing_if = "Option::is_none")]
    approval: Option<&'a crate::model::Approval>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    versions: Vec<&'a crate::model::Version>,
    #[serde(skip_serializing_if = "is_one")]
    next_version: u64,
}

#[allow(clippy::trivially_copy_pass_by_ref)]
fn is_canvas(kind: &Kind) -> bool {
    kind.is_canvas()
}

#[allow(clippy::trivially_copy_pass_by_ref)]
fn is_one(value: &u64) -> bool {
    *value == 1
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct CanvasFileRef<'a> {
    format: &'static str,
    version: u64,
    #[serde(skip_serializing_if = "is_canvas")]
    kind: Kind,
    revision: u64,
    pages: Vec<&'a Page>,
    frames: Vec<FrameRecordRef<'a>>,
    guides: &'a [Guide],
    assets: Vec<FileAssetRef<'a>>,
    #[serde(skip_serializing_if = "<[_]>::is_empty")]
    components: &'a [crate::components::ComponentDef],
    #[serde(skip_serializing_if = "Option::is_none")]
    publication: Option<&'a crate::components::Publication>,
    #[serde(skip_serializing_if = "<[_]>::is_empty")]
    tokens: &'a [crate::tokens::Token],
    #[serde(skip_serializing_if = "<[_]>::is_empty")]
    themes: &'a [crate::tokens::Theme],
    #[serde(skip_serializing_if = "Vec::is_empty")]
    comments: Vec<&'a Thread>,
    #[serde(skip_serializing_if = "<[_]>::is_empty")]
    links: &'a [Link],
    #[serde(skip_serializing_if = "<[_]>::is_empty")]
    anchors: &'a [Anchor],
    #[serde(skip_serializing_if = "BTreeSet::is_empty")]
    removed_anchors: &'a BTreeSet<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    storybook: Option<StorybookRef<'a>>,
}

/// Writes the file. With `asset_data` false, assets' bytes are left out.
pub fn to_json(state: &State, asset_data: bool) -> String {
    let file = CanvasFileRef {
        format: FORMAT,
        version: VERSION,
        kind: state.kind,
        revision: state.revision,
        pages: state.pages.iter().map(|p| &p.page).collect(),
        frames: state
            .frames_in_order()
            .map(|f| FrameRecordRef {
                id: &f.id,
                page: &f.page,
                name: &f.name,
                x: f.x,
                y: f.y,
                width: f.width,
                height: f.height,
                rotation: f.rotation,
                hidden: f.hidden,
                locked: f.locked,
                standalone: f.standalone,
                html: f.doc.source(),
                element_ids: f.doc.runs(),
                next_element_id: f.doc.next_element_id(),
                revision: f.revision,
                created_at: f.created_at,
                created_by: &f.created_by,
                updated_at: f.updated_at,
                updated_by: &f.updated_by,
                approval: f.approval.as_ref(),
                versions: f.versions.iter().map(AsRef::as_ref).collect(),
                next_version: f.next_version,
            })
            .collect(),
        guides: &state.guides,
        assets: state
            .assets
            .iter()
            .map(|a| FileAssetRef {
                id: &a.id,
                name: &a.name,
                mime: &a.mime,
                font: a.font.as_ref(),
                data: asset_data.then(|| base64_encode(&a.bytes)),
            })
            .collect(),
        components: &state.components.components,
        publication: state.components.publication.as_ref(),
        tokens: &state.tokens.tokens,
        themes: &state.tokens.themes,
        comments: state.comments.iter().map(AsRef::as_ref).collect(),
        links: &state.links,
        anchors: &state.anchors,
        removed_anchors: &state.removed_anchors,
        storybook: (!state.storybook.is_empty()).then_some(StorybookRef {
            sources: &state.storybook,
        }),
    };
    serde_json::to_string(&file).expect("a canvas serializes")
}

fn bad(message: impl Into<String>) -> Error {
    Error::new("invalid_file", message)
}

/// Checks a frame record's fields (CANVAS-MODEL-007), as `restoreFrame` and the file need.
pub fn check_frame_record(r: &FrameRecord) -> Result<()> {
    let at = |what: &str, e: Error| {
        Error::new(
            e.code(),
            format!("frame {:?}: {what}: {}", r.id, e.message()),
        )
    };
    check_id(&r.id).map_err(|e| at("id", e))?;
    if check_name(&r.name, 100, "frame name").map_err(|e| at("name", e))? != r.name {
        return Err(Error::invalid(format!(
            "frame {:?}: its name has white space around it",
            r.id
        )));
    }
    let range = |value: f64, min: f64, max: f64, what: &str| {
        if value.is_finite() && value >= min && value <= max {
            Ok(())
        } else {
            Err(Error::invalid(format!(
                "frame {:?}: {what} is out of its range",
                r.id
            )))
        }
    };
    range(r.x, -1e6, 1e6, "x")?;
    range(r.y, -1e6, 1e6, "y")?;
    range(r.width, 1.0, 30_000.0, "width")?;
    range(r.height, 1.0, 100_000.0, "height")?;
    if !(r.rotation.is_finite() && r.rotation > -180.0 && r.rotation <= 180.0) {
        return Err(Error::invalid(format!(
            "frame {:?}: rotation is out of its range",
            r.id
        )));
    }
    if r.html.len() > MAX_SOURCE_BYTES {
        return Err(Error::too_large(format!(
            "frame {:?}: its source is over {MAX_SOURCE_BYTES} bytes",
            r.id
        )));
    }
    if r.next_element_id == 0 || r.revision == 0 || r.next_version == 0 {
        return Err(Error::invalid(format!("frame {:?}: a counter is 0", r.id)));
    }
    r.created_by.check().map_err(|e| at("createdBy", e))?;
    r.updated_by.check().map_err(|e| at("updatedBy", e))?;
    if let Some(approval) = &r.approval {
        approval.by.check().map_err(|e| at("approval", e))?;
        if let Some(via) = &approval.via {
            via.check().map_err(|e| at("approval", e))?;
        }
    }
    if r.versions.len() > MAX_VERSIONS {
        return Err(Error::invalid(format!(
            "frame {:?} keeps more than {MAX_VERSIONS} versions",
            r.id
        )));
    }
    let mut ids = BTreeSet::new();
    let mut total = 0usize;
    for v in &r.versions {
        total = total.saturating_add(v.html.len());
        if v.html.len() > MAX_SOURCE_BYTES || total > crate::model::MAX_VERSION_BYTES {
            return Err(Error::too_large(format!(
                "frame {:?}: its versions are over {} bytes of source together",
                r.id,
                crate::model::MAX_VERSION_BYTES
            )));
        }
        let fits = (1.0..=30_000.0).contains(&v.width) && (1.0..=100_000.0).contains(&v.height);
        if !fits {
            return Err(Error::invalid(format!(
                "frame {:?}: version {:?}'s size is out of its range",
                r.id, v.id
            )));
        }
        let n =
            v.id.strip_prefix('v')
                .filter(|d| !d.starts_with('0'))
                .and_then(|d| d.parse::<u64>().ok())
                .filter(|&n| n >= 1 && n < r.next_version);
        if n.is_none() || !ids.insert(v.id.clone()) {
            return Err(Error::invalid(format!(
                "frame {:?}: {:?} is not a version id it issued",
                r.id, v.id
            )));
        }
        v.saved_by.check().map_err(|e| at("version", e))?;
        if let Some(label) = &v.label {
            crate::util::check_text_len(label, 100, "version label")
                .map_err(|e| at("version", e))?;
        }
    }
    Ok(())
}

/// Reads a file. `asset_data` gives the bytes of assets written without `data`.
pub fn from_json(json: &str, asset_data: Option<&BTreeMap<String, Vec<u8>>>) -> Result<State> {
    from_json_loading(json, asset_data, false)
}

/// As `from_json`; with `loading`, a video whose bytes are not given is taken as loading: its
/// bytes come later (`Canvas::fill_asset`, CANVAS-MODEL-002).
pub fn from_json_loading(
    json: &str,
    asset_data: Option<&BTreeMap<String, Vec<u8>>>,
    loading: bool,
) -> Result<State> {
    let value: serde_json::Value =
        serde_json::from_str(json).map_err(|e| bad(format!("this is not JSON: {e}")))?;
    let format = value.get("format").and_then(|f| f.as_str());
    let version = value.get("version").and_then(serde_json::Value::as_u64);
    if format != Some(FORMAT) || version != Some(VERSION) {
        return Err(bad(format!(
            "this is not a {FORMAT} file of version {VERSION}"
        )));
    }
    let file: CanvasFile = serde_json::from_str(json).map_err(|e| {
        bad(format!(
            "the file is not a canvas: {}",
            crate::util::json_message(&e)
        ))
    })?;
    let state = read(file, asset_data, loading).map_err(|e| {
        if e.code() == "invalid_file" {
            e
        } else {
            e.in_file()
        }
    })?;
    // A file is taken as it is or not at all: one that would not be written back the same is
    // refused, never fixed on the way in. Asset bytes are omitted because `comparable` strips
    // `data` anyway (avoiding base64-encoding up to 500 MiB on every open).
    let back: serde_json::Value =
        serde_json::from_str(&to_json(&state, false)).expect("a canvas serializes");
    if let Some(path) = first_difference(&comparable(value), &comparable(back), "") {
        return Err(bad(format!(
            "{path} is not as this engine writes it; the file is not taken"
        )));
    }
    Ok(state)
}

/// A file's JSON for comparing with how the engine writes it: asset bytes left out (they may
/// come beside the file), every number as a float, and fields at their defaults (absent, `null`,
/// `false`, `0`, empty) left out, as CANVAS-MODEL-002 reads them.
fn comparable(mut value: serde_json::Value) -> serde_json::Value {
    fn is_default(v: &serde_json::Value) -> bool {
        match v {
            serde_json::Value::Null | serde_json::Value::Bool(false) => true,
            serde_json::Value::Number(n) => n.as_f64() == Some(0.0),
            serde_json::Value::String(s) => s.is_empty(),
            serde_json::Value::Array(a) => a.is_empty(),
            serde_json::Value::Object(o) => o.is_empty(),
            serde_json::Value::Bool(true) => false,
        }
    }
    fn numbers(v: &mut serde_json::Value) {
        match v {
            serde_json::Value::Number(n) => {
                if let Some(f) = n.as_f64().and_then(serde_json::Number::from_f64) {
                    *n = f;
                }
            }
            serde_json::Value::Array(items) => items.iter_mut().for_each(numbers),
            serde_json::Value::Object(map) => {
                map.values_mut().for_each(numbers);
                map.retain(|_, v| !is_default(v));
            }
            _ => {}
        }
    }
    if let Some(assets) = value
        .get_mut("assets")
        .and_then(serde_json::Value::as_array_mut)
    {
        for asset in assets {
            if let Some(asset) = asset.as_object_mut() {
                asset.remove("data");
            }
        }
    }
    numbers(&mut value);
    value
}

/// The path of the first place two JSON values differ.
fn first_difference(
    given: &serde_json::Value,
    written: &serde_json::Value,
    at: &str,
) -> Option<String> {
    use serde_json::Value;
    match (given, written) {
        (Value::Object(left), Value::Object(right)) => {
            for (key, value) in left {
                let here = format!("{at}.{key}");
                match right.get(key) {
                    Some(other) => {
                        if let Some(path) = first_difference(value, other, &here) {
                            return Some(path);
                        }
                    }
                    None => return Some(here),
                }
            }
            right
                .keys()
                .find(|key| !left.contains_key(*key))
                .map(|key| format!("{at}.{key}"))
        }
        (Value::Array(left), Value::Array(right)) => {
            if left.len() != right.len() {
                return Some(at.to_owned());
            }
            left.iter()
                .zip(right)
                .enumerate()
                .find_map(|(i, (value, other))| {
                    first_difference(value, other, &format!("{at}[{i}]"))
                })
        }
        _ => (given != written).then(|| at.to_owned()),
    }
}

fn read(
    file: CanvasFile,
    asset_data: Option<&BTreeMap<String, Vec<u8>>>,
    loading: bool,
) -> Result<State> {
    let mut ids: BTreeSet<String> = BTreeSet::new();
    let mut claim = |id: &str, what: &str| -> Result<()> {
        check_id(id).map_err(|e| bad(format!("{what} {id:?}: {}", e.message())))?;
        if !ids.insert(id.to_owned()) {
            return Err(bad(format!("{what} {id:?}: the id is used twice")));
        }
        Ok(())
    };
    if file.pages.is_empty() || file.pages.len() > MAX_PAGES {
        return Err(bad(format!("a canvas has 1 to {MAX_PAGES} pages")));
    }
    let mut pages: Vec<PageSlot> = Vec::new();
    for page in &file.pages {
        claim(&page.id, "page")?;
        let name = check_name(&page.name, 100, "page name")
            .map_err(|e| bad(format!("page {:?}: {}", page.id, e.message())))?;
        if name != page.name || pages.iter().any(|p| same_name(&p.page.name, &name)) {
            return Err(bad(format!(
                "page {:?}: its name is not a page name of its own",
                page.id
            )));
        }
        let background = page
            .background
            .as_deref()
            .map(colour_rgb)
            .transpose()
            .map_err(|e| bad(format!("page {:?}: {}", page.id, e.message())))?;
        pages.push(PageSlot {
            page: Page {
                background,
                ..page.clone()
            },
            stack: Vec::new(),
        });
    }
    if file.frames.len() > MAX_FRAMES {
        return Err(bad(format!("a canvas holds at most {MAX_FRAMES} frames")));
    }
    let mut frames = BTreeMap::new();
    for record in file.frames {
        claim(&record.id, "frame")?;
        check_frame_record(&record).map_err(Error::in_file)?;
        let Some(slot) = pages.iter_mut().find(|p| p.page.id == record.page) else {
            return Err(bad(format!(
                "frame {:?} is on page {:?}, which is not there",
                record.id, record.page
            )));
        };
        slot.stack.push(record.id.clone());
        frames.insert(record.id.clone(), Arc::new(Frame::from_record(record)));
    }
    for slot in &pages {
        if let Some(start) = &slot.page.flow_start
            && !slot.stack.contains(start)
        {
            return Err(bad(format!(
                "page {:?} starts its flow on {start:?}, which is not a frame of it",
                slot.page.id
            )));
        }
    }
    if file.guides.len() > MAX_GUIDES {
        return Err(bad(format!(
            "a canvas holds at most {MAX_GUIDES} ruler guides"
        )));
    }
    for guide in &file.guides {
        claim(&guide.id, "guide")?;
        if !pages.iter().any(|p| p.page.id == guide.page) {
            return Err(bad(format!(
                "guide {:?} is on a page that is not there",
                guide.id
            )));
        }
        if !(guide.at.is_finite() && guide.at.abs() <= 1e6) {
            return Err(bad(format!("guide {:?} is out of its range", guide.id)));
        }
    }
    if file.assets.len() > MAX_ASSETS {
        return Err(bad(format!("a canvas holds at most {MAX_ASSETS} assets")));
    }
    let mut state = State {
        kind: file.kind,
        revision: file.revision,
        pages,
        frames,
        guides: file.guides,
        ..State::default()
    };
    let mut total = 0;
    for asset in file.assets {
        claim(&asset.id, "asset")?;
        let given = match &asset.data {
            Some(data) => Some(
                base64_decode(data)
                    .ok_or_else(|| bad(format!("asset {:?}: its data is not base64", asset.id)))?,
            ),
            None => asset_data.and_then(|map| map.get(&asset.id)).cloned(),
        };
        crate::util::check_text_len(&asset.name, 255, "file name")
            .map_err(|e| bad(format!("asset {:?}: {}", asset.id, e.message())))?;
        // A video may be taken loading: no bytes until they are filled in. Every asset's bytes
        // are checked as they come, and none is empty, so empty bytes mark a loading one.
        let (bytes, (width, height)) = match given {
            None if loading
                && asset.font.is_none()
                && crate::assets::is_video_mime(&asset.mime) =>
            {
                (Vec::new(), (None, None))
            }
            None => return Err(bad(format!("asset {:?}: its bytes are missing", asset.id))),
            Some(bytes) => {
                let size = crate::assets::check(&asset.mime, &bytes, asset.font.as_ref())
                    .map_err(|e| bad(format!("asset {:?}: {}", asset.id, e.message())))?;
                (bytes, size)
            }
        };
        if let Some(face) = &asset.font {
            crate::assets::check_font_unique(&state, face, None)
                .map_err(|e| bad(format!("asset {:?}: {}", asset.id, e.message())))?;
        }
        total += bytes.len();
        if total > MAX_ASSET_BYTES {
            return Err(bad("a canvas's assets are at most 500 MiB together"));
        }
        state.assets.push(Arc::new(Asset {
            id: asset.id,
            name: asset.name,
            mime: asset.mime,
            font: asset.font,
            bytes: Arc::from(bytes),
            width,
            height,
        }));
    }
    for thread in &file.comments {
        if thread.messages.first().is_none_or(|m| m.id != thread.id) {
            return Err(bad(format!(
                "thread {:?}: its id is not its first message's",
                thread.id
            )));
        }
        for message in &thread.messages {
            claim(&message.id, "comment")?;
            message.author.check().map_err(Error::in_file)?;
            crate::comments::check_text(&message.text).map_err(Error::in_file)?;
        }
        crate::comments::check_stored_anchor(&thread.anchor).map_err(Error::in_file)?;
        let missing = match &thread.anchor {
            CommentAnchor::Page { page, .. } => state.page(page).is_none(),
            anchor => anchor.frame_id().is_some_and(|f| state.frame(f).is_none()),
        };
        if missing {
            return Err(bad(format!(
                "thread {:?} is on something that is not there",
                thread.id
            )));
        }
    }
    for link in &file.links {
        claim(&link.id, "link")?;
    }
    for anchor in &file.anchors {
        claim(&anchor.id, "anchor")?;
    }
    for id in &file.removed_anchors {
        claim(id, "removed anchor")?;
    }
    for def in &file.components {
        claim(&def.id, "component")?;
    }
    for token in &file.tokens {
        claim(&token.id, "token")?;
    }
    for theme in &file.themes {
        claim(&theme.id, "theme")?;
    }
    for item in file.storybook.iter().flat_map(|s| &s.sources) {
        if let Some(id) = item.get("id").and_then(|v| v.as_str()) {
            claim(id, "object")?;
        }
    }
    state.tokens = Arc::new(
        crate::tokens::Tokens::from_parts(file.tokens, file.themes)
            .map_err(|e| bad(format!("tokens: {}", e.message())))?,
    );
    let components = crate::components::Components {
        components: file.components,
        publication: file.publication,
    };
    components
        .check()
        .map_err(|e| bad(format!("components: {}", e.message())))?;
    state.components = Arc::new(components);
    state.comments = file.comments.into_iter().map(Arc::new).collect();
    state.links = file.links;
    state.anchors = file.anchors;
    state.removed_anchors = file.removed_anchors;
    state.storybook = file.storybook.map(|s| s.sources).unwrap_or_default();
    crate::page::check_file(&state).map_err(bad)?;
    Ok(state)
}
