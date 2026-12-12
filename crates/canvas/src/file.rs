//! The native canvas file, `usual-office/canvas` version 1 (CANVAS-MODEL-002).

use std::collections::{BTreeMap, BTreeSet};
use std::sync::Arc;

use serde::{Deserialize, Serialize};

use crate::comments::{CommentAnchor, Thread};
use crate::error::{Error, Result};
use crate::links::{Anchor, Link};
use crate::model::{
    Asset, FontFace, Frame, FrameRecord, Guide, Kind, MAX_ASSET_BYTES, MAX_ASSETS, MAX_FRAMES,
    MAX_GUIDES, MAX_PAGES, Page, PageSlot, State,
};
use crate::util::{base64_decode, base64_encode, check_id, check_name, colour_rgb, same_name};

pub const FORMAT: &str = "usual-office/canvas";
pub const VERSION: u64 = 1;

/// An asset: a picture, video or font file the canvas uses. Its bytes are in `data`, or kept
/// apart from the content and named by `asset`.
#[derive(Debug, Serialize, Deserialize)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct FileAsset {
    id: String,
    name: String,
    mime: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    font: Option<FontFace>,
    /// The bytes, as base64, when written with them.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    data: Option<String>,
    /// The SHA-256 of the bytes, written when `data` is left out: bytes kept apart from the
    /// content are found by it (decision 0037).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    asset: Option<String>,
}

/// The Storybook sources imported into the canvas (CANVAS-IO-018).
#[derive(Debug, Default, Serialize, Deserialize)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(deny_unknown_fields)]
pub(crate) struct Storybook {
    #[serde(default)]
    #[cfg_attr(
        feature = "schema",
        schemars(with = "Vec<crate::schema::StorybookSource>")
    )]
    sources: Vec<serde_json::Value>,
}

/// A canvas's native file, `usual-office/canvas` version 1 (CANVAS-MODEL-002), as `to_json`
/// writes it and `from_json` reads it. A canvas tab's file and an HTML tab's page canvas
/// (`kind: "html"`) are both one.
#[derive(Debug, Serialize, Deserialize)]
#[cfg_attr(
    feature = "schema",
    derive(schemars::JsonSchema),
    schemars(rename = "CanvasFile")
)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct CanvasFile {
    #[cfg_attr(feature = "schema", schemars(extend("const" = "usual-office/canvas")))]
    format: String,
    #[cfg_attr(feature = "schema", schemars(extend("const" = 1)))]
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
    #[serde(skip_serializing_if = "Option::is_none")]
    asset: Option<String>,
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
                // A loading video has no bytes yet, so no SHA-256 to name.
                asset: (!asset_data && !a.bytes.is_empty())
                    .then(|| usual_base::asset::id(&a.bytes)),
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

pub use crate::frames::check_frame_record;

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
    let obj =
        usual_base::de::scan_object(json).map_err(|e| bad(format!("this is not JSON: {e}")))?;
    let format = obj.tag("format");
    let version = obj
        .get("version")
        .and_then(|v| usual_base::de::field::<u64>(v).ok());
    if format.as_deref() != Some(FORMAT) || version != Some(VERSION) {
        return Err(bad(format!(
            "this is not a {FORMAT} file of version {VERSION}"
        )));
    }
    let file = usual_base::de_map!(
        obj,
        CanvasFile,
        deny(""),
        {
            req "format" => format: String,
            req "version" => version: u64,
            def "kind" => kind: Kind,
            req "revision" => revision: u64,
            req "pages" => pages: Vec<Page>,
            def "frames" => frames: Vec<FrameRecord>,
            def "guides" => guides: Vec<Guide>,
            def "assets" => assets: Vec<FileAsset>,
            def "components" => components: Vec<crate::components::ComponentDef>,
            opt "publication" => publication: crate::components::Publication,
            def "tokens" => tokens: Vec<crate::tokens::Token>,
            def "themes" => themes: Vec<crate::tokens::Theme>,
            def "comments" => comments: Vec<Thread>,
            def "links" => links: Vec<Link>,
            def "anchors" => anchors: Vec<Anchor>,
            def "removedAnchors" => removed_anchors: BTreeSet<String>,
            opt "storybook" => storybook: Storybook
        },
        CanvasFile {
            format,
            version,
            kind,
            revision,
            pages,
            frames,
            guides,
            assets,
            components,
            publication,
            tokens,
            themes,
            comments,
            links,
            anchors,
            removed_anchors,
            storybook,
        }
    )
    .map_err(|e| {
        bad(format!(
            "the file is not a canvas: {}",
            crate::util::json_message(&e)
        ))
    })?;
    read(file, asset_data, loading).map_err(|e| {
        if e.code() == "invalid_file" {
            e
        } else {
            e.in_file()
        }
    })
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
            // Bytes kept apart are given by their SHA-256, or by the asset's ID in the canvas.
            None => asset_data
                .and_then(|map| {
                    asset
                        .asset
                        .as_ref()
                        .and_then(|sha| map.get(sha))
                        .or_else(|| map.get(&asset.id))
                })
                .cloned(),
        };
        if let (Some(sha), Some(bytes)) = (&asset.asset, &given)
            && usual_base::asset::id(bytes) != *sha
        {
            return Err(bad(format!(
                "asset {:?}: its bytes are not the ones its SHA-256 names",
                asset.id
            )));
        }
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
