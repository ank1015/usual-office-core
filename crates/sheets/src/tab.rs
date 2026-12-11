//! The sheets as a workbook's tabs ([`TabEngine`], docs/vision.md): one engine backs every
//! sheet tab of a workbook, so its formulas share one dependency graph (decision 0034).

use usual_base::{
    Assets, ChunkedCheckpoint, LinkAddress, LinkError, LinkValue, TabEngine, TabSpan,
};

use crate::Sheets;

impl TabEngine for Sheets {
    const KIND: &'static str = "sheets";
    const SPAN: TabSpan = TabSpan::Shared;

    fn create() -> usual_base::Result<Self> {
        Ok(Self::new())
    }

    fn open_checkpoint<'a>(
        manifest: &[u8],
        chunks: &(dyn Fn(&str) -> Option<&'a [u8]> + '_),
        assets: Option<&Assets>,
    ) -> usual_base::Result<Self> {
        let mut sheets = <Self as ChunkedCheckpoint>::from_checkpoint(manifest, chunks)?;
        if let Some(store) = assets {
            lend(&mut sheets, store);
        }
        Ok(sheets)
    }

    fn share_assets(&mut self, store: &mut Assets) {
        store.extend(self.assets());
        lend(self, store);
    }

    /// `part` is the sheet's ID; `at` a hidden name's anchor or an A1 address.
    fn link_value(&self, part: Option<&str>, at: &LinkAddress) -> Result<LinkValue, LinkError> {
        let sheet = part.ok_or(LinkError::MissingAddress)?;
        Sheets::link_value(self, sheet, at)
    }
}

/// Lends the sheets the bytes they name and lack from `store`.
fn lend(sheets: &mut Sheets, store: &Assets) {
    if store.is_empty() {
        return;
    }
    let ids = sheets.asset_ids();
    let missing = store.subset_missing(ids.iter().map(String::as_str), sheets.assets());
    if !missing.is_empty() {
        sheets.keep_assets(&missing);
    }
}

#[cfg(feature = "json-snapshots")]
impl usual_base::JsonSnapshot for Sheets {
    fn from_json(
        json: &str,
        assets: Option<&std::collections::BTreeMap<String, Vec<u8>>>,
    ) -> usual_base::Result<Self> {
        let mut sheets = crate::file::from_json(json)?;
        if let Some(bytes) = assets {
            let mut kept = Assets::default();
            for b in bytes.values() {
                kept.add(b);
            }
            sheets.keep_assets(&kept);
        }
        Ok(sheets)
    }

    fn to_json(&self) -> usual_base::Result<String> {
        Ok(crate::file::to_json(self))
    }
}
