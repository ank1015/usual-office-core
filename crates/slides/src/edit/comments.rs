//! Comments (SLIDES-AGENT-012): threads on a slide or an object, written as `PowerPoint`'s modern
//! comments with their authors. Legacy comments are read, edited and deleted.

use super::slides::guid;
use super::{check_new_id, element, escape};
use crate::Error;
use crate::model::{Deck, MODERN_AUTHORS, MODERN_COMMENTS, Part, Slide, rel_id_uri};
use crate::ops::Context;
use crate::pml::{
    ModernAuthorListXml, ModernAuthorXml, ModernCommentListXml, ModernCommentXml,
    ModernReplyListXml, ModernReplyXml,
};
use usual_drawingml::text::TextBody;
use usual_drawingml::xml::{KeptChild, Raw};

const P188: &str = "http://schemas.microsoft.com/office/powerpoint/2018/8/main";
const PC: &str = "http://schemas.microsoft.com/office/powerpoint/2013/main/command";
const AC: &str = "http://schemas.microsoft.com/office/drawing/2013/main/command";
const COMMENT_REL_EXT: &str = "{6950BFC3-D8DA-4A85-94F7-54DA5524770B}";
const P: &str = "http://schemas.openxmlformats.org/presentationml/2006/main";
const R: &str = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";

/// The slide's extension that names its modern comments part: set to `rid`, or taken out.
pub(crate) fn set_comment_rel(s: &mut Slide, rid: Option<&str>) {
    let kept = &mut s.xml.kept;
    let start = format!("<p:ext uri=\"{COMMENT_REL_EXT}\">");
    let k = kept
        .children()
        .iter()
        .position(|c| c.raw.xml.starts_with("<p:extLst"));
    if let Some(k) = k {
        let xml = &mut kept.children_mut()[k].raw.xml;
        if let Some(a) = xml.find(&start)
            && let Some(len) = xml[a..].find("</p:ext>")
        {
            xml.replace_range(a..a + len + "</p:ext>".len(), "");
        }
    }
    let ext = rid
        .map(|r| format!("{start}<p188:commentRel xmlns:p188=\"{P188}\" r:id=\"{r}\"/></p:ext>"));
    match (k, ext) {
        (Some(k), Some(ext)) => {
            let xml = &mut kept.children_mut()[k].raw.xml;
            match xml.rfind("</p:extLst>") {
                Some(at) => xml.insert_str(at, &ext),
                None => *xml = format!("<p:extLst>{ext}</p:extLst>"),
            }
        }
        (None, Some(ext)) => kept.children_mut().push(KeptChild {
            // After every child a slide has: the extension list is last.
            slot: 4,
            raw: Raw {
                xml: format!("<p:extLst>{ext}</p:extLst>"),
                ns: vec![("p".into(), P.into()), ("r".into(), R.into())],
            },
        }),
        (Some(k), None) => {
            if matches!(
                kept.children()[k].raw.xml.as_str(),
                "<p:extLst></p:extLst>" | "<p:extLst/>"
            ) {
                kept.children_mut().remove(k);
            }
        }
        (None, None) => {}
    }
}

/// The value of `attr="…"` after `marker` in kept XML.
fn kept_value(xml: &str, marker: &str, attr: &str) -> Option<String> {
    let at = xml.find(marker)?;
    let rest = &xml[at..];
    let a = rest.find(&format!("{attr}=\""))? + attr.len() + 2;
    let len = rest[a..].find('"')?;
    Some(rest[a..a + len].to_owned())
}

/// The slide's `PowerPoint` creation id, which comments name it by.
fn creation_id(s: &Slide) -> String {
    s.xml
        .c_sld
        .as_deref()
        .and_then(|c| {
            c.kept
                .children()
                .iter()
                .find_map(|k| kept_value(&k.raw.xml, "p14:creationId", "val"))
        })
        .unwrap_or_else(|| "0".into())
}

fn body(text: &str) -> Result<TextBody, Error> {
    if text.trim().is_empty() {
        return Err(Error::invalid("A comment's text is empty"));
    }
    if text.encode_utf16().count() > 100_000 {
        return Err(Error::new(
            "too_large",
            "A comment holds at most 100,000 code units",
        ));
    }
    Ok(element::<TextBody>(&format!(
        "<p188:txBody><a:bodyPr/><a:lstStyle/>{}</p188:txBody>",
        super::shapes::paragraphs_xml(text)
    )))
}

