//! Assets (SLIDES-MODEL-015): bytes the deck holds once, added and removed as on the canvas.

use super::{take_id, taken_ids};
use crate::Error;
use crate::model::{Asset, Deck, Rels};
use crate::ops::Bytes;

/// At most 512 MiB an asset.
const MAX: usize = 512 * 1024 * 1024;

/// The types an asset can be, with the extension its part takes.
const TYPES: &[(&str, &str)] = &[
    ("image/png", "png"),
    ("image/jpeg", "jpeg"),
    ("image/gif", "gif"),
    ("image/webp", "webp"),
    ("image/svg+xml", "svg"),
    ("image/bmp", "bmp"),
    ("image/tiff", "tiff"),
    ("image/x-emf", "emf"),
    ("image/x-wmf", "wmf"),
    ("video/mp4", "mp4"),
    ("video/webm", "webm"),
    ("video/quicktime", "mov"),
    ("audio/mpeg", "mp3"),
    ("audio/mp4", "m4a"),
    ("audio/wav", "wav"),
    ("audio/ogg", "ogg"),
];

/// `addAsset`.
pub(crate) fn add(deck: &mut Deck, id: &str, mime: &str, bytes: &Bytes) -> Result<(), Error> {
    let mut taken = taken_ids(deck);
    take_id(&mut taken, id)?;
    let Some(&(_, ext)) = TYPES.iter().find(|(m, _)| *m == mime) else {
        let all: Vec<&str> = TYPES.iter().map(|(m, _)| *m).collect();
        return Err(Error::invalid(format!(
            "{mime:?} is not a type an asset can be: {}",
            all.join(", ")
        )));
    };
    let data = bytes
        .as_arc()
        .ok_or_else(|| Error::invalid("an asset's bytes are missing"))?;
    if data.len() > MAX {
        return Err(Error::new("too_large", "An asset is at most 512 MiB"));
    }
    if !usual_base::image::signature_matches(mime, data) {
        return Err(Error::invalid(format!("the bytes are not a {mime} file")));
    }
    let stem = if mime.starts_with("image/") {
        "image"
    } else {
        "media"
    };
    let mut n = 1;
    let path = loop {
        let p = format!("ppt/media/{stem}{n}.{ext}");
        if !deck.assets.iter().any(|a| a.path.eq_ignore_ascii_case(&p))
            && !deck.kept.iter().any(|k| k.path.eq_ignore_ascii_case(&p))
        {
            break p;
        }
        n += 1;
    };
    deck.assets.push(Asset {
        id: id.to_owned(),
        path,
        content_type: mime.to_owned(),
        sha256: crate::sha256_hex(data),
        bytes: data.clone(),
    });
    Ok(())
}

/// Every relationship list of the deck, with whose it is.
fn all_rels(deck: &Deck) -> Vec<(&str, &Rels)> {
    let mut out: Vec<(&str, &Rels)> = Vec::new();
    for s in &deck.slides {
        out.push((&s.id, &s.rels));
        out.extend(s.notes.iter().map(|n| (s.id.as_str(), &n.rels)));
    }
    for m in &deck.masters {
        out.push((&m.id, &m.rels));
        out.extend(m.layouts.iter().map(|l| (l.id.as_str(), &l.rels)));
    }
    out.extend(deck.themes.iter().map(|t| (t.id.as_str(), &t.rels)));
    out.extend(deck.notes_master.iter().map(|n| (n.id.as_str(), &n.rels)));
    out.extend(deck.handout_master.iter().map(|n| (n.id.as_str(), &n.rels)));
    out.extend(deck.kept.iter().map(|k| (k.path.as_str(), &k.rels)));
    out
}

/// `removeAsset`: refused with `in_use` while anything names it.
pub(crate) fn remove(deck: &mut Deck, asset: &str) -> Result<(), Error> {
    let k = deck
        .assets
        .iter()
        .position(|a| a.id == asset)
        .ok_or_else(|| Error::not_found("asset", asset))?;
    let path = &deck.assets[k].path;
    let mut users: Vec<String> = all_rels(deck)
        .into_iter()
        .filter(|(_, rels)| rels.iter().any(|r| !r.external && &r.target == path))
        .map(|(who, _)| who.to_owned())
        .collect();
    users.extend(
        deck.kept
            .iter()
            .filter(|p| p.asset == asset)
            .map(|p| p.path.clone()),
    );
    if !users.is_empty() {
        users.dedup();
        return Err(Error::new(
            "in_use",
            format!("{asset:?} is used by {}", users.join(", ")),
        )
        .with_details(serde_json::json!({ "usedBy": users })));
    }
    deck.assets.remove(k);
    Ok(())
}
