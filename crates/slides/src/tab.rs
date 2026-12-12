//! The deck as a workbook's tab ([`TabEngine`], docs/vision.md). A deck shows links' values in
//! its fields but is no source of links, so it keeps [`TabEngine::link_value`]'s answer.

use usual_base::{Assets, TabEngine, TabSpan};

use crate::Deck;
use crate::template::NewSize;

impl TabEngine for Deck {
    const KIND: &'static str = "slides";
    const SPAN: TabSpan = TabSpan::One;
    const TAB_KINDS: &'static [&'static str] = &["slides"];

    fn create() -> usual_base::Result<Self> {
        Self::create(NewSize::Widescreen)
    }

    fn open_checkpoint<'a>(
        manifest: &[u8],
        chunks: &(dyn Fn(&str) -> Option<&'a [u8]> + '_),
        assets: Option<&Assets>,
    ) -> usual_base::Result<Self> {
        Self::from_checkpoint_with_assets(manifest, chunks, assets)
    }

    /// A deck keeps its assets' bytes itself: they are given to the store. Bytes it lacks are
    /// taken from the store when it is opened ([`TabEngine::open_checkpoint`]) or when an
    /// operation names them.
    fn share_assets(&mut self, store: &mut Assets) {
        for asset in &self.assets {
            if !asset.bytes.is_empty() {
                store.add(&asset.bytes);
            }
        }
    }
}

#[cfg(feature = "json-snapshots")]
impl usual_base::JsonSnapshot for Deck {
    fn from_json(
        json: &str,
        assets: Option<&std::collections::BTreeMap<String, Vec<u8>>>,
    ) -> usual_base::Result<Self> {
        Deck::from_json(json, assets)
    }

    fn to_json(&self) -> usual_base::Result<String> {
        Ok(Deck::to_json(self, false))
    }
}