/// The modern author for the batch's author, added to `authors.xml` when new.
fn author(deck: &mut Deck, context: &Context) -> String {
    if deck.authors.is_none() {
        let path = "ppt/authors.xml".to_owned();
        rel_id_uri(
            &mut std::sync::Arc::make_mut(&mut deck.presentation).rels,
            MODERN_AUTHORS,
            &path,
        );
        let xml = usual_drawingml::xml::read_part::<ModernAuthorListXml>(
            format!("<p188:authorLst xmlns:a=\"http://schemas.openxmlformats.org/drawingml/2006/main\" xmlns:r=\"{R}\" xmlns:p188=\"{P188}\"/>").as_bytes(),
        )
        .expect("an author list")
        .0;
        deck.authors = Some(std::sync::Arc::new(Part {
            path,
            xml,
            rels: Vec::new(),
        }));
    }
    let a = &context.author;
    let user = if a.id.is_empty() {
        "anonymous"
    } else {
        a.id.as_str()
    };
    let name = if a.name.is_empty() {
        user.to_owned()
    } else {
        a.name.clone()
    };
    let list = &mut std::sync::Arc::make_mut(deck.authors.as_mut().expect("authors"))
        .xml
        .authors;
    if let Some(found) = list.iter().find(|x| x.user_id.as_deref() == Some(user)) {
        return found.id.clone().unwrap_or_default();
    }
    let id = guid(&format!("author:{user}"));
    let initials: String = name
        .split_whitespace()
        .filter_map(|w| w.chars().next())
        .take(2)
        .collect::<String>()
        .to_uppercase();
    list.push(ModernAuthorXml {
        id: Some(id.clone()),
        name: Some(name),
        initials: Some(initials),
        user_id: Some(user.to_owned()),
        provider_id: Some("None".into()),
        ..ModernAuthorXml::default()
    });
    id
}

fn slide_index(deck: &Deck, slide: &str) -> Result<usize, Error> {
    deck.slides
        .iter()
        .position(|s| s.id == slide)
        .ok_or_else(|| Error::not_found("slide", slide))
}

/// `addComment`: a new thread on a slide, or on one of its objects.
pub(crate) fn add(
    deck: &mut Deck,
    id: &str,
    slide: &str,
    shape: Option<&str>,
    (x, y): (Option<f64>, Option<f64>),
    text: &str,
    context: &Context,
) -> Result<(), Error> {
    check_new_id(deck, id)?;
    let i = slide_index(deck, slide)?;
    let tx = body(text)?;
    let s = &deck.slides[i];
    let (cid, sld) = (creation_id(s), s.entry.id.unwrap_or(256));
    let moniker = match shape {
        None => format!(
            "<pc:sldMkLst xmlns:pc=\"{PC}\"><pc:docMk/><pc:sldMk cId=\"{cid}\" sldId=\"{sld}\"/></pc:sldMkLst>"
        ),
        Some(shape) => {
            let (owner, o) = deck
                .shape(shape)
                .ok_or_else(|| Error::not_found("object", shape))?;
            if owner.id() != slide {
                return Err(Error::invalid(format!("{shape:?} is not on {slide:?}")));
            }
            let nv = o.non_visual().ok_or_else(|| Error::kept(shape))?;
            let creation = nv
                .kept
                .children()
                .iter()
                .find_map(|k| kept_value(&k.raw.xml, "a16:creationId", "id"))
                .unwrap_or_else(|| "{00000000-0000-0000-0000-000000000000}".into());
            format!(
                "<ac:deMkLst xmlns:ac=\"{AC}\"><pc:docMk xmlns:pc=\"{PC}\"/><pc:sldMk xmlns:pc=\"{PC}\" cId=\"{cid}\" sldId=\"{sld}\"/><ac:spMk id=\"{}\" creationId=\"{}\"/></ac:deMkLst>",
                nv.id.unwrap_or(0),
                escape(&creation)
            )
        }
    };
    let author = author(deck, context);
    let mut cm = element::<ModernCommentXml>(&format!(
        "<p188:cm id=\"{}\" authorId=\"{}\" created=\"{}\">{moniker}</p188:cm>",
        guid(&format!("comment:{id}")),
        escape(&author),
        super::notes::iso(context.at)
    ));
    id.clone_into(&mut cm.id);
    cm.tx_body = Some(Box::new(tx));
    if x.is_some() || y.is_some() {
        cm.pos = Some(Box::new(usual_drawingml::props::Point {
            x: Some(crate::api::px(x.unwrap_or(0.0), "x")?),
            y: Some(crate::api::px(y.unwrap_or(0.0), "y")?),
            ..Default::default()
        }));
    }
    let s = deck.slide_mut(i);
    if s.threads.is_none() {
        let n: u32 = cid.parse().unwrap_or(0);
        let path = format!("ppt/comments/modernComment_{sld:X}_{n:X}.xml");
        let rid = rel_id_uri(&mut s.rels, MODERN_COMMENTS, &path);
        set_comment_rel(s, Some(&rid));
        let xml = usual_drawingml::xml::read_part::<ModernCommentListXml>(
            format!("<p188:cmLst xmlns:a=\"http://schemas.openxmlformats.org/drawingml/2006/main\" xmlns:r=\"{R}\" xmlns:p188=\"{P188}\"/>").as_bytes(),
        )
        .expect("a comment list")
        .0;
        s.threads = Some(Part {
            path,
            xml,
            rels: Vec::new(),
        });
    }
    s.threads.as_mut().expect("threads").xml.comments.push(cm);
    Ok(())
}

/// Where a comment is: its slide, and its thread and reply when it is modern.
enum Found {
    Legacy(usize, usize),
    Thread(usize, usize),
    Reply(usize, usize, usize),
}

