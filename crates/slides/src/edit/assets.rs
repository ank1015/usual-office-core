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

/// Whether the bytes begin as a file of `mime` does.
fn signature(mime: &str, b: &[u8]) -> bool {
    let at = |i: usize, s: &[u8]| b.get(i..i + s.len()) == Some(s);
    match mime {
        "image/png" => at(0, b"\x89PNG\r\n\x1a\n"),
        "image/jpeg" => at(0, b"\xff\xd8\xff"),
        "image/gif" => at(0, b"GIF87a") || at(0, b"GIF89a"),
        "image/webp" => at(0, b"RIFF") && at(8, b"WEBP"),
        "image/bmp" => at(0, b"BM"),
        "image/tiff" => at(0, b"II*\0") || at(0, b"MM\0*"),
        "image/x-emf" => at(0, b"\x01\0\0\0") && at(40, b" EMF"),
        "image/x-wmf" => {
            at(0, b"\xd7\xcd\xc6\x9a") || at(0, b"\x01\0\x09\0") || at(0, b"\x02\0\x09\0")
        }
        "image/svg+xml" => {
            let head = String::from_utf8_lossy(&b[..b.len().min(4096)]);
            let t = head.trim_start_matches('\u{feff}').trim_start();
            t.starts_with('<') && head.contains("<svg")
        }
        "video/mp4" | "video/quicktime" | "audio/mp4" => {
            at(4, b"ftyp") || at(4, b"moov") || at(4, b"mdat") || at(4, b"wide") || at(4, b"free")
        }
        "video/webm" => at(0, b"\x1a\x45\xdf\xa3"),
        "audio/mpeg" => at(0, b"ID3") || (b.len() > 1 && b[0] == 0xff && b[1] & 0xe0 == 0xe0),
        "audio/wav" => at(0, b"RIFF") && at(8, b"WAVE"),
        "audio/ogg" => at(0, b"OggS"),
        _ => false,
    }
}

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
        .data()
        .ok_or_else(|| Error::invalid("an asset's bytes are missing"))?;
    if data.len() > MAX {
        return Err(Error::new("too_large", "An asset is at most 512 MiB"));
    }
    if !signature(mime, data) {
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
