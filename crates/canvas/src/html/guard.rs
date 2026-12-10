//! Text-level rules of agent writes: inline-data refusal (CANVAS-AGENT-021, adapted from doop
//! `server/inlineData.ts`), escaped-HTML repair (CANVAS-AGENT-023, doop
//! `server/escapedHtml.ts`), the stream's display text (CANVAS-AGENT-017, doop
//! `healPartialHtml`) and edit size (CANVAS-AGENT-005).

use std::collections::BTreeSet;

use serde::{Deserialize, Serialize};

use super::error::HtmlError;

/// One piece of base64 data a write added.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Canvas"))]
pub struct InlineItem {
    /// `font`, `svg`, `image`, `media`, `embedded` or `other`.
    pub kind: String,
    pub mime: String,
    pub bytes: u64,
}

const EMBEDDED: &str = "embedded/base64";
const EMBEDDED_MIN: usize = 4096;
const WRAPPED_LINE_MIN: usize = 32;
const HELD_PIECE_MIN: usize = 256;
const HELD_PIECES_MAX: usize = 8;

/// The text a write may carry over without adding it: the frame's forms before the write.
pub trait Held {
    fn holds(&self, text: &str) -> bool;
    /// The texts held, each on its own.
    fn pieces(&self) -> Vec<&str>;
}

impl Held for str {
    fn holds(&self, text: &str) -> bool {
        self.contains(text)
    }
    fn pieces(&self) -> Vec<&str> {
        vec![self]
    }
}

impl Held for [&str] {
    fn holds(&self, text: &str) -> bool {
        self.iter().any(|h| h.contains(text))
    }
    fn pieces(&self) -> Vec<&str> {
        self.to_vec()
    }
}

/// The data URIs of the held text, read from every `data:` in it: a data URI occurs in the held
/// text exactly when one of these starts with it (the match from where it occurs is the same,
/// its payload perhaps longer), so each is found in one ordered look.
struct HeldUris<'a>(BTreeSet<&'a str>);

