//! The canvas (or HTML) page as a workbook's tab ([`TabEngine`], docs/vision.md).

use usual_base::{Assets, LinkAddress, LinkError, LinkValue, TabEngine, TabSpan};

use crate::Canvas;

impl TabEngine for Canvas {
    const KIND: &'static str = "canvas";
    const SPAN: TabSpan = TabSpan::One;
    const TAB_KINDS: &'static [&'static str] = &["canvas", "html"];

    fn create() -> usual_base::Result<Self> {
        Ok(Self::new())
    }

    fn open_checkpoint<'a>(
        manifest: &[u8],
        chunks: &(dyn Fn(&str) -> Option<&'a [u8]> + '_),
        assets: Option<&Assets>,
    ) -> usual_base::Result<Self> {
        Self::from_checkpoint_with_assets(manifest, chunks, assets)
    }

    /// A canvas keeps its assets' bytes itself: they are given to the store. Bytes it lacks
    /// are taken from the store when it is opened ([`TabEngine::open_checkpoint`]) or when an
    /// operation names them.
    fn share_assets(&mut self, store: &mut Assets) {
        for asset in &self.state().assets {
            if !asset.bytes.is_empty() {
                store.add(&asset.bytes);
            }
        }
    }

    fn link_value(&self, _part: Option<&str>, at: &LinkAddress) -> Result<LinkValue, LinkError> {
        match at {
            LinkAddress::Anchor { anchor } => self
                .state()
                .link_value(anchor)
                .map_err(|_| LinkError::MissingAddress),
            // A canvas's places are anchors: it has no addresses of its own.
            LinkAddress::Range { .. } => Err(LinkError::MissingAddress),
        }
    }
}

#[cfg(feature = "json-snapshots")]
impl usual_base::JsonSnapshot for Canvas {
    fn from_json(
        json: &str,
        assets: Option<&std::collections::BTreeMap<String, Vec<u8>>>,
    ) -> usual_base::Result<Self> {
        Canvas::from_json(json, assets)
    }

    fn to_json(&self) -> usual_base::Result<String> {
        Canvas::to_json(self, false)
    }
}
