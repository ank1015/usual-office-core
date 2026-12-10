//! The native file (SLIDES-MODEL-002): the deck as one JSON object.

use crate::Error;
use crate::model::{
    Asset, CustomShow, Deck, KeptPart, Master, NotesMaster, NotesSize, Package, Part, Section,
    Slide, SlideSize, Theme, walk,
};
use crate::pml::{
    CommentAuthorListXml, CorePropsXml, ModernAuthorListXml, PresentationPropsXml, PresentationXml,
};
use serde::Serialize;
use std::collections::{BTreeMap, BTreeSet};
use std::sync::Arc;
use usual_drawingml::Kept;
use usual_drawingml::table::TableStyleList;

pub const FORMAT: &str = "usual-office/slides";
pub const VERSION: u32 = 1;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Out<'a> {
    format: &'static str,
    version: u32,
    revision: u64,
    size: &'a SlideSize,
    notes_size: &'a NotesSize,
    themes: &'a [Theme],
    masters: &'a [Master],
    slides: &'a [Slide],
    #[serde(skip_serializing_if = "<[_]>::is_empty")]
    sections: &'a [Section],
    #[serde(skip_serializing_if = "Kept::is_empty")]
    sections_kept: &'a Kept,
    #[serde(skip_serializing_if = "<[_]>::is_empty")]
    shows: &'a [CustomShow],
    #[serde(skip_serializing_if = "Option::is_none")]
    notes_master: Option<&'a NotesMaster>,
    #[serde(skip_serializing_if = "Option::is_none")]
    handout_master: Option<&'a NotesMaster>,
    #[serde(skip_serializing_if = "<[_]>::is_empty")]
    assets: &'a [Asset],
    #[serde(skip_serializing_if = "Option::is_none")]
    comment_authors: Option<&'a Part<CommentAuthorListXml>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    authors: Option<&'a Part<ModernAuthorListXml>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    show_settings: Option<&'a Part<PresentationPropsXml>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    table_styles: Option<&'a Part<TableStyleList>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    properties: Option<&'a Part<CorePropsXml>>,
    presentation: &'a Part<PresentationXml>,
    #[serde(skip_serializing_if = "<[_]>::is_empty")]
    kept: &'a [KeptPart],
    #[serde(skip_serializing_if = "<[_]>::is_empty")]
    charts: &'a [crate::chart::ChartPart],
    package: &'a Package,
    #[serde(skip_serializing_if = "Option::is_none")]
    asset_data: Option<BTreeMap<&'a str, String>>,
}

impl Deck {
    /// The native file (`deck.toJson`). With `asset_data`, every asset's bytes are in it as
    /// base64; without, only its id and SHA-256, for the workbook's asset store.
    pub fn to_json(&self, asset_data: bool) -> String {
        let out = Out {
            format: FORMAT,
            version: VERSION,
            revision: self.revision,
            size: &self.size,
            notes_size: &self.notes_size,
            themes: &self.themes,
            masters: &self.masters,
            slides: &self.slides,
            sections: &self.sections,
            sections_kept: &self.sections_kept,
            shows: &self.shows,
            notes_master: self.notes_master.as_ref(),
            handout_master: self.handout_master.as_ref(),
            assets: &self.assets,
            comment_authors: self.comment_authors.as_ref(),
            authors: self.authors.as_ref(),
            show_settings: self.show_settings.as_ref(),
            table_styles: self.table_styles.as_ref(),
            properties: self.properties.as_ref(),
            presentation: &self.presentation,
            kept: &self.kept,
            charts: &self.charts,
            package: &self.package,
            asset_data: asset_data.then(|| {
                self.assets
                    .iter()
                    .filter(|a| !a.bytes.is_empty())
                    .map(|a| (a.id.as_str(), usual_base::asset::base64(&a.bytes)))
                    .collect()
            }),
        };
        serde_json::to_string(&out).unwrap_or_default()
    }

