//! The native file (SLIDES-MODEL-002): the deck as one JSON object.

use crate::Error;
use crate::model::{Deck, walk};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};
use std::sync::Arc;

pub const FORMAT: &str = "usual-office/slides";
pub const VERSION: u32 = 1;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Out<'a> {
    format: &'static str,
    version: u32,
    #[serde(flatten)]
    deck: &'a Deck,
    #[serde(skip_serializing_if = "Option::is_none")]
    asset_data: Option<BTreeMap<&'a str, String>>,
}

/// The file's own fields. The deck is read apart from them, from the same text: a flattened
/// deck would be read through serde's buffered content, a second copy of every reader.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Head {
    format: String,
    version: u32,
    #[serde(default)]
    asset_data: BTreeMap<String, String>,
}

impl Deck {
    /// The native file (`deck.toJson`). With `asset_data`, every asset's bytes are in it as
    /// base64; without, only its id and SHA-256, for the workbook's asset store.
    pub fn to_json(&self, asset_data: bool) -> String {
        let out = Out {
            format: FORMAT,
            version: VERSION,
            deck: self,
            asset_data: asset_data.then(|| {
                self.assets
                    .iter()
                    .filter(|a| !a.bytes.is_empty())
                    .map(|a| (a.id.as_str(), usual_ooxml::asset::base64(&a.bytes)))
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
    pub fn from_json(
        json: &str,
        asset_data: Option<&BTreeMap<String, Vec<u8>>>,
    ) -> Result<Deck, Error> {
        let not =
            |e: serde_json::Error| Error::invalid_file(format!("This is not a slides file: {e}"));
        let file: Head = serde_json::from_str(json).map_err(not)?;
        if file.format != FORMAT {
            return Err(Error::invalid_file(format!(
                "This is a {} file, not a slides file",
                file.format
            )));
        }
        if file.version != VERSION {
            return Err(Error::invalid_file(format!(
                "Version {} of the slides file can't be opened here",
                file.version
            )));
        }
        let mut deck: Deck = serde_json::from_str(json).map_err(not)?;
        for a in &mut deck.assets {
            let bytes = asset_data.and_then(|d| d.get(&a.id).cloned()).or_else(|| {
                file.asset_data
                    .get(&a.id)
                    .and_then(|b| usual_ooxml::asset::from_base64(b))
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
