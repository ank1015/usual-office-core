use super::*;
use crate::ooxml::zip;

fn docx(parts: &[(&str, &str)]) -> Vec<u8> {
    let mut out = zip::Writer::default();
    for (name, text) in parts {
        out.add(name, text.as_bytes());
    }
    out.finish()
}

#[test]
fn a_zip_without_a_document_is_refused() {
    let error = read(&docx(&[("[Content_Types].xml", "<Types/>")])).unwrap_err();
    assert_eq!(error.code(), "invalid_docx");
    assert!(error.to_string().contains("no document part"), "{error}");
}

#[test]
fn a_document_found_where_its_relationships_say_without_styles_is_word_s_defaults() {
    let read = read(&docx(&[
            (
                "_rels/.rels",
                r#"<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="r" Type="http://purl.oclc.org/ooxml/officeDocument/relationships/officeDocument" Target="/main/doc.xml"/></Relationships>"#,
            ),
            (
                "main/doc.xml",
                r#"<d:document xmlns:d="http://purl.oclc.org/ooxml/wordprocessingml/main"><d:body><d:p><d:r><d:t>Strict</d:t></d:r></d:p><d:p/></d:body></d:document>"#,
            ),
        ]))
        .unwrap();
    // With no styles, Word's text is Times New Roman 10, single spaced, nothing after.
    let p = &read.doc.paragraphs().next().unwrap();
    assert_eq!(p.runs[0].text, "Strict");
    assert_eq!(p.runs[0].marks.font.as_deref(), Some("Times New Roman"));
    assert_eq!(p.runs[0].marks.size, Some(10.0));
    assert_eq!(p.line_spacing, Some(1.0));
    assert_eq!(p.space_after, Some(0.0));
    assert_eq!(read.doc.blocks.len(), 2);
    assert_eq!(read.doc.page, LETTER);
}

#[test]
fn word_s_bullets_in_its_symbol_fonts_are_read_as_what_they_show() {
    assert_eq!(bullet_char('\u{F0B7}', Some("Symbol")), '•');
    assert_eq!(bullet_char('o', Some("Courier New")), '○');
    assert_eq!(bullet_char('\u{F0A7}', Some("Wingdings")), '▪');
    assert_eq!(bullet_char('\u{F0D8}', Some("Wingdings")), '➢');
    assert_eq!(bullet_char('\u{F0FC}', Some("Wingdings")), '✓');
    assert_eq!(bullet_char('\u{F081}', Some("Wingdings 2")), '○');
    assert_eq!(
        bullet_char('\u{F0E0}', Some("Wingdings")),
        '•',
        "one not known"
    );
    assert_eq!(bullet_char('–', None), '–');
}

#[test]
fn docs_file_019_split_toc_instructions_and_nested_cached_fields() {
    let main = format!(
        r#"<w:document xmlns:w="{W}"><w:body>
      <w:sdt><w:sdtContent>
      <w:p><w:r><w:t>Before</w:t><w:fldChar w:fldCharType="begin"/><w:instrText> TO</w:instrText></w:r>
      <w:r><w:instrText>C \o "1-4" \h </w:instrText><w:fldChar w:fldCharType="separate"/></w:r>
      <w:hyperlink w:anchor="_Toc1"><w:r><w:t>Cached heading</w:t></w:r></w:hyperlink></w:p>
      <w:p><w:r><w:fldChar w:fldCharType="begin"/><w:instrText>PAGEREF _Toc1</w:instrText>
      <w:fldChar w:fldCharType="separate"/><w:t>3</w:t><w:fldChar w:fldCharType="end"/></w:r>
      <w:r><w:fldChar w:fldCharType="end"/><w:t>After</w:t></w:r></w:p></w:sdtContent></w:sdt>
      <w:p><w:pPr><w:pStyle w:val="Heading2"/></w:pPr><w:r><w:t>Current title</w:t></w:r></w:p>
      </w:body></w:document>"#
    );
    let read = read(&docx(&[("word/document.xml", &main)])).unwrap();
    let book = crate::Document::from_doc(read.doc, vec![]).unwrap();
    let doc = book.view();
    assert_eq!(doc.blocks.len(), 4);
    assert_eq!(doc.blocks[0].paragraph().unwrap().runs[0].text, "Before");
    assert_eq!(doc.blocks[2].paragraph().unwrap().runs[0].text, "After");
    let DocBlock::Toc(toc) = &doc.blocks[1] else {
        panic!("expected a TOC")
    };
    assert_eq!(toc.levels, 4);
    let entries = toc.entries.as_ref().unwrap();
    assert_eq!(entries.len(), 1);
    assert_eq!(entries[0].text, "Current title");
    assert!(read.left_out.is_empty());
}