impl<'a> HeldUris<'a> {
    fn of(pieces: &[&'a str]) -> Self {
        let mut set = BTreeSet::new();
        for piece in pieces {
            let s = piece.as_bytes();
            for at in 0..s.len().saturating_sub(4) {
                if s[at..at + 5].eq_ignore_ascii_case(b"data:")
                    && let Some((end, _, _)) = data_uri_at(s, at)
                {
                    set.insert(&piece[at..end]);
                }
            }
        }
        HeldUris(set)
    }

    fn holds(&self, uri: &str) -> bool {
        self.0
            .range(uri..)
            .next()
            .is_some_and(|h| h.starts_with(uri))
    }
}

fn type_char(c: u8) -> bool {
    c.is_ascii_alphanumeric() || matches!(c, b'.' | b'+' | b'-')
}

fn name_char(c: u8) -> bool {
    c.is_ascii_alphanumeric() || c == b'-'
}

fn payload_char(c: u8) -> bool {
    c.is_ascii_alphanumeric() || matches!(c, b'+' | b'/' | b'=' | b'_' | b'-')
}

fn base64_char(c: u8) -> bool {
    c.is_ascii_alphanumeric() || matches!(c, b'+' | b'/' | b'-' | b'_')
}

fn js_space(c: u8) -> bool {
    matches!(c, b' ' | b'\t' | b'\n' | b'\r' | 0x0B | 0x0C)
}

/// A data URI at `at` (which starts `data:`, any case): its end, mime and payload range.
fn data_uri_at(s: &[u8], at: usize) -> Option<(usize, Option<String>, usize)> {
    let mut i = at + 5;
    // [type "/" subtype]?
    let mut mime = None;
    let t0 = i;
    while i < s.len() && type_char(s[i]) {
        i += 1;
    }
    if i > t0 && i < s.len() && s[i] == b'/' {
        let sub0 = i + 1;
        let mut j = sub0;
        while j < s.len() && type_char(s[j]) {
            j += 1;
        }
        if j > sub0 {
            mime = Some(String::from_utf8_lossy(&s[t0..j]).to_ascii_lowercase());
            i = j;
        } else {
            i = t0;
        }
    } else {
        i = t0;
    }
    // (";" name "=" value)* ";base64,"
    loop {
        if i >= s.len() || s[i] != b';' {
            return None;
        }
        if s.len() - i >= 8 && s[i + 1..i + 8].eq_ignore_ascii_case(b"base64,") {
            let p0 = i + 8;
            let mut p = p0;
            while p < s.len() && payload_char(s[p]) {
                p += 1;
            }
            return Some((p, mime, p0));
        }
        let n0 = i + 1;
        let mut j = n0;
        while j < s.len() && name_char(s[j]) {
            j += 1;
        }
        if j == n0 || j >= s.len() || s[j] != b'=' {
            return None;
        }
        j += 1;
        while j < s.len()
            && !matches!(s[j], b';' | b',' | b'"' | b'\'' | b'(' | b')')
            && !js_space(s[j])
        {
            j += 1;
        }
        i = j;
    }
}

fn is_uri_stop(c: u8) -> bool {
    matches!(c, b'<' | b'>' | b'"' | b'\'' | b'(' | b')') || js_space(c)
}

fn is_base64_or_join(c: u8) -> bool {
    base64_char(c) || matches!(c, b'=' | b'\\' | b'"' | b'\'' | b'`' | b'+') || js_space(c)
}

fn has_data_colon(s: &[u8]) -> bool {
    let mut from = 4;
    while from < s.len() {
        let Some(pos) = s[from..].iter().position(|&b| b == b':') else {
            return false;
        };
        let colon = from + pos;
        if s[colon - 4..colon].eq_ignore_ascii_case(b"data") {
            return true;
        }
        from = colon + 1;
    }
    false
}

/// Fast conservative check on `text[lo..hi]` expanded to enclosing URI / base64 boundaries.
pub(crate) fn may_have_inline_data_in_range(text: &str, lo: usize, hi: usize) -> bool {
    let s = text.as_bytes();
    // 1. Expand across contiguous non-delimiter bytes around the edited slice for `data:`.
    let mut u_lo = lo;
    while u_lo > 0 && !is_uri_stop(s[u_lo - 1]) {
        u_lo -= 1;
    }
    let mut u_hi = hi;
    while u_hi < s.len() && !is_uri_stop(s[u_hi]) {
        u_hi += 1;
    }
    if has_data_colon(&s[u_lo..u_hi]) {
        return true;
    }
    // 2. Expand across contiguous base64/join bytes around the edited slice.
    if s.len() < EMBEDDED_MIN {
        return false;
    }
    let mut b_lo = lo;
    while b_lo > 0 && is_base64_or_join(s[b_lo - 1]) {
        b_lo -= 1;
    }
    let mut b_hi = hi;
    while b_hi < s.len() && is_base64_or_join(s[b_hi]) {
        b_hi += 1;
    }
    b_hi - b_lo >= EMBEDDED_MIN
}

/// Fast conservative check: could splicing `replacement` at `offset..offset+old_len` in `before`
/// introduce a `data:` URI or a ≥4,096-character base64 run? Runs in `O(replacement.len())`
/// without allocating the full spliced document.
pub(crate) fn may_add_inline_data_splice(
    before: &str,
    offset: usize,
    old_len: usize,
    replacement: &str,
) -> bool {
    let s = before.as_bytes();
    let r = replacement.as_bytes();
    let after_end = offset + old_len;
    // 1. Expand left/right across non-delimiter bytes for `data:` without cloning `before`.
    let mut u_lo = offset;
    while u_lo > 0 && !is_uri_stop(s[u_lo - 1]) {
        u_lo -= 1;
    }
    let mut u_hi = after_end;
    while u_hi < s.len() && !is_uri_stop(s[u_hi]) {
        u_hi += 1;
    }
    let left = &s[u_lo..offset];
    let right = &s[after_end..u_hi];
    if has_data_colon(left) || has_data_colon(r) || has_data_colon(right) {
        return true;
    }
    // Check 4-byte boundary overlaps across left+r, r+right, and left+right (if r is short).
    let mut boundary = [0u8; 16];
    let check_join = |a: &[u8], b: &[u8], buf: &mut [u8; 16]| -> bool {
        if a.is_empty() || b.is_empty() {
            return false;
        }
        let al = a.len().min(4);
        let bl = b.len().min(4);
        buf[..al].copy_from_slice(&a[a.len() - al..]);
        buf[al..al + bl].copy_from_slice(&b[..bl]);
        has_data_colon(&buf[..al + bl])
    };
    if r.len() < 4 {
        let al = left.len().min(4);
        let bl = right.len().min(4);
        let total = al + r.len() + bl;
        boundary[..al].copy_from_slice(&left[left.len() - al..]);
        boundary[al..al + r.len()].copy_from_slice(r);
        boundary[al + r.len()..total].copy_from_slice(&right[..bl]);
        if has_data_colon(&boundary[..total]) {
            return true;
        }
    } else if check_join(left, r, &mut boundary) || check_join(r, right, &mut boundary) {
        return true;
    }
    // 2. Check contiguous base64/join bytes across the splice.
    let new_total = s.len() - old_len + r.len();
    if new_total < EMBEDDED_MIN {
        return false;
    }
    let mut b_lo = offset;
    while b_lo > 0 && is_base64_or_join(s[b_lo - 1]) {
        b_lo -= 1;
    }
    let mut b_hi = after_end;
    while b_hi < s.len() && is_base64_or_join(s[b_hi]) {
        b_hi += 1;
    }
    (offset - b_lo) + r.len() + (b_hi - after_end) >= EMBEDDED_MIN
}

/// Fast conservative check: could the edit `before -> after` possibly introduce a `data:` URI
/// or a ≥4,096-character base64 run? Returns `false` in `O(changed_window)` when neither exists.
pub(crate) fn may_add_inline_data_delta(before: &str, after: &str) -> bool {
    let (prefix, suffix) = super::doc::common_ends(before, after);
    may_have_inline_data_in_range(after, prefix, after.len() - suffix)
}

/// Fast check on a standalone string: could it contain any `data:` URI or ≥4,096-char base64 run?
pub(crate) fn may_have_inline_data(text: &str) -> bool {
    let s = text.as_bytes();
    s.len() >= EMBEDDED_MIN || has_data_colon(s)
}

/// The data `before` held that `after` no longer does: each data URI's whole text and each
/// base64 block run of the stretch a write changed (CANVAS-AGENT-021). A session keeps these as
/// the frame's retired data, so that a reverse putting them back is not refused.
pub fn retired_data(before: &str, after: &str) -> Vec<String> {
    let (prefix, suffix) = super::doc::common_ends(before, after);
    let (lo, hi) = (prefix, before.len() - suffix);
    if lo >= hi {
        return Vec::new();
    }
    if !may_have_inline_data_in_range(before, lo, hi) {
        return Vec::new();
    }
    let s = before.as_bytes();
    let mut out: Vec<String> = Vec::new();
    let mut uris: Vec<&str> = Vec::new();
    let mut from = 4;
    while from < s.len() {
        let Some(pos) = s[from..].iter().position(|&b| b == b':') else {
            break;
        };
        let colon = from + pos;
        let at = colon - 4;
        if s[at..colon].eq_ignore_ascii_case(b"data")
            && let Some((end, _, _)) = data_uri_at(s, at)
        {
            if at < hi && end > lo {
                uris.push(&before[at..end]);
            }
            from = end.max(colon + 1) + 4;
            continue;
        }
        from = colon + 1;
    }
    if !uris.is_empty() {
        let kept = HeldUris::of(&[after]);
        out.extend(
            uris.into_iter()
                .filter(|u| !kept.holds(u))
                .map(str::to_string),
        );
    }
    if before.len() >= EMBEDDED_MIN {
        for (start, end, _) in base64_runs(s) {
            let run = &before[start..end];
            if start < hi && end > lo && !after.contains(run) {
                out.push(run.to_string());
            }
        }
    }
    crate::de::sort(&mut out);
    out.dedup();
    out
}

/// Every maximal base64 run of at least 4,096 characters, joins left out of the count:
/// `(start, end, chars)` in bytes.
fn base64_runs(s: &[u8]) -> Vec<(usize, usize, usize)> {
    let mut runs = Vec::new();
    let mut at = 0;
    while at < s.len() {
        if !base64_char(s[at]) {
            at += 1;
            continue;
        }
        let start = at;
        let mut chars = 0;
        let mut end;
        loop {
            let line = at;
            while at < s.len() && base64_char(s[at]) {
                at += 1;
            }
            chars += at - line;
            end = at;
            if at - line < WRAPPED_LINE_MIN {
                break;
            }
            let next = join_end(s, at);
            if next == at || next >= s.len() || !base64_char(s[next]) {
                break;
            }
            at = next;
        }
        if chars >= EMBEDDED_MIN {
            runs.push((start, end, chars));
        }
    }
    runs
}

/// `(?:\\\r?\n|["'`]\s*\+\s*["'`]|\s)+` matched at `at`: where it ends (`at` when it does not).
fn join_end(s: &[u8], mut at: usize) -> usize {
    loop {
        if at < s.len() && s[at] == b'\\' {
            if s.get(at + 1) == Some(&b'\n') {
                at += 2;
                continue;
            }
            if s.get(at + 1) == Some(&b'\r') && s.get(at + 2) == Some(&b'\n') {
                at += 3;
                continue;
            }
            return at;
        }
        if at < s.len() && matches!(s[at], b'"' | b'\'' | b'`') {
            let mut j = at + 1;
            while j < s.len() && js_space(s[j]) {
                j += 1;
            }
            if j < s.len() && s[j] == b'+' {
                j += 1;
                while j < s.len() && js_space(s[j]) {
                    j += 1;
                }
                if j < s.len() && matches!(s[j], b'"' | b'\'' | b'`') {
                    at = j + 1;
                    continue;
                }
            }
            return at;
        }
        if at < s.len() && js_space(s[at]) {
            at += 1;
            continue;
        }
        return at;
    }
}

fn held_prefix(run: &str, at: usize, held: &(impl Held + ?Sized)) -> usize {
    let mut low = HELD_PIECE_MIN;
    if run.len() - at < low || !held.holds(&run[at..at + low]) {
        return 0;
    }
    let mut high = run.len() - at;
    while low < high {
        let middle = (low + high).div_ceil(2);
        if held.holds(&run[at..at + middle]) {
            low = middle;
        } else {
            high = middle - 1;
        }
    }
    low
}

fn added_to(run: &str, held: &(impl Held + ?Sized), chars: usize) -> usize {
    if held.holds(run) {
        return 0;
    }
    let mut added = 0;
    let mut pieces = 0;
    let mut at = 0;
    while at < run.len() {
        let h = if pieces < HELD_PIECES_MAX {
            held_prefix(run, at, held)
        } else {
            0
        };
        if h > 0 {
            pieces += 1;
            at += h;
            continue;
        }
        added += HELD_PIECE_MIN.min(run.len() - at);
        at += HELD_PIECE_MIN;
        if added >= EMBEDDED_MIN && pieces == 0 {
            return chars;
        }
    }
    added
}

/// The base64 data `submitted` adds to what `held` holds (CANVAS-AGENT-021).
pub fn added_inline_data(submitted: &str, held: &(impl Held + ?Sized)) -> Vec<InlineItem> {
    let s = submitted.as_bytes();
    let mut found = Vec::new();
    let mut payloads: Vec<(usize, usize)> = Vec::new();
    let pieces = held.pieces();
    let mut uris: Option<HeldUris> = None;
    let mut from = 4;
    while from < s.len() {
        let Some(pos) = s[from..].iter().position(|&b| b == b':') else {
            break;
        };
        let colon = from + pos;
        let at = colon - 4;
        if s[at..colon].eq_ignore_ascii_case(b"data")
            && let Some((end, mime, payload)) = data_uri_at(s, at)
        {
            payloads.push((payload, end));
            let index = uris.get_or_insert_with(|| HeldUris::of(&pieces));
            if !index.holds(&submitted[at..end]) {
                let mime = mime.unwrap_or_else(|| "application/octet-stream".into());
                found.push(item(mime, (end - payload) as u64 * 3 / 4));
            }
            from = end.max(colon + 1) + 4;
            continue;
        }
        from = colon + 1;
    }
    if s.len() < EMBEDDED_MIN || crate::util::utf16_len(submitted) < EMBEDDED_MIN {
        return found;
    }
    for (start, end, chars) in base64_runs(s) {
        if payloads.iter().any(|&(p, e)| p == start && e >= end) {
            continue;
        }
        let added = added_to(&submitted[start..end], held, chars);
        if added < EMBEDDED_MIN {
            continue;
        }
        found.push(item(EMBEDDED.into(), added as u64 * 3 / 4));
    }
    found
}

fn item(mime: String, bytes: u64) -> InlineItem {
    InlineItem {
        kind: kind_of(&mime).into(),
        mime,
        bytes,
    }
}

fn kind_of(mime: &str) -> &'static str {
    if mime == EMBEDDED {
        "embedded"
    } else if mime.starts_with("font/")
        || ["font", "fontobject", "opentype", "truetype", "woff"]
            .iter()
            .any(|k| mime.contains(k))
    {
        "font"
    } else if mime == "image/svg+xml" {
        "svg"
    } else if mime.starts_with("image/") {
        "image"
    } else if mime.starts_with("video/") || mime.starts_with("audio/") {
        "media"
    } else {
        "other"
    }
}