    /// Opens a native file (`Deck.fromJson`), with asset bytes by id from the file or given
    /// here. An asset whose bytes are missing opens empty and is listed by
    /// [`Deck::missing_assets`].
    ///
    /// # Errors
    ///
    /// `invalid_file` for another format or version, a broken reference or a duplicated id.
    #[allow(clippy::too_many_lines)]
    pub fn from_json(
        json: &str,
        asset_data: Option<&BTreeMap<String, Vec<u8>>>,
    ) -> Result<Deck, Error> {
        let not =
            |e: serde_json::Error| Error::invalid_file(format!("This is not a slides file: {e}"));
        let obj = usual_base::de::scan_object(json).map_err(not)?;
        let format: String = usual_base::de::field(
            obj.get("format")
                .ok_or_else(|| not(usual_base::de::missing_field("format")))?,
        )
        .map_err(not)?;
        let version: u32 = usual_base::de::field(
            obj.get("version")
                .ok_or_else(|| not(usual_base::de::missing_field("version")))?,
        )
        .map_err(not)?;
        if format != FORMAT {
            return Err(Error::invalid_file(format!(
                "This is a {format} file, not a slides file"
            )));
        }
        if version != VERSION {
            return Err(Error::invalid_file(format!(
                "Version {version} of the slides file can't be opened here"
            )));
        }
        let (mut deck, embedded_assets) = usual_base::de_map!(
            obj,
            (Deck, BTreeMap<String, String>),
            allow,
            {
                req "revision" => revision: u64,
                req "size" => size: SlideSize,
                req "notesSize" => notes_size: NotesSize,
                req "themes" => themes: Vec<Theme>,
                req "masters" => masters: Vec<Master>,
                req "slides" => slides: Vec<Slide>,
                def "sections" => sections: Vec<Section>,
                def "sectionsKept" => sections_kept: Kept,
                def "shows" => shows: Vec<CustomShow>,
                opt "notesMaster" => notes_master: NotesMaster,
                opt "handoutMaster" => handout_master: NotesMaster,
                def "assets" => assets: Vec<Asset>,
                opt "commentAuthors" => comment_authors: Part<CommentAuthorListXml>,
                opt "authors" => authors: Part<ModernAuthorListXml>,
                opt "showSettings" => show_settings: Part<PresentationPropsXml>,
                opt "tableStyles" => table_styles: Part<TableStyleList>,
                opt "properties" => properties: Part<CorePropsXml>,
                req "presentation" => presentation: Part<PresentationXml>,
                def "kept" => kept: Vec<KeptPart>,
                def "charts" => charts: Vec<crate::chart::ChartPart>,
                def "package" => package: Package,
                def "assetData" => asset_data: BTreeMap<String, String>
            },
            (
                Deck {
                    revision,
                    size,
                    notes_size,
                    themes,
                    masters,
                    slides,
                    sections,
                    sections_kept,
                    shows,
                    notes_master,
                    handout_master,
                    assets,
                    comment_authors,
                    authors,
                    show_settings,
                    table_styles,
                    properties,
                    presentation,
                    kept,
                    charts,
                    package,
                    unchanged: BTreeMap::new(),
                },
                asset_data,
            )
        )
        .map_err(not)?;
        for a in &mut deck.assets {
            let bytes = asset_data.and_then(|d| d.get(&a.id).cloned()).or_else(|| {
                embedded_assets
                    .get(&a.id)
                    .and_then(|b| usual_base::asset::from_base64(b))
            });
            if let Some(b) = bytes {
                a.bytes = Arc::from(b);
            }
        }
        check(&deck)?;
        Ok(deck)
    }

    /// The assets the deck names whose bytes it does not have.
    pub fn missing_assets(&self) -> Vec<&str> {
        self.assets
            .iter()
            .filter(|a| a.bytes.is_empty() && a.sha256 != crate::sha256_hex(&[]))
            .map(|a| a.id.as_str())
            .collect()
    }
}

/// The references and ids a file must have right.
fn check(deck: &Deck) -> Result<(), Error> {
    let broken = |what: String| Err(Error::invalid_file(what));
    let mut ids = BTreeSet::new();
    let mut unique = |id: &str| -> Result<(), Error> {
        if ids.insert(id.to_owned()) {
            Ok(())
        } else {
            Err(Error::invalid_file(format!("The id {id} is used twice")))
        }
    };
    for t in &deck.themes {
        unique(&t.id)?;
    }
    for m in &deck.masters {
        unique(&m.id)?;
        if deck.theme(&m.theme).is_none() {
            return broken(format!(
                "Master {} uses theme {}, which is not in the file",
                m.id, m.theme
            ));
        }
        for l in &m.layouts {
            unique(&l.id)?;
        }
    }
    for s in &deck.slides {
        unique(&s.id)?;
        if deck.layout(&s.layout).is_none() {
            return broken(format!(
                "Slide {} uses layout {}, which is not in the file",
                s.id, s.layout
            ));
        }
    }
    for m in deck.notes_master.iter().chain(&deck.handout_master) {
        unique(&m.id)?;
        if let Some(t) = &m.theme
            && deck.theme(t).is_none()
        {
            return broken(format!("{} uses theme {t}, which is not in the file", m.id));
        }
    }
    for a in &deck.assets {
        unique(&a.id)?;
    }
    for s in &deck.sections {
        unique(&s.id)?;
    }
    for s in &deck.shows {
        unique(&s.id)?;
        if let Some(x) = s.slides.iter().find(|x| deck.slide(x).is_none()) {
            return broken(format!(
                "Custom show {} names slide {x}, which is not in the file",
                s.name
            ));
        }
    }
    for k in &deck.kept {
        if deck.asset(&k.asset).is_none() {
            return broken(format!(
                "Kept part {} names asset {}, which is not in the file",
                k.path, k.asset
            ));
        }
    }
    for owner in deck.owners() {
        let mut seen = BTreeSet::new();
        let mut twice = None;
        walk(owner.shapes(), &mut |s| {
            if !s.id().is_empty() && !seen.insert(s.id()) {
                twice.get_or_insert(s.id().to_owned());
            }
        });
        if let Some(id) = twice {
            return broken(format!("The object id {id} is used twice"));
        }
    }
    Ok(())
}
