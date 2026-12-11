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
    assert_eq!(
        p.runs[0].marks.font().map(String::as_str),
        Some("Times New Roman")
    );
    assert_eq!(p.runs[0].marks.size(), Some(10.0));
    assert_eq!(p.props().line_spacing, Some(1.0));
    assert_eq!(p.props().space_after, Some(0.0));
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
        (
            &*table.rows[0].cells[0].tables_before[&ps[0].id][0].rows[0].cells[0].paragraphs[0]
                .runs[0]
                .text,
            &*ps[0].runs[0].text
        ),
        ("Nested cell", "Still here")
    );
    assert_eq!(
        read.left_out,
        DocxLeftOut {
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
        p.runs[0].marks.link().map(String::as_str),
        Some("https://body.example/")
    );
    let runs = &read.doc.footer[0].runs;
    assert_eq!(
        runs[0].marks.link().map(String::as_str),
        Some("mailto:footer@example.org")
    );
    assert_eq!(runs[2].marks.object(), Some(&DocObject::Pages));
    assert_eq!(runs[2].marks.bold(), Some(true));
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
    let inserted = p.props().inserted.as_ref().unwrap();
    assert_eq!(inserted.id, "91");
    assert!((inserted.time - 1_704_106_800_000.0).abs() < 0.01);
    assert_eq!(p.props().joined.as_ref().unwrap().id, "92");
    assert_eq!(p.runs[0].marks.inserted().unwrap().id, "9");
    let first = &opened.doc.blocks[0].paragraph().unwrap().runs[1];
    assert_eq!(first.text, "old");
    assert_eq!(first.marks.deleted().unwrap().id, "5");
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
    assert_eq!(ps[1].runs[0].marks.bold(), Some(true));
    assert_eq!(ps[1].props().column_break_before, Some(true));
    assert_eq!(read.doc.page.columns.unwrap().count, 2);
    assert_eq!(read.left_out.breaks, 0);
}

// DOCS-PIC-108 and B31. Inspect Word's XML independently of the importer's unit conversions.
#[test]
fn inline_picture_extents_ids_and_surrounding_block_order() {
    let mut assets = crate::Assets::default();
    let id = assets.add(
        &usual_base::asset::from_base64("R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7")
            .unwrap(),
    );
    let object =
        serde_json::json!({"kind":"picture","format":"gif","asset":id,"width":225,"height":135});
    let doc: Doc = serde_json::from_value(serde_json::json!({"page":LETTER,"blocks":[
        {"kind":"paragraph","id":"p1","style":"Normal","runs":[{"text":"before"},{"text":"\u{fffc}","object":object}]},
        {"kind":"table","id":"t","columns":[72],"rows":[{"id":"r","cells":[{"id":"c","paragraphs":[{"id":"cell","style":"Normal"}]}]}]},
        {"kind":"paragraph","id":"p2","style":"Normal","runs":[{"text":"\u{fffc}","object":object},{"text":"after"}]}
    ]}))
    .unwrap();
    let bytes = crate::Document::from_doc(doc, vec![])
        .unwrap()
        .with_assets(&assets)
        .docx("Ordered drawings")
        .unwrap();
    let package = Archive::new(&bytes).unwrap();
    let main = xml::parse(&package.read("word/document.xml").unwrap().unwrap()).unwrap();
    let body = main.child(W, "body").unwrap();
    assert_eq!(
        body.elements().map(|n| n.name.as_str()).collect::<Vec<_>>(),
        ["p", "tbl", "p", "sectPr"]
    );
    let mut ids = std::collections::HashSet::new();
    for drawing in descendants(body).filter(|e| e.is(W, "drawing")) {
        assert!(drawing.child(WP, "anchor").is_none());
        let inline = drawing.child(WP, "inline").unwrap();
        for extent in [
            inline.child(WP, "extent").unwrap(),
            descendants(inline).find(|n| n.is(A, "ext")).unwrap(),
        ] {
            assert_eq!(
                (extent.attr("", "cx"), extent.attr("", "cy")),
                (Some("2857500"), Some("1714500"))
            );
        }
        assert!(ids.insert(inline.child(WP, "docPr").unwrap().attr("", "id").unwrap()));
    }
    assert_eq!(ids.len(), 2);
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
                .filter_map(|p| p.props().label.as_deref())
                .collect::<Vec<_>>(),
            ["3", "3.1", "3.1.1", "4", "4.1"]
        );
    }
}