/// Refuses a write that adds base64 data (CANVAS-AGENT-021).
///
/// # Errors
///
/// `inline_data`, with `details.items`, when anything is added.
pub fn check_inline_data(submitted: &str, held: &(impl Held + ?Sized)) -> Result<(), HtmlError> {
    let items = added_inline_data(submitted, held);
    if items.is_empty() {
        return Ok(());
    }
    let mut advice: Vec<&str> = Vec::new();
    for i in &items {
        let a = match i.kind.as_str() {
            "font" => "a font: add the file as a font asset and name its family in CSS",
            "svg" => {
                "an SVG: write the <svg> element into the markup, or URL-encode it as data:image/svg+xml,… (no base64)"
            }
            "image" => "a picture: add it as an asset and refer to it as asset:<id>",
            "media" => {
                "video or audio: add an mp4 or webm video as an asset and refer to it as asset:<id> (<video src> or <source src>), or show a poster image"
            }
            "embedded" => {
                "a block of base64 text: load code by URL, write data as a few representative rows, and add files as assets (asset:<id>)"
            }
            _ => "a file: add it as an asset and refer to it as asset:<id>",
        };
        if !advice.contains(&a) {
            advice.push(a);
        }
    }
    let message = format!(
        "this HTML adds {} piece(s) of base64 data; files go in as assets, never inline. For each: {}",
        items.len(),
        advice.join("; ")
    );
    Err(HtmlError::new("inline_data", message).with_details(serde_json::json!({ "items": items })))
}