#[test]
fn docs_file_020_fallbacks_count_once_and_keep_the_text() {
    let main = format!(
        r#"<w:document xmlns:w="{W}" xmlns:r="{R}" xmlns:wp="{WP}">
      <w:body><w:tbl><w:tblGrid><w:gridCol w:w="1440"/></w:tblGrid><w:tr><w:tc>
      <w:tbl><w:tr><w:tc><w:p><w:r><w:t>Nested cell</w:t></w:r></w:p></w:tc></w:tr></w:tbl>
      <w:p><w:hyperlink r:id="bad"><w:r><w:t>Still here</w:t></w:r></w:hyperlink>
      <w:r><w:drawing><wp:anchor/></w:drawing><w:footnoteReference w:id="9"/></w:r></w:p>
      </w:tc></w:tr></w:tbl><w:sectPr><w:headerReference w:type="first" r:id="a"/>
      <w:footerReference w:type="even" r:id="b"/></w:sectPr></w:body></w:document>"#
    );
    let read = read(&docx(&[("word/document.xml", &main)])).unwrap();
    let DocBlock::Table(table) = &read.doc.blocks[0] else {
        panic!("expected a table")
    };
    let ps = &table.rows[0].cells[0].paragraphs;
    assert_eq!(
        (&*ps[0].runs[0].text, &*ps[1].runs[0].text),
        ("Nested cell", "Still here")
    );
    assert_eq!(
        read.left_out,
        DocxLeftOut {
            tables: 1,
            links: 1,
            notes: 1,
            pictures: 1,
            headers_and_footers: 2,
            ..Default::default()
        }
    );
}

#[test]
fn docs_file_015_relationship_ids_are_local_to_the_story() {
    let main = format!(
        r#"<w:document xmlns:w="{W}" xmlns:r="{R}"><w:body>
        <w:p><w:hyperlink r:id="one"><w:r><w:t>Body</w:t></w:r></w:hyperlink></w:p>
        <w:sectPr><w:footerReference w:type="default" r:id="two"/></w:sectPr>
        </w:body></w:document>"#
    );
    let footer = format!(
        r#"<w:ftr xmlns:w="{W}" xmlns:r="{R}">
        <w:p><w:hyperlink r:id="one"><w:r><w:t>Footer</w:t></w:r></w:hyperlink>
        <w:r><w:t> </w:t><w:fldChar w:fldCharType="begin"/><w:instrText> NUM</w:instrText>
        <w:instrText>PAGES </w:instrText><w:fldChar w:fldCharType="separate"/></w:r>
        <w:r><w:rPr><w:b/></w:rPr><w:t>10</w:t></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r>
        </w:p></w:ftr>"#
    );
    let rels = format!(
        r#"<Relationships xmlns="{PACKAGE_RELATIONSHIPS}">
        <Relationship Id="one" Type="{R}/hyperlink" Target="https://body.example/" TargetMode="External"/>
        <Relationship Id="two" Type="{R}/footer" Target="../stories/last.xml"/></Relationships>"#
    );
    let footer_rels = format!(
        r#"<Relationships xmlns="{PACKAGE_RELATIONSHIPS}">
        <Relationship Id="one" Type="{R}/hyperlink" Target="mailto:footer@example.org" TargetMode="External"/></Relationships>"#
    );
    let read = read(&docx(&[
        ("word/document.xml", &main),
        ("word/_rels/document.xml.rels", &rels),
        ("stories/last.xml", &footer),
        ("stories/_rels/last.xml.rels", &footer_rels),
    ]))
    .unwrap();
    let p = read.doc.paragraphs().next().unwrap();
    assert_eq!(
        p.runs[0].marks.link.as_deref(),
        Some("https://body.example/")
    );
    let runs = &read.doc.footer[0].runs;
    assert_eq!(
        runs[0].marks.link.as_deref(),
        Some("mailto:footer@example.org")
    );
    assert_eq!(runs[2].marks.object, Some(DocObject::Pages));
    assert_eq!(runs[2].marks.bold, Some(true));
    assert!(read.left_out.is_empty());
}

#[test]
fn replacement_characters_in_word_text_remain_literal_text() {
    let xml = format!(
        r#"<w:document xmlns:w="{W}"><w:body><w:p><w:r><w:t>a￼b</w:t></w:r></w:p></w:body></w:document>"#
    );
    let read = read(&docx(&[("word/document.xml", &xml)])).unwrap();
    let book = crate::Document::from_doc(read.doc.clone(), vec![]).unwrap();
    let again = super::read(&book.docx("d").unwrap()).unwrap();
    assert_eq!(again.doc, read.doc);
}