fn find(deck: &Deck, comment: &str) -> Result<Found, Error> {
    for (i, s) in deck.slides.iter().enumerate() {
        if let Some(k) = s
            .comments
            .iter()
            .flat_map(|c| c.xml.comments.iter())
            .position(|c| c.id == comment)
        {
            return Ok(Found::Legacy(i, k));
        }
        for (k, c) in s
            .threads
            .iter()
            .flat_map(|t| t.xml.comments.iter())
            .enumerate()
        {
            if c.id == comment {
                return Ok(Found::Thread(i, k));
            }
            if let Some(r) = c
                .reply_lst
                .iter()
                .flat_map(|l| l.replies.iter())
                .position(|r| r.id == comment)
            {
                return Ok(Found::Reply(i, k, r));
            }
        }
    }
    Err(Error::not_found("comment", comment))
}

fn thread(deck: &mut Deck, i: usize, k: usize) -> &mut ModernCommentXml {
    &mut deck
        .slide_mut(i)
        .threads
        .as_mut()
        .expect("found")
        .xml
        .comments[k]
}

/// `replyComment`: a reply at the end of a thread.
pub(crate) fn reply(
    deck: &mut Deck,
    comment: &str,
    id: &str,
    text: &str,
    context: &Context,
) -> Result<(), Error> {
    check_new_id(deck, id)?;
    let (i, k) = match find(deck, comment)? {
        Found::Thread(i, k) => (i, k),
        Found::Reply(..) => {
            return Err(Error::invalid(format!(
                "{comment:?} is a reply: reply to its thread"
            )));
        }
        Found::Legacy(..) => {
            return Err(Error::invalid(format!(
                "{comment:?} is a legacy comment, which has no thread"
            )));
        }
    };
    let tx = body(text)?;
    let author = author(deck, context);
    let mut r = element::<ModernReplyXml>(&format!(
        "<p188:reply id=\"{}\" authorId=\"{}\" created=\"{}\"/>",
        guid(&format!("reply:{id}")),
        escape(&author),
        super::notes::iso(context.at)
    ));
    id.clone_into(&mut r.id);
    r.tx_body = Some(Box::new(tx));
    thread(deck, i, k)
        .reply_lst
        .get_or_insert_with(|| Box::new(ModernReplyListXml::default()))
        .replies
        .push(r);
    Ok(())
}

/// `editComment`: new text for a thread, a reply or a legacy comment.
pub(crate) fn edit(deck: &mut Deck, comment: &str, text: &str) -> Result<(), Error> {
    let tx = body(text)?;
    match find(deck, comment)? {
        Found::Legacy(i, k) => {
            let c = &mut deck
                .slide_mut(i)
                .comments
                .as_mut()
                .expect("found")
                .xml
                .comments[k];
            c.text = Some(Box::new(usual_drawingml::xml::Text {
                text: text.into(),
                kept: usual_drawingml::Kept::default(),
            }));
        }
        Found::Thread(i, k) => thread(deck, i, k).tx_body = Some(Box::new(tx)),
        Found::Reply(i, k, r) => {
            thread(deck, i, k)
                .reply_lst
                .as_mut()
                .expect("found")
                .replies[r]
                .tx_body = Some(Box::new(tx));
        }
    }
    Ok(())
}

/// `resolveComment`: a thread marked resolved, or open again.
pub(crate) fn resolve(deck: &mut Deck, comment: &str, resolved: bool) -> Result<(), Error> {
    let Found::Thread(i, k) = find(deck, comment)? else {
        return Err(Error::invalid(format!("{comment:?} is not a thread")));
    };
    let c = thread(deck, i, k);
    if resolved {
        c.status = Some("resolved".into());
        c.complete = Some(100_000);
    } else {
        c.status = None;
        c.complete = None;
    }
    Ok(())
}

/// `deleteComment`: a thread with its replies, one reply, or a legacy comment. A slide's last
/// comment takes its part with it.
pub(crate) fn delete(deck: &mut Deck, comment: &str) -> Result<(), Error> {
    match find(deck, comment)? {
        Found::Legacy(i, k) => {
            let s = deck.slide_mut(i);
            let c = s.comments.as_mut().expect("found");
            c.xml.comments.remove(k);
            if c.xml.comments.is_empty() {
                let path = c.path.clone();
                s.comments = None;
                s.rels.retain(|r| r.target != path);
            }
        }
        Found::Thread(i, k) => {
            let s = deck.slide_mut(i);
            let t = s.threads.as_mut().expect("found");
            t.xml.comments.remove(k);
            if t.xml.comments.is_empty() {
                let path = t.path.clone();
                s.threads = None;
                s.rels.retain(|r| r.target != path);
                set_comment_rel(s, None);
            }
        }
        Found::Reply(i, k, r) => {
            let c = thread(deck, i, k);
            let list = c.reply_lst.as_mut().expect("found");
            list.replies.remove(r);
            if list.replies.is_empty() {
                c.reply_lst = None;
            }
        }
    }
    Ok(())
}