/// `&lt;`, `&#60;`, `&#x3c;` (any leading zeros, either case) at `at`: its length.
fn escaped_entity(s: &[u8], at: usize, name: &[u8], dec: u32, hex: u32) -> Option<usize> {
    if s.get(at) != Some(&b'&') {
        return None;
    }
    let rest = &s[at + 1..];
    if rest.len() > name.len() && &rest[..name.len()] == name && rest[name.len()] == b';' {
        return Some(name.len() + 2);
    }
    if rest.first() != Some(&b'#') {
        return None;
    }
    let (digits_at, radix) = if matches!(rest.get(1), Some(b'x' | b'X')) {
        (2, 16)
    } else {
        (1, 10)
    };
    let mut j = digits_at;
    while j < rest.len() && rest[j] == b'0' {
        j += 1;
    }
    let d0 = j;
    while j < rest.len() && (rest[j] as char).is_digit(radix) {
        j += 1;
    }
    if j == d0 || rest.get(j) != Some(&b';') {
        return None;
    }
    let digits = std::str::from_utf8(&rest[d0..j]).ok()?;
    let v = u32::from_str_radix(digits, radix).ok()?;
    let want = if radix == 16 { hex } else { dec };
    (v == want && j - d0 <= 2).then_some(j + 2)
}