#[test]
fn an_empty_body_and_its_header_have_distinct_paragraph_ids() {
    let main = format!(
        r#"<w:document xmlns:w="{W}" xmlns:r="{R}"><w:body><w:sectPr><w:headerReference w:type="default" r:id="h"/></w:sectPr></w:body></w:document>"#
    );
    let rels = format!(
        r#"<Relationships xmlns="{PACKAGE_RELATIONSHIPS}"><Relationship Id="h" Target="header.xml" Type="{R}/header"/></Relationships>"#
    );
    let header = format!(r#"<w:hdr xmlns:w="{W}"><w:p/></w:hdr>"#);
    let read = read(&docx(&[
        ("word/document.xml", &main),
        ("word/_rels/document.xml.rels", &rels),
        ("word/header.xml", &header),
    ]))
    .unwrap();
    let book = crate::Document::from_doc(read.doc, vec![]).unwrap();
    let doc = book.view();
    assert_eq!(doc.blocks[0].id(), "p1");
    assert_eq!(doc.header[0].id, "p2");
}

#[test]
fn docs_file_021_to_024_word_ranges_replies_and_tracked_breaks() {
    use crate::{DocPlace, Document};
    let main = format!(
        r#"<w:document xmlns:w="{W}"><w:body>
        <w:commentRangeStart w:id="18"/><w:p><w:pPr><w:rPr><w:ins w:id="91" w:author="Pat" w:date="2024-01-01T12:30:00+01:30"/></w:rPr></w:pPr>
        <w:r><w:t>🌳</w:t></w:r><w:commentRangeStart w:id="12"/>
        <w:del w:id="5" w:author="Jan"><w:r><w:delText>old</w:delText></w:r></w:del></w:p><w:commentRangeEnd w:id="18"/>
        <w:p><w:pPr><w:rPr><w:del w:id="92" w:author="Pat"/></w:rPr></w:pPr>
        <w:ins w:id="9" w:author="Jan"><w:r><w:t>new</w:t></w:r></w:ins>
        <w:commentRangeEnd w:id="12"/><w:r><w:commentReference w:id="12"/><w:commentReference w:id="18"/></w:r>
        <w:r><w:t>!</w:t><w:commentReference w:id="17"/><w:commentReference w:id="99"/></w:r></w:p>
        <w:p/></w:body></w:document>"#
    );
    let comments = format!(
        r#"<w:comments xmlns:w="{W}" xmlns:p="{}">
        <w:comment w:id="8" w:author="Pat"><w:p p:paraId="000000A9"><w:r><w:t>Reply</w:t></w:r></w:p></w:comment>
        <w:comment w:id="12" w:author="Jan"><w:p p:paraId="00000001"><w:r><w:t>First</w:t></w:r></w:p>
        <w:p p:paraId="000000AE"><w:r><w:t>Second</w:t><w:tab/><w:t>line</w:t></w:r></w:p></w:comment>
        <w:comment w:id="17" w:author="Lee"><w:p><w:r><w:t>Point</w:t></w:r></w:p></w:comment><w:comment w:id="18" w:author="Lee"><w:p><w:r><w:t>Whole paragraph</w:t></w:r></w:p></w:comment></w:comments>"#,
        review::W14
    );
    let extended = format!(
        r#"<x:commentsEx xmlns:x="{}"><x:commentEx x:paraId="000000AE" x:done="true"/>
        <x:commentEx x:paraId="000000A9" x:paraIdParent="000000AE"/></x:commentsEx>"#,
        review::W15
    );
    let rels = format!(
        r#"<Relationships xmlns="{PACKAGE_RELATIONSHIPS}">
      <Relationship Id="r3" Type="{R}/comments" Target="../discussion/messages.xml"/>
      <Relationship Id="r7" Type="{}" Target="../discussion/status.xml"/></Relationships>"#,
        review::COMMENTS_EXTENDED
    );
    let opened = read(&docx(&[
        ("word/document.xml", &main),
        ("discussion/messages.xml", &comments),
        ("discussion/status.xml", &extended),
        ("word/_rels/document.xml.rels", &rels),
    ]))
    .unwrap();
    assert_eq!(opened.left_out.comments, 1);
    assert_eq!(opened.left_out.tracked_changes, 0);
    assert_eq!(opened.comments.len(), 3);
    let root = &opened.comments[0];
    let place = |p: &str, at| {
        Some(DocPlace {
            paragraph: p.into(),
            at,
        })
    };
    assert_eq!(
        (root.from.clone(), root.to.clone()),
        (place("p1", 2), place("p2", 3))
    );
    assert!(root.resolved);
    assert_eq!(root.messages[0].text, "First\nSecond\tline");
    assert_eq!(
        (&*root.messages[1].author, &*root.messages[1].text),
        ("Pat", "Reply")
    );
    assert_eq!(opened.comments[1].from, place("p2", 4));
    assert_eq!(opened.comments[1].to, place("p2", 4));
    assert_eq!(opened.comments[2].from, place("p1", 0));
    assert_eq!(opened.comments[2].to, place("p1", 5));
    let p = opened.doc.blocks[1].paragraph().unwrap();
    let inserted = p.inserted.as_ref().unwrap();
    assert_eq!(inserted.id, "91");
    assert!((inserted.time - 1_704_106_800_000.0).abs() < 0.01);
    assert_eq!(p.joined.as_ref().unwrap().id, "92");
    assert_eq!(p.runs[0].marks.inserted.as_ref().unwrap().id, "9");
    let first = &opened.doc.blocks[0].paragraph().unwrap().runs[1];
    assert_eq!(first.text, "old");
    assert_eq!(first.marks.deleted.as_ref().unwrap().id, "5");
    let book = Document::from_doc(opened.doc.clone(), opened.comments.clone()).unwrap();
    let again = read(&book.docx("d").unwrap()).unwrap();
    assert_eq!(again.comments, opened.comments);
    assert_eq!(again.doc, opened.doc);
    assert!(again.left_out.is_empty());
}

#[test]
fn a_column_break_inside_a_word_run_preserves_the_text_and_marks_on_both_sides() {
    let main = format!(
        r#"<w:document xmlns:w="{W}"><w:body><w:p><w:r><w:rPr><w:b/></w:rPr>
        <w:t>Left</w:t><w:br w:type="column"/><w:t>Right</w:t></w:r></w:p>
        <w:sectPr><w:cols w:equalWidth="0"><w:col w:w="2880" w:space="720"/><w:col w:w="5760"/></w:cols></w:sectPr></w:body></w:document>"#
    );
    let read = read(&docx(&[("word/document.xml", &main)])).unwrap();
    let ps: Vec<_> = read.doc.paragraphs().collect();
    assert_eq!(ps.len(), 2);
    assert_eq!(ps[0].runs[0].text, "Left");
    assert_eq!(ps[1].runs[0].text, "Right");
    assert_eq!(ps[1].runs[0].marks.bold, Some(true));
    assert_eq!(ps[1].column_break_before, Some(true));
    assert_eq!(read.doc.page.columns.unwrap().count, 2);
    assert_eq!(read.left_out.breaks, 0);
}

#[test]
fn docs_para_103_heading_levels_follow_style_links_and_start_overrides() {
    let main = format!(
        r#"<w:document xmlns:w="{W}"><w:body>
        <w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr></w:p><w:p/>
        <w:p><w:pPr><w:pStyle w:val="Heading2"/></w:pPr></w:p>
        <w:p><w:pPr><w:pStyle w:val="Heading3"/></w:pPr></w:p>
        <w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr></w:p>
        <w:p><w:pPr><w:pStyle w:val="Heading2"/></w:pPr></w:p>
        </w:body></w:document>"#
    );
    let numbering = format!(
        r#"<w:numbering xmlns:w="{W}"><w:abstractNum w:abstractNumId="8">
        <w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="decimal"/><w:pStyle w:val="Heading1"/><w:lvlText w:val="%1"/></w:lvl>
        <w:lvl w:ilvl="1"><w:numFmt w:val="decimal"/><w:pStyle w:val="Heading2"/><w:lvlText w:val="%1.%2"/></w:lvl>
        <w:lvl w:ilvl="2"><w:numFmt w:val="decimal"/><w:pStyle w:val="Heading3"/><w:lvlText w:val="%1.%2.%3"/></w:lvl>
        </w:abstractNum><w:num w:numId="15"><w:abstractNumId w:val="8"/><w:lvlOverride w:ilvl="0"><w:startOverride w:val="3"/></w:lvlOverride></w:num></w:numbering>"#
    );
    let rels = format!(
        r#"<Relationships xmlns="{PACKAGE_RELATIONSHIPS}"><Relationship Id="n" Type="{R}/numbering" Target="numbering.xml"/></Relationships>"#
    );
    let bytes = docx(&[
        ("word/document.xml", &main),
        ("word/numbering.xml", &numbering),
        ("word/_rels/document.xml.rels", &rels),
    ]);
    let book = crate::Document::from_doc(read(&bytes).unwrap().doc, vec![]).unwrap();
    for doc in [
        book.view(),
        crate::Document::from_doc(read(&book.docx("Headings").unwrap()).unwrap().doc, vec![])
            .unwrap()
            .view(),
    ] {
        assert_eq!(
            doc.paragraphs()
                .filter_map(|p| p.label.as_deref())
                .collect::<Vec<_>>(),
            ["3", "3.1", "3.1.1", "4", "4.1"]
        );
    }
}
