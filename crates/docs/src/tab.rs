//! The document as a workbook's tab ([`TabEngine`], docs/vision.md).

use usual_base::{
    Assets, ChunkedCheckpoint, LinkAddress, LinkError, LinkValue, TabEngine, TabSpan,
};

use crate::Document;

impl TabEngine for Document {
    const KIND: &'static str = "document";
    const SPAN: TabSpan = TabSpan::One;
    const TAB_KINDS: &'static [&'static str] = &["document"];

    fn create() -> usual_base::Result<Self> {
        Ok(Self::default())
    }

    fn open_checkpoint<'a>(
        manifest: &[u8],
        chunks: &(dyn Fn(&str) -> Option<&'a [u8]> + '_),
        assets: Option<&Assets>,
    ) -> usual_base::Result<Self> {
        let mut doc = <Self as ChunkedCheckpoint>::from_checkpoint(manifest, chunks)?;
        if let Some(store) = assets {
            lend(&mut doc, store);
        }
        Ok(doc)
    }

    fn share_assets(&mut self, store: &mut Assets) {
        store.extend(self.assets());
        lend(self, store);
    }

    fn link_value(&self, _part: Option<&str>, at: &LinkAddress) -> Result<LinkValue, LinkError> {
        match at {
            LinkAddress::Anchor { anchor } => Document::link_value(self, anchor),
            // A document's places are anchors: it has no addresses of its own.
            LinkAddress::Range { .. } => Err(LinkError::MissingAddress),
        }
    }
}

/// Lends the document the bytes it names and lacks from `store`.
fn lend(doc: &mut Document, store: &Assets) {
    if store.is_empty() {
        return;
    }
    let ids = doc.asset_ids();
    let missing = store.subset_missing(ids.iter().map(String::as_str), doc.assets());
    if !missing.is_empty() {
        doc.keep_assets(&missing);
    }
}

#[cfg(feature = "json-snapshots")]
impl usual_base::JsonSnapshot for Document {
    fn from_json(
        json: &str,
        assets: Option<&std::collections::BTreeMap<String, Vec<u8>>>,
    ) -> usual_base::Result<Self> {
        let mut doc = Document::from_json(json)?;
        if let Some(bytes) = assets {
            let mut kept = Assets::default();
            for b in bytes.values() {
                kept.add(b);
            }
            doc.keep_assets(&kept);
        }
        Ok(doc)
    }

    fn to_json(&self) -> usual_base::Result<String> {
        Ok(Document::to_json(self))
    }
}