/// Is the payload wholly escaped markup (CANVAS-AGENT-023)?
pub fn looks_escaped(html: &str) -> bool {
    if html.contains('<') {
        return false;
    }
    let s = html.as_bytes();
    (0..s.len()).any(|i| {
        escaped_entity(s, i, b"lt", 60, 0x3c).is_some_and(|n| {
            s.get(i + n)
                .is_some_and(|&c| c == b'/' || c == b'!' || c.is_ascii_alphabetic())
        })
    })
}

fn decode_one(html: &str, name: &[u8], dec: u32, hex: u32, to: char) -> String {
    let s = html.as_bytes();
    let mut out = String::with_capacity(html.len());
    let mut from = 0;
    let mut i = 0;
    while i < s.len() {
        if let Some(n) = escaped_entity(s, i, name, dec, hex) {
            out.push_str(&html[from..i]);
            out.push(to);
            i += n;
            from = i;
        } else {
            i += 1;
        }
    }
    out.push_str(&html[from..]);
    out
}

/// One level of HTML escaping removed: `<`, `>`, `"`, `'`, then `&`.
pub fn decode_escaped(html: &str) -> String {
    let a = decode_one(html, b"lt", 60, 0x3c, '<');
    let b = decode_one(&a, b"gt", 62, 0x3e, '>');
    let c = decode_one(&b, b"quot", 34, 0x22, '"');
    let d = decode_one(&c, b"apos", 39, 0x27, '\'');
    decode_one(&d, b"amp", 38, 0x26, '&')
}

/// The payload repaired when it is wholly escaped: `(text, repaired)`.
pub fn repair_escaped(html: &str) -> (String, bool) {
    if looks_escaped(html) {
        (decode_escaped(html), true)
    } else {
        (html.to_string(), false)
    }
}

fn find_ascii_ci(hay: &[u8], needle: &[u8], from: usize) -> Option<usize> {
    if needle.len() > hay.len() {
        return None;
    }
    (from..=hay.len() - needle.len())
        .find(|&i| hay[i..i + needle.len()].eq_ignore_ascii_case(needle))
}

fn rfind_ascii_ci(hay: &[u8], needle: &[u8]) -> Option<usize> {
    if needle.len() > hay.len() {
        return None;
    }
    (0..=hay.len() - needle.len())
        .rev()
        .find(|&i| hay[i..i + needle.len()].eq_ignore_ascii_case(needle))
}