#[test]
fn docs_section_001_imported_breaks_keep_their_positions() {
    let main = format!(
        r#"<w:document xmlns:w="{W}"><w:body><w:p><w:r><w:t>A</w:t><w:br/><w:t>B</w:t><w:br w:type="page"/><w:t>C</w:t></w:r></w:p><w:p><w:pPr><w:pageBreakBefore/></w:pPr></w:p></w:body></w:document>"#
    );
    let imported = read(&docx(&[("word/document.xml", &main)])).unwrap();
    let mut ps = imported.doc.paragraphs();
    assert_eq!(ps.next().unwrap().runs[0].text, "A\u{2028}B");
    assert_eq!(ps.next().unwrap().props().page_break_before, Some(true));
    assert_eq!(ps.next().unwrap().props().page_break_before, Some(true));
    drop(ps);

    let file = crate::Document::from_doc(imported.doc, vec![])
        .unwrap()
        .docx("Breaks")
        .unwrap();
    let xml = String::from_utf8(
        zip::Archive::new(&file)
            .unwrap()
            .read("word/document.xml")
            .unwrap()
            .unwrap(),
    )
    .unwrap();
    assert!(xml.contains("<w:br/>"));
}

#[test]
fn docs_section_002_margin_variants_numbering_and_sections_round_trip() {
    let main = format!(
        r#"<w:document xmlns:w="{W}" xmlns:r="{R}"><w:body>
    <w:p><w:pPr><w:sectPr><w:headerReference w:type="first" r:id="a"/><w:pgNumType w:fmt="lowerRoman"/><w:titlePg/></w:sectPr></w:pPr><w:r><w:t>Cover</w:t></w:r></w:p>
    <w:p/><w:sectPr><w:headerReference w:type="even" r:id="a"/><w:type w:val="oddPage"/><w:pgSz w:w="15840" w:h="12240" w:orient="landscape"/><w:pgNumType w:start="1"/><w:cols w:num="2"/></w:sectPr></w:body></w:document>"#
    );
    let header = format!(
        r#"<w:hdr xmlns:w="{W}"><w:p><w:r><w:t>Left</w:t><w:tab/></w:r><w:fldSimple w:instr="SECTIONPAGES"/></w:p></w:hdr>"#
    );
    let settings = format!(r#"<w:settings xmlns:w="{W}"><w:evenAndOddHeaders/></w:settings>"#);
    let rels = format!(
        r#"<Relationships xmlns="{PACKAGE_RELATIONSHIPS}"><Relationship Id="a" Type="{R}/header" Target="header.xml"/><Relationship Id="b" Type="{R}/settings" Target="settings.xml"/></Relationships>"#
    );
    let mut file = docx(&[
        ("word/document.xml", &main),
        ("word/_rels/document.xml.rels", &rels),
        ("word/header.xml", &header),
        ("word/settings.xml", &settings),
    ]);
    for _ in 0..2 {
        let imported = read(&file).unwrap();
        assert!(imported.left_out.is_empty());
        let doc = imported.doc;
        let cover = doc.blocks[0]
            .paragraph()
            .unwrap()
            .props()
            .section_end
            .as_ref()
            .unwrap()
            .section
            .as_ref()
            .unwrap();
        assert_eq!(
            cover.number_format,
            Some(crate::PageNumberFormat::LowerRoman)
        );
        assert_eq!(cover.different_first, Some(true));
        assert_eq!(cover.stories[0].variant, crate::MarginVariant::First);
        let body = doc.page.section.as_ref().unwrap();
        assert_eq!(body.different_even, Some(true));
        assert_eq!(body.number_start, Some(1));
        assert_eq!(body.start, Some(crate::SectionStart::OddPage));
        assert_eq!(body.stories[0].variant, crate::MarginVariant::Even);
        let runs = &body.stories[0].paragraphs[0].runs;
        assert_eq!(runs[1].marks.object(), Some(&DocObject::Tab));
        assert_eq!(runs[2].marks.object(), Some(&DocObject::SectionPages));
        assert!(doc.page.width > doc.page.height);
        assert_eq!(doc.page.columns.as_ref().unwrap().count, 2);
        let mut book = crate::Document::from_doc(doc, vec![]).unwrap();
        let before = book.view();
        let reverse = book
            .apply(vec![crate::Op::JoinParagraphs {
                paragraph: before.blocks[0].id().into(),
            }])
            .unwrap();
        book.apply(reverse).unwrap();
        assert_eq!(book.view(), before);
        file = book.docx("Sections").unwrap();
    }
}

#[test]
fn docs_section_001_lists_of_figures_keep_their_cached_entries() {
    let main = format!(
        r#"<w:document xmlns:w="{W}"><w:body>
        <w:p><w:fldSimple w:instr='TOC \h \z \c "Figure"'><w:r><w:t>Figure 1. Results</w:t></w:r></w:fldSimple></w:p>
        </w:body></w:document>"#
    );
    let doc = read(&docx(&[("word/document.xml", &main)])).unwrap().doc;
    assert_eq!(
        doc.blocks[0].paragraph().unwrap().runs[0].text,
        "Figure 1. Results"
    );
}

#[test]
fn docs_section_002_sections_with_different_even_page_policies() {
    let main = format!(
        r#"<w:document xmlns:w="{W}" xmlns:r="{R}"><w:body>
    <w:p><w:pPr><w:sectPr><w:headerReference w:type="default" r:id="a"/><w:headerReference w:type="even" r:id="b"/></w:sectPr></w:pPr></w:p>
    <w:p/><w:sectPr/></w:body></w:document>"#
    );
    let rels = format!(
        r#"<Relationships xmlns="{PACKAGE_RELATIONSHIPS}"><Relationship Id="a" Type="{R}/header" Target="h1.xml"/><Relationship Id="b" Type="{R}/header" Target="h2.xml"/></Relationships>"#
    );
    let header =
        |text| format!(r#"<w:hdr xmlns:w="{W}"><w:p><w:r><w:t>{text}</w:t></w:r></w:p></w:hdr>"#);
    let mut doc = read(&docx(&[
        ("word/document.xml", &main),
        ("word/_rels/document.xml.rels", &rels),
        ("word/h1.xml", &header("Default")),
        ("word/h2.xml", &header("Even")),
    ]))
    .unwrap()
    .doc;
    doc.page
        .section
        .get_or_insert_with(Default::default)
        .different_even = Some(true);
    let bytes = crate::Document::from_doc(doc, vec![])
        .unwrap()
        .docx("Mixed headers")
        .unwrap();
    let xml = String::from_utf8(
        zip::Archive::new(&bytes)
            .unwrap()
            .read("word/document.xml")
            .unwrap()
            .unwrap(),
    )
    .unwrap();
    assert!(xml.contains("uo:originalEven"));
    let imported = read(&bytes).unwrap();
    assert!(imported.left_out.is_empty());
    let doc = imported.doc;
    assert_eq!(doc.header[0].runs[0].text, "Default");
    let cover = doc.blocks[0]
        .paragraph()
        .unwrap()
        .props()
        .section_end
        .as_ref()
        .unwrap()
        .section
        .as_ref()
        .unwrap();
    assert_eq!(cover.different_even, None);
    assert_eq!(cover.stories[0].paragraphs[0].runs[0].text, "Even");
    let body = doc.page.section.unwrap();
    assert_eq!(body.different_even, Some(true));
    assert!(body.stories.is_empty());
}

#[test]
fn docs_table_109_cell_breaks_and_invoice_style() {
    let xml = format!(
        r#"<w:document xmlns:w="{W}"><w:body><w:tbl><w:tblPr><w:tblStyle w:val="LightGrid-Accent1"/></w:tblPr><w:tr><w:tc><w:p><w:r><w:t>First</w:t><w:br/><w:t>Second</w:t></w:r></w:p></w:tc></w:tr></w:tbl></w:body></w:document>"#
    );
    let read = read(&docx(&[("word/document.xml", &xml)])).unwrap();
    let DocBlock::Table(t) = &read.doc.blocks[0] else {
        panic!("missing table")
    };
    assert_eq!(t.style.as_deref(), Some("Light Grid Accent 1"));
    assert_eq!(
        t.rows[0].cells[0].paragraphs[0].runs[0].text,
        "First\u{2028}Second"
    );
}

// DOCS-FILE-019: a building-block gallery may have cached paragraphs but no field instruction.
#[test]
fn toc_gallery_without_field_imports_one_updatable_block() {
    let main = format!(
        r#"<w:document xmlns:w="{W}"><w:body>
    <w:sdt><w:sdtPr><w:docPartObj><w:docPartGallery w:val="Table of Contents"/></w:docPartObj></w:sdtPr>
    <w:sdtContent><w:p><w:r><w:t>Contents</w:t></w:r></w:p><w:p><w:r><w:t>Old title</w:t></w:r></w:p></w:sdtContent></w:sdt>
    <w:p><w:pPr><w:pStyle w:val="Heading2"/></w:pPr><w:r><w:t>Current title</w:t></w:r></w:p></w:body></w:document>"#
    );
    let result = read(&docx(&[("word/document.xml", &main)])).unwrap();
    assert!(matches!(
        result.doc.blocks.as_slice(),
        [DocBlock::Toc(_), DocBlock::Paragraph(_)]
    ));
}

#[test]
fn docs_file_019_mapped_styles_produce_current_entries_on_word_roundtrip() {
    let main = format!(
        r#"<w:document xmlns:w="{W}"><w:body>
    <w:p><w:fldSimple w:instr='TOC \t "Quote,2"'><w:r><w:t>Stale</w:t></w:r></w:fldSimple></w:p>
    <w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Ignored</w:t></w:r></w:p>
    <w:p><w:pPr><w:pStyle w:val="Quote"/></w:pPr><w:r><w:t>Current</w:t></w:r></w:p></w:body></w:document>"#
    );
    let doc = read(&docx(&[("word/document.xml", &main)])).unwrap().doc;
    let book = crate::Document::from_doc(doc, vec![]).unwrap();
    let again = crate::Document::from_doc(read(&book.docx("Mapped").unwrap()).unwrap().doc, vec![])
        .unwrap();
    for model in [&book, &again] {
        let DocBlock::Toc(t) = &model.view().blocks[0] else {
            panic!("missing field")
        };
        let entries = t.entries.as_ref().unwrap();
        assert_eq!(entries.len(), 1);
        assert_eq!(entries[0].text, "Current");
        assert_eq!(entries[0].level, 2);
    }
}

#[test]
fn docs_page_003_row_heights_round_trip_as_minimum_or_exact() {
    let main = format!(
        r#"<w:document xmlns:w="{W}"><w:body><w:tbl><w:tblGrid><w:gridCol w:w="1440"/></w:tblGrid>
    <w:tr><w:trPr><w:trHeight w:val="240" w:hRule="exact"/></w:trPr><w:tc><w:p/></w:tc></w:tr>
    <w:tr><w:trPr><w:trHeight w:val="240" w:hRule="atLeast"/></w:trPr><w:tc><w:p/></w:tc></w:tr>
    </w:tbl></w:body></w:document>"#
    );
    let doc = read(&docx(&[("word/document.xml", &main)])).unwrap().doc;
    let book = crate::Document::from_doc(doc.clone(), vec![]).unwrap();
    let again = read(&book.docx("Rows").unwrap()).unwrap().doc;
    for model in [&doc, &again] {
        let DocBlock::Table(t) = &model.blocks[0] else {
            panic!("expected a table")
        };
        assert_eq!(t.rows[0].height, Some(12.));
        assert_eq!(t.rows[0].exact_height, Some(true));
        assert_eq!(t.rows[1].height, Some(12.));
        assert_eq!(t.rows[1].exact_height, None);
    }
}

#[test]
fn docs_file_030_keeps_rich_word_properties_until_the_property_changes() {
    let style_xml = format!(
        r#"<w:styles xmlns:w="{W}">
    <w:style w:type="character" w:styleId="Proof"><w:name w:val="Proof"/>
    <w:rPr><w:u w:val="double" w:color="226699"/><w:lang w:val="fr-FR"/></w:rPr></w:style></w:styles>"#
    );
    let mut styles = Styles::new(Some(&xml::parse(style_xml.as_bytes()).unwrap()), None);
    let mut book = crate::Document::default();
    let mut style = styles.named.remove("Proof").unwrap();
    for (edited, expected) in [(false, "double"), (true, "none")] {
        if edited {
            style.run.underline = crate::Change::Set(false);
        }
        book.apply(vec![crate::Op::SetStyle {
            key: "Proof".into(),
            definition: Some(Box::new(style.clone())),
        }])
        .unwrap();
        let bytes = book.docx("Proof").unwrap();
        let part = zip::Archive::new(&bytes)
            .unwrap()
            .read("word/styles.xml")
            .unwrap()
            .unwrap();
        let xml = xml::parse(&part).unwrap();
        let rpr = xml
            .elements()
            .find(|s| s.attr(W, "styleId") == Some("Proof"))
            .unwrap()
            .child(W, "rPr")
            .unwrap();
        assert_eq!(rpr.child(W, "u").and_then(val), Some(expected));
        if !edited {
            assert_eq!(rpr.child(W, "u").unwrap().attr(W, "color"), Some("226699"));
        }
        assert_eq!(rpr.child(W, "lang").and_then(val), Some("fr-FR"));
    }
}

#[test]
fn docs_file_019_hand_formatted_rows_after_an_empty_field_are_one_updatable_table() {
    let main = format!(
        r#"<w:document xmlns:w="{W}"><w:body>
    <w:p><w:r><w:t>Contents</w:t><w:fldChar w:fldCharType="begin"/><w:instrText> TOC \o "1-3" \h </w:instrText><w:fldChar w:fldCharType="separate"/></w:r></w:p>
    <w:p><w:pPr><w:pStyle w:val="TableofContents"/></w:pPr><w:r><w:fldChar w:fldCharType="end"/><w:t>Chapter One</w:t><w:tab/><w:t>iv</w:t><w:commentReference w:id="1"/></w:r></w:p>
    <w:p><w:pPr><w:pStyle w:val="TableofContents"/></w:pPr></w:p>
    <w:p><w:pPr><w:pStyle w:val="TableofContents"/></w:pPr><w:r><w:t>Appendix</w:t><w:tab/><w:t>9</w:t></w:r></w:p>
    <w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Chapter One</w:t></w:r></w:p></w:body></w:document>"#
    );
    let comments = format!(
        r#"<w:comments xmlns:w="{W}"><w:comment w:id="1" w:author="Reader"><w:p><w:r><w:t>Review this entry</w:t></w:r></w:p></w:comment></w:comments>"#
    );
    let rels = format!(
        r#"<Relationships xmlns="{PACKAGE_RELATIONSHIPS}"><Relationship Id="c" Type="{R}/comments" Target="comments.xml"/></Relationships>"#
    );
    let imported = read(&docx(&[
        ("word/document.xml", &main),
        ("word/_rels/document.xml.rels", &rels),
        ("word/comments.xml", &comments),
    ]))
    .unwrap();
    assert_eq!(imported.comments.len(), 1);
    assert_eq!(imported.left_out.comments, 0);
    let mut book = crate::Document::from_doc(imported.doc, imported.comments).unwrap();
    assert_eq!(book.view().blocks.len(), 3);
    let again =
        crate::Document::from_doc(read(&book.docx("Contents").unwrap()).unwrap().doc, vec![])
            .unwrap();
    for model in [&book, &again] {
        let DocBlock::Toc(t) = &model.view().blocks[1] else {
            panic!("missing table")
        };
        let entries = t.entries.as_ref().unwrap();
        assert_eq!(entries.len(), 2);
        assert_eq!(entries[0].text, "Chapter One");
        assert_eq!(entries[1].text, "Appendix");
        assert_eq!(entries[0].cached_page.as_deref(), Some("iv"));
        assert!(!entries[0].paragraph.is_empty());
    }
    // Existing cached entries must keep their destinations when heading text changes.
    let id = book.view().blocks[2].id().to_owned();
    let edit = serde_json::from_value(
        serde_json::json!({"type":"insertText","paragraph":id,"at":0,"text":"Revised "}),
    )
    .unwrap();
    book.apply(vec![edit]).unwrap();
    let reopened =
        crate::Document::from_doc(read(&book.docx("Revised").unwrap()).unwrap().doc, vec![])
            .unwrap();
    let view = reopened.view();
    let DocBlock::Toc(saved) = &view.blocks[1] else {
        panic!("missing contents");
    };
    let old_entry = &saved.entries.as_ref().unwrap()[0];
    assert_eq!(old_entry.text, "Chapter One");
    assert_eq!(old_entry.paragraph, view.blocks[2].id());
    let before = book.to_json();
    let undo = book
        .apply(vec![crate::Op::SetToc {
            toc: book.view().blocks[1].id().into(),
            options: crate::Change::Keep,
            levels: 3,
        }])
        .unwrap();
    let DocBlock::Toc(t) = &book.view().blocks[1] else {
        panic!("missing table")
    };
    assert_eq!(t.entries.as_ref().unwrap().len(), 1);
    book.apply(undo).unwrap();
    assert_eq!(before, book.to_json());
}

#[test]
fn docs_file_028_office_math_retains_structure_and_surrounding_runs() {
    let formula = "<q:oMathPara><q:oMath><q:f><q:num><q:r><q:t>α</q:t></q:r></q:num><q:den><q:r><q:t>2</q:t></q:r></q:den></q:f></q:oMath></q:oMathPara>";
    let main = format!(
        r#"<w:document xmlns:w="{W}" xmlns:q="{MATH}"><w:body><w:p><w:r><w:t>Before</w:t></w:r>{formula}<w:r><w:t>After</w:t></w:r></w:p></w:body></w:document>"#
    );
    let imported = read(&docx(&[("word/document.xml", &main)])).unwrap();
    let runs = &imported.doc.paragraphs().next().unwrap().runs;
    assert_eq!(runs.len(), 3);
    let object = runs[1].marks.object().cloned();
    let model = crate::Document::from_doc(imported.doc, vec![]).unwrap();
    let bytes = model.docx("Math").unwrap();
    let main = Archive::new(&bytes)
        .unwrap()
        .read("word/document.xml")
        .unwrap()
        .unwrap();
    assert!(
        std::str::from_utf8(&main).unwrap().contains(formula),
        "retain the exact original OMML"
    );
    let again = read(&bytes).unwrap();
    assert_eq!(
        again.doc.paragraphs().next().unwrap().runs[1]
            .marks
            .object(),
        object.as_ref()
    );
    assert!(again.left_out.is_empty());
}

#[test]
fn docs_file_028_word_text_box_keeps_its_equation_as_an_object() {
    let main = format!(
        r#"<w:document xmlns:w="{W}" xmlns:m="{MATH}" xmlns:v="urn:schemas-microsoft-com:vml"><w:body>
        <w:p><w:r><w:pict><v:rect style="width:100pt;height:50pt"><v:textbox><w:txbxContent>
        <w:p><m:oMath><m:r><m:t>x</m:t></m:r></m:oMath></w:p>
        </w:txbxContent></v:textbox></v:rect></w:pict></w:r></w:p></w:body></w:document>"#
    );
    let opened = read(&docx(&[("word/document.xml", &main)])).unwrap();
    let model = crate::Document::from_doc(opened.doc, vec![]).unwrap();
    let again = read(&model.docx("Math in a text box").unwrap()).unwrap();
    let Some(DocObject::Shape(shape)) = again.doc.blocks[0].paragraph().unwrap().runs[0]
        .marks
        .object()
    else {
        panic!("missing text box");
    };
    let story = shape.story.as_ref().expect("text box with Office Math");
    assert!(matches!(
        story.paragraphs[0].runs[0].marks.object(),
        Some(DocObject::Equation { .. })
    ));
}

#[test]
fn docs_file_028_embedded_worksheet_and_preview_survive_export() {
    let original = include_bytes!("../../../../tests/fixtures/embedded-worksheet.docx");
    let document = crate::doc_from_docx(original).unwrap();
    let model = crate::Document::from_doc(document.doc, vec![])
        .unwrap()
        .with_assets(&document.assets);
    let bytes = model.docx("Embedded").unwrap();
    let again = read(&bytes).unwrap();
    let snapshot = serde_json::to_value(&again.doc).unwrap().to_string();
    assert!(snapshot.contains("Microsoft_Office_Excel_97-2003_Worksheet1.xls"));
    assert!(snapshot.contains("image1.emf"));
    let archive = Archive::new(&bytes).unwrap();
    let input = Archive::new(original).unwrap();
    let rels = xml::parse(
        &archive
            .read("word/_rels/document.xml.rels")
            .unwrap()
            .unwrap(),
    )
    .unwrap();
    for (suffix, source) in [
        (
            "oleObject",
            "word/embeddings/Microsoft_Office_Excel_97-2003_Worksheet1.xls",
        ),
        ("image", "word/media/image1.emf"),
    ] {
        let rel = rels
            .elements()
            .find(|e| e.attr("", "Type").unwrap().ends_with(suffix))
            .unwrap();
        assert_eq!(
            archive
                .read(&format!("word/{}", rel.attr("", "Target").unwrap()))
                .unwrap(),
            input.read(source).unwrap()
        );
    }
}

#[test]
fn docs_file_028_altchunk_stays_between_paragraphs_with_its_content_type() {
    let main = format!(
        r#"<w:document xmlns:w="{W}" xmlns:r="{R}"><w:body><w:p/><w:bookmarkStart w:id="1" w:name="Attachment"/><w:altChunk r:id="chunk"/><w:bookmarkEnd w:id="1"/><w:p/></w:body></w:document>"#
    );
    let rels = format!(
        r#"<Relationships xmlns="{PACKAGE_RELATIONSHIPS}"><Relationship Id="chunk" Type="{R}/aFChunk" Target="section.html"/></Relationships>"#
    );
    let input = docx(&[
        ("word/document.xml", &main),
        ("word/_rels/document.xml.rels", &rels),
        (
            "[Content_Types].xml",
            r#"<Types><Default Extension="html" ContentType="text/html"/></Types>"#,
        ),
        ("word/section.html", "<p>Embedded HTML</p>"),
    ]);
    let first = crate::doc_from_docx(&input).unwrap();
    let model = crate::Document::from_doc(first.doc, vec![])
        .unwrap()
        .with_assets(&first.assets);
    let output = model.docx("Chunk").unwrap();
    let again = crate::doc_from_docx(&output).unwrap();
    assert_eq!(again.doc.blocks.len(), 3);
    let p = again.doc.blocks[1].paragraph().unwrap();
    let mark = &again.doc.bookmarks[0];
    assert_eq!(mark.name, "Attachment");
    assert_eq!((&mark.range.from.paragraph, mark.range.from.at), (&p.id, 0));
    assert_eq!((&mark.range.to.paragraph, mark.range.to.at), (&p.id, 1));
    let Some(DocObject::Attachment { parts, .. }) = again.doc.blocks[1].paragraph().unwrap().runs
        [0]
    .marks
    .object() else {
        panic!("missing chunk")
    };
    assert_eq!(
        again.assets.get(&parts[0].asset),
        Some(&b"<p>Embedded HTML</p>"[..])
    );
    assert_eq!(parts[0].content_type, "text/html");
}

#[test]
fn docs_ref_003_block_bookmarks_and_utf16_offsets() {
    let xml = format!(
        r#"<w:document xmlns:w="{W}"><w:body>
    <w:bookmarkStart w:id="3" w:name="_TocExternal"/>
    <w:p><w:r><w:t>🚲</w:t></w:r><w:bookmarkStart w:id="4" w:name="_RefExternal"/><w:r><w:t>road</w:t></w:r></w:p>
    <w:p><w:r><w:t>trip</w:t></w:r><w:bookmarkEnd w:id="4"/></w:p><w:bookmarkEnd w:id="3"/>
    </w:body></w:document>"#
    );
    let read = read(&docx(&[("word/document.xml", &xml)])).unwrap();
    assert_eq!(read.doc.bookmarks.len(), 2);
    let ids: Vec<_> = read.doc.bookmarks.iter().map(|b| b.id.clone()).collect();
    let doc = crate::Document::from_doc(read.doc, vec![]).unwrap();
    assert_eq!(doc.resolve_anchor(&ids[0]).unwrap().text, "🚲road\ntrip");
    assert_eq!(doc.resolve_anchor(&ids[1]).unwrap().text, "road\ntrip");
}

#[test]
fn docs_ref_004_word_toc_settings_come_from_switches_and_tabs() {
    let xml = format!(
        r#"<w:document xmlns:w="{W}"><w:body><w:p><w:pPr><w:tabs><w:tab w:val="right" w:leader="hyphen" w:pos="8000"/></w:tabs></w:pPr>
    <w:fldSimple w:instr=' TOC \o "1-5" '/></w:p></w:body></w:document>"#
    );
    let read = read(&docx(&[("word/document.xml", &xml)])).unwrap();
    let DocBlock::Toc(t) = &read.doc.blocks[0] else {
        panic!("TOC")
    };
    let options = t.options.as_ref().unwrap();
    assert_eq!(options.leader, crate::TabLeader::Hyphen);
    assert!(!options.hyperlinks);
    assert!(options.page_numbers);
}

#[test]
fn custom_contents_sdt_retains_switches_and_links_to_a_mapped_paragraph() {
    let source = format!(
        r#"<w:document xmlns:w="{W}"><w:body><w:sdt><w:sdtPr><w:docPartObj><w:docPartGallery w:val="Table of Contents"/></w:docPartObj></w:sdtPr><w:sdtContent>
        <w:p><w:fldSimple w:instr='TOC \o "2-3" \t "Quote,2" \h \p " - " \n "3-3"'><w:r><w:t>Old entry</w:t></w:r></w:fldSimple></w:p>
        </w:sdtContent></w:sdt>
        <w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Excluded</w:t></w:r></w:p>
        <w:p><w:pPr><w:pStyle w:val="Quote"/></w:pPr><w:r><w:t>Introduction</w:t></w:r></w:p></w:body></w:document>"#
    );
    let mut model = crate::Document::from_doc(
        read(&docx(&[("word/document.xml", &source)])).unwrap().doc,
        vec![],
    )
    .unwrap();
    let id = model.view().blocks[0].id().to_owned();
    model
        .apply(vec![crate::Op::SetToc {
            toc: id,
            levels: 4,
            options: crate::Change::Keep,
        }])
        .unwrap();
    let bytes = model.docx("Contents").unwrap();
    let xml = xml::parse(
        &zip::Archive::new(&bytes)
            .unwrap()
            .read("word/document.xml")
            .unwrap()
            .unwrap(),
    )
    .unwrap();
    let elements = || descendants(&xml);
    let link = elements()
        .find(|e| e.is(W, "hyperlink"))
        .unwrap()
        .attr(W, "anchor")
        .unwrap();
    assert!(elements().any(|e| e.is(W, "bookmarkStart") && e.attr(W, "name") == Some(link)));
    assert!(elements().any(|e| e.is(W,"fldSimple") && e.attr(W,"instr")==Some(&format!("PAGEREF {link}"))));
    let reopened = crate::Document::from_doc(read(&bytes).unwrap().doc, vec![]).unwrap();
    let view = reopened.view();
    let DocBlock::Toc(t) = &view.blocks[0] else {
        panic!("missing TOC")
    };
    assert_eq!((t.first_level, t.levels), (Some(2), 4));
    let display = t.options.as_ref().unwrap();
    assert!(display.hyperlinks && display.page_numbers && !display.right_align);
    assert_eq!(display.omit_page_levels, Some([3, 3]));
    assert_eq!(display.separator.as_deref(), Some(" - "));
    let entries = t.entries.as_ref().unwrap();
    assert_eq!(entries.len(), 1);
    assert_eq!(entries[0].paragraph, view.blocks[2].id());
    assert_eq!(entries[0].text, "Introduction");
    assert_eq!(t.word_switches.as_deref(), Some([].as_slice()));
}

#[test]
fn link_doc_005_external_field_results_are_kept_and_counted() {
    let main = format!(
        r#"<w:document xmlns:w="{W}"><w:body><w:p>
    <w:fldSimple w:instr="LINK example"><w:r><w:t>First</w:t></w:r></w:fldSimple>
    <w:r><w:fldChar w:fldCharType="begin"/><w:instrText> INCLUDE</w:instrText></w:r>
    <w:r><w:instrText>TEXT example </w:instrText><w:fldChar w:fldCharType="separate"/><w:t>Second</w:t><w:fldChar w:fldCharType="end"/></w:r>
    </w:p></w:body></w:document>"#
    );
    let result = read(&docx(&[("word/document.xml", &main)])).unwrap();
    assert_eq!(result.left_out.links, 2);
    assert_eq!(
        result
            .doc
            .paragraphs()
            .next()
            .unwrap()
            .runs
            .iter()
            .map(|r| r.text.as_str())
            .collect::<String>(),
        "FirstSecond"
    );
}