/// The stream's display text (CANVAS-AGENT-017).
pub fn display_text(source: &str) -> String {
    let mut source = source;
    loop {
        let text = display_repairs(source);
        match open_script(&text) {
            Some(cut) => source = &source[..cut],
            None => return text,
        }
    }
}

/// spec: the repairs leave a script open in some texts (`<script>a<script>b` cuts at the last
/// `<script` only; `</scripts>`, or `</script>` in a script's escaped comment, ends nothing):
/// where the display text, as parsed, still has a script open at its end, the text is cut at
/// that script's start tag and repaired again, so that no form shows half a script.
pub(crate) fn open_script(text: &str) -> Option<usize> {
    find_ascii_ci(text.as_bytes(), b"<script", 0)?;
    let tree = super::builder::parse_document(text);
    tree.elements().find_map(|n| {
        let e = tree.el(n);
        (e.name == "script" && e.end().is_none())
            .then(|| e.start.map(|t| t.span.start_usize()))
            .flatten()
    })
}

/// The four repairs of CANVAS-AGENT-017, in order.
fn display_repairs(source: &str) -> String {
    let mut text = source.to_string();
    // 1. A half-written tag.
    if let Some(lt) = text.rfind('<')
        && text.rfind('>').is_none_or(|gt| lt > gt)
    {
        text.truncate(lt);
    }
    // 2. A script with no end.
    {
        let b = text.as_bytes();
        if let Some(open) = rfind_ascii_ci(b, b"<script")
            && find_ascii_ci(b, b"</script", open).is_none()
        {
            text.truncate(open);
        }
    }
    // 3. A style with no end.
    {
        let b = text.as_bytes();
        if let Some(open) = rfind_ascii_ci(b, b"<style")
            && find_ascii_ci(b, b"</style", open).is_none()
        {
            text.push_str("</style>");
        }
    }
    // 4. A comment with no end.
    if let Some(open) = text.rfind("<!--")
        && !text[open..].contains("-->")
    {
        text.truncate(open);
    }
    text
}

/// Edit size (CANVAS-AGENT-005), in UTF-16 code units.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Canvas"))]
pub struct EditSize {
    pub before: usize,
    pub after: usize,
    pub prefix: usize,
    pub suffix: usize,
    /// `tweak` or `rewrite`.
    pub kind: EditKind,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Canvas"))]
#[serde(rename_all = "camelCase")]
pub enum EditKind {
    Tweak,
    Rewrite,
}

/// Classifies an edit that replaces `before[offset..offset + old_len]` with `replacement` in
/// UTF-16 code units without allocating `after`. `O(1)` when `before_is_ascii && replacement.is_ascii()`.
pub(crate) fn edit_size_for_splice(
    before: &str,
    before_is_ascii: bool,
    offset: usize,
    old_len: usize,
    replacement: &str,
) -> EditSize {
    let old_slice = &before[offset..offset + old_len];
    let (cp, cs) = super::doc::common_ends(old_slice, replacement);
    let pb = offset + cp;
    let sb = (before.len() - offset - old_len) + cs;
    let (a_len, b_len, prefix, suffix) = if before_is_ascii && replacement.is_ascii() {
        let a_len = before.len();
        let b_len = a_len - old_len + replacement.len();
        (a_len, b_len, pb, sb)
    } else {
        let prefix_u16 = crate::util::utf16_len(&before[..pb]);
        let suffix_u16 = crate::util::utf16_len(&before[before.len() - sb..]);
        let a_mid = &old_slice[cp..old_len - cs];
        let b_mid = &replacement[cp..replacement.len() - cs];
        let a_mid_u16 = crate::util::utf16_len(a_mid);
        let b_mid_u16 = crate::util::utf16_len(b_mid);
        let a_len = prefix_u16 + a_mid_u16 + suffix_u16;
        let b_len = prefix_u16 + b_mid_u16 + suffix_u16;
        let mut extra_prefix = 0usize;
        if let (Some(ca), Some(cb)) = (a_mid.chars().next(), b_mid.chars().next()) {
            let (mut ba, mut bb) = ([0u16; 2], [0u16; 2]);
            let (sa, sb_u) = (ca.encode_utf16(&mut ba), cb.encode_utf16(&mut bb));
            if sa.len() == 2 && sb_u.len() == 2 && sa[0] == sb_u[0] {
                extra_prefix = 1;
            }
        }
        let mut extra_suffix = 0usize;
        if a_mid_u16 > extra_prefix
            && b_mid_u16 > extra_prefix
            && let (Some(ca), Some(cb)) = (a_mid.chars().next_back(), b_mid.chars().next_back())
        {
            let (mut ba, mut bb) = ([0u16; 2], [0u16; 2]);
            let (sa, sb_u) = (ca.encode_utf16(&mut ba), cb.encode_utf16(&mut bb));
            if sa.len() == 2 && sb_u.len() == 2 && sa[1] == sb_u[1] {
                extra_suffix = 1;
            }
        }
        (
            a_len,
            b_len,
            prefix_u16 + extra_prefix,
            suffix_u16 + extra_suffix,
        )
    };
    let kept = 2 * (prefix + suffix);
    let kind = if kept >= b_len && kept >= a_len {
        EditKind::Tweak
    } else {
        EditKind::Rewrite
    };
    EditSize {
        before: a_len,
        after: b_len,
        prefix,
        suffix,
        kind,
    }
}

/// Classifies an edit of `before` into `after` in UTF-16 code units without allocating.
pub fn edit_size(before: &str, after: &str) -> EditSize {
    let (a_len, b_len, prefix, suffix) = if before.is_ascii() && after.is_ascii() {
        let a = before.as_bytes();
        let b = after.as_bytes();
        let prefix = a.iter().zip(b).take_while(|(x, y)| x == y).count();
        let suffix = a[prefix..]
            .iter()
            .rev()
            .zip(b[prefix..].iter().rev())
            .take_while(|(x, y)| x == y)
            .count();
        (a.len(), b.len(), prefix, suffix)
    } else {
        let (pb, sb) = super::doc::common_ends(before, after);
        let prefix_u16 = crate::util::utf16_len(&before[..pb]);
        let suffix_u16 = crate::util::utf16_len(&before[before.len() - sb..]);
        let a_mid = &before[pb..before.len() - sb];
        let b_mid = &after[pb..after.len() - sb];
        let a_mid_u16 = crate::util::utf16_len(a_mid);
        let b_mid_u16 = crate::util::utf16_len(b_mid);
        let a_len = prefix_u16 + a_mid_u16 + suffix_u16;
        let b_len = prefix_u16 + b_mid_u16 + suffix_u16;
        // Two differing non-BMP chars can still share their high (prefix) or low (suffix) surrogate.
        let mut extra_prefix = 0usize;
        if let (Some(ca), Some(cb)) = (a_mid.chars().next(), b_mid.chars().next()) {
            let (mut ba, mut bb) = ([0u16; 2], [0u16; 2]);
            let (sa, sb_u) = (ca.encode_utf16(&mut ba), cb.encode_utf16(&mut bb));
            if sa.len() == 2 && sb_u.len() == 2 && sa[0] == sb_u[0] {
                extra_prefix = 1;
            }
        }
        let mut extra_suffix = 0usize;
        if a_mid_u16 > extra_prefix
            && b_mid_u16 > extra_prefix
            && let (Some(ca), Some(cb)) = (a_mid.chars().next_back(), b_mid.chars().next_back())
        {
            let (mut ba, mut bb) = ([0u16; 2], [0u16; 2]);
            let (sa, sb_u) = (ca.encode_utf16(&mut ba), cb.encode_utf16(&mut bb));
            if sa.len() == 2 && sb_u.len() == 2 && sa[1] == sb_u[1] {
                extra_suffix = 1;
            }
        }
        (
            a_len,
            b_len,
            prefix_u16 + extra_prefix,
            suffix_u16 + extra_suffix,
        )
    };
    let kept = 2 * (prefix + suffix);
    let kind = if kept >= b_len && kept >= a_len {
        EditKind::Tweak
    } else {
        EditKind::Rewrite
    };
    EditSize {
        before: a_len,
        after: b_len,
        prefix,
        suffix,
        kind,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn canvas_agent_021_data_uri_refused_with_kind() {
        let html = r#"<img src="data:image/png;base64,iVBORw0KGgo=">"#;
        let err = check_inline_data(html, "").unwrap_err();
        assert_eq!(err.code(), "inline_data");
        let items = &err.details.as_ref().unwrap()["items"];
        assert_eq!(items[0]["kind"], "image");
        assert_eq!(items[0]["mime"], "image/png");
        assert_eq!(items[0]["bytes"], 9);
        // Held: not refused.
        assert!(check_inline_data(html, html).is_ok());
        // URL-encoded SVG: not refused.
        assert!(check_inline_data("url(data:image/svg+xml,%3Csvg%3E)", "").is_ok());
        // With parameters and no type.
        let items = added_inline_data("x data:;charset=utf-8;base64,QUJD y", "");
        assert_eq!(items[0].mime, "application/octet-stream");
        let items = added_inline_data("DATA:font/woff2;BASE64,d09GMg", "");
        assert_eq!(items[0].kind, "font");
    }

    fn b64(n: usize) -> String {
        let alphabet = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
        // A deterministic, non-repeating-looking sequence.
        let mut x: u32 = 12345;
        (0..n)
            .map(|_| {
                x = x.wrapping_mul(1_103_515_245).wrapping_add(12345);
                alphabet[((x >> 16) % 64) as usize] as char
            })
            .collect()
    }

    #[test]
    fn canvas_agent_021_base64_blocks() {
        // 5,000 characters in 80-column lines joined by `" +\n "`: refused as embedded.
        let data = b64(5000);
        let lines: Vec<&str> = data
            .as_bytes()
            .chunks(80)
            .map(|c| std::str::from_utf8(c).unwrap())
            .collect();
        let script = format!("<script>var a = \"{}\";</script>", lines.join("\" +\n \""));
        let items = added_inline_data(&script, "");
        assert_eq!(items.len(), 1);
        assert_eq!(items[0].kind, "embedded");
        // 3,000 characters: not refused.
        let small = b64(3000);
        let lines: Vec<&str> = small
            .as_bytes()
            .chunks(80)
            .map(|c| std::str::from_utf8(c).unwrap())
            .collect();
        let script = format!(
            "<script>var a = \"{}\";</script>{}",
            lines.join("\" +\n \""),
            " ".repeat(5000)
        );
        assert!(added_inline_data(&script, "").is_empty());
        // An integrity hash of 88 characters is never refused.
        let hash = format!(
            "<script integrity=\"sha512-{}\"></script>{}",
            b64(88),
            " ".repeat(5000)
        );
        assert!(added_inline_data(&hash, "").is_empty());
        // A held block, cut in two pieces and carried over: not refused.
        let block = b64(9000);
        let held = format!("<script>{block}</script>");
        let carried = format!("<script>{}{}</script>", &block[..3000], &block[5000..]);
        assert!(added_inline_data(&carried, held.as_str()).is_empty());
        // A data URI's payload is counted once, as the URI.
        let font = format!(
            "@font-face{{src:url(data:font/woff2;base64,{})}}",
            b64(6000)
        );
        let items = added_inline_data(&font, "");
        assert_eq!(items.len(), 1);
        assert_eq!(items[0].kind, "font");
    }

    #[test]
    fn canvas_agent_023_escaped_repair() {
        let (out, repaired) = repair_escaped("&lt;!doctype html&gt;&lt;p&gt;Hi&lt;/p&gt;");
        assert!(repaired);
        assert_eq!(out, "<!doctype html><p>Hi</p>");
        let (_, repaired) = repair_escaped("widths under &lt; 600px");
        assert!(!repaired);
        let (_, repaired) = repair_escaped("<p>code: &lt;div&gt;</p>");
        assert!(!repaired);
        assert_eq!(
            decode_escaped("&#060;b&#X3E;&amp;lt;&#x22;&apos;"),
            "<b>&lt;\"'"
        );
    }

    #[test]
    fn canvas_agent_017_display_text() {
        assert_eq!(display_text("<p>a</p><div cla"), "<p>a</p>");
        assert_eq!(display_text("<p>a</p><script>let a ="), "<p>a</p>");
        assert_eq!(
            display_text("<style>.a{color:red"),
            "<style>.a{color:red</style>"
        );
        assert_eq!(display_text("<p>a</p><!-- note"), "<p>a</p>");
        assert_eq!(
            display_text("<script>a</script><p>"),
            "<script>a</script><p>"
        );
    }

    #[test]
    fn canvas_agent_005_edit_size() {
        let before = format!("<p style=\"color: #2743EE\">{}</p>", "x".repeat(10_000));
        let after = before.replace("#2743EE", "#e8432e");
        let size = edit_size(&before, &after);
        assert_eq!(size.kind, EditKind::Tweak);
        assert_eq!(size.prefix + size.suffix, size.before - "2743EE".len());
        let doc: String = "a".repeat(100);
        let grown = format!("{doc}{}", "b".repeat(1000));
        let size = edit_size(&doc, &grown);
        assert_eq!(
            (size.prefix, size.suffix, size.kind),
            (100, 0, EditKind::Rewrite)
        );
        let size = edit_size(&"q".repeat(500), &"z".repeat(520));
        assert_eq!(size.kind, EditKind::Rewrite);
    }
}
