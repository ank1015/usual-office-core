// SHEETS-XLSX-001. The fixture uses relationship targets independent of worksheet names.
use usual_ooxml::zip::Writer;
use usual_sheets::{Value, xlsx};

const NS: &str = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const REL: &str = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";

fn fixture(sheet: &str, extra: &[(&str, &str)], relations: &str) -> Vec<u8> {
    let mut zip = Writer::default();
    let rels = |entries: &str| {
        format!(
            r#"<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">{entries}</Relationships>"#
        )
    };
    zip.add(
        "_rels/.rels",
        rels(&format!(
            r#"<Relationship Id="w" Type="{REL}/officeDocument" Target="xl/book.xml"/>"#
        ))
        .as_bytes(),
    );
    zip.add("xl/book.xml",format!(r#"<workbook xmlns="{NS}" xmlns:r="{REL}"><sheets><sheet name="Sales &amp; Tax" sheetId="9" r:id="s"/></sheets></workbook>"#).as_bytes());
    zip.add("xl/_rels/book.xml.rels",rels(&format!(r#"<Relationship Id="s" Type="{REL}/worksheet" Target="worksheets/data.xml"/>{relations}"#)).as_bytes());
    zip.add(
        "xl/worksheets/data.xml",
        format!(r#"<worksheet xmlns="{NS}" xmlns:r="{REL}">{sheet}</worksheet>"#).as_bytes(),
    );
    for (name, data) in extra {
        zip.add(name, data.as_bytes());
    }
    zip.finish()
}

#[test]
fn reads_cells_and_shared_formulas() {
    let bytes = fixture(
        r#"<sheetData><row r="1"><c r="A1"><v>5</v></c><c r="B1"><f t="shared" si="2">A1*2</f><v>10</v></c><c r="C1" t="inlineStr"><is><t>001</t></is></c></row><row r="2"><c r="A2"><v>7</v></c><c r="B2"><f t="shared" si="2"/><v>14</v></c></row></sheetData>"#,
        &[],
        "",
    );
    let (book, omitted) = xlsx::read(&bytes).unwrap();
    assert!(omitted.is_empty());
    let sheet = &book.sheets()[0];
    assert_eq!(sheet.name, "Sales & Tax");
    assert_eq!(
        book.cell(&sheet.id, 1, 1).unwrap().unwrap().value,
        Value::Number(14.)
    );
    assert_eq!(
        book.cell(&sheet.id, 0, 2).unwrap().unwrap().value,
        Value::Text("001".into())
    );
}

// SHEETS-XLSX-002
#[test]
fn styles_on_an_empty_cell() {
    let styles = format!(
        r#"<styleSheet xmlns="{NS}"><numFmts><numFmt numFmtId="164" formatCode="0.000"/></numFmts><fonts><font/><font><b/><name val="Arial"/><sz val="14"/></font></fonts><fills><fill/><fill><patternFill patternType="solid"><fgColor rgb="FF33CCAA"/></patternFill></fill></fills><borders><border/><border><bottom style="double"><color rgb="FF123456"/></bottom></border></borders><cellXfs><xf/><xf fontId="1" fillId="1" borderId="1" numFmtId="164"><alignment horizontal="center" wrapText="1" indent="2" textRotation="110"/></xf></cellXfs></styleSheet>"#
    );
    let bytes = fixture(
        r#"<sheetData><row r="3"><c r="B3" s="1"/></row></sheetData>"#,
        &[("xl/styles.xml", &styles)],
        &format!(r#"<Relationship Id="style" Type="{REL}/styles" Target="styles.xml"/>"#),
    );
    let (book, _) = xlsx::read(&bytes).unwrap();
    let (again, _) = xlsx::read(&xlsx::write(&book).unwrap().0).unwrap();
    assert_eq!(
        book.formats("sheet-1").unwrap(),
        again.formats("sheet-1").unwrap()
    );
    assert_eq!(
        book.borders("sheet-1").unwrap(),
        again.borders("sheet-1").unwrap()
    );
    let f = book.format("sheet-1", 2, 1).unwrap();
    assert_eq!(f.fill_color.as_deref(), Some("#33ccaa"));
    assert_eq!(f.bold, Some(true));
    assert_eq!(f.indent, Some(2));
    assert_eq!(f.number_format.unwrap().pattern.as_deref(), Some("0.000"));
    assert_eq!(book.borders("sheet-1").unwrap().horizontal[0].row, 3);
}

// SHEETS-XLSX-003
#[test]
fn worksheet_objects_and_print_settings() {
    let xml = r#"<sheetData/><autoFilter ref="A1:C9"/><conditionalFormatting sqref="B2:B9"><cfRule type="colorScale" priority="1"><colorScale><cfvo type="min"/><cfvo type="max"/><color rgb="FFFF0000"/><color rgb="FF00CC00"/></colorScale></cfRule></conditionalFormatting><dataValidations><dataValidation type="list" sqref="A2:A9"><formula1>"Yes,No"</formula1></dataValidation></dataValidations><hyperlinks><hyperlink ref="D1" location="'Sales &amp; Tax'!A1"/></hyperlinks><pageSetup paperSize="9" orientation="landscape"/><headerFooter><oddHeader>&amp;LTax&amp;R&amp;P</oddHeader></headerFooter>"#;
    let (book, omitted) = xlsx::read(&fixture(xml, &[], "")).unwrap();
    assert!(omitted.is_empty(), "{omitted:?}");
    let (bytes, skipped) = xlsx::write(&book).unwrap();
    assert!(skipped.is_empty(), "{skipped:?}");
    let (again, skipped) = xlsx::read(&bytes).unwrap();
    assert!(skipped.is_empty(), "{skipped:?}");
    let native = usual_sheets::file::to_json(&book);
    assert_eq!(native, usual_sheets::file::to_json(&again));
    for name in [
        "colorScale",
        "validation",
        "filter",
        "landscape",
        "Tax",
        "links",
    ] {
        assert!(native.contains(name), "{name}");
    }
    usual_sheets::file::from_json(&native).unwrap();
}

// SHEETS-XLSX-004
#[test]
fn caches_are_excel_values_and_spill_children_reopen() {
    let book = usual_sheets::file::from_json(include_str!("fixtures/calculation.json"));
    let mut book = book.unwrap();
    let id = book.sheets()[0].id.clone();
    for (col, input) in [
        (3, "=2+4"),
        (4, "=TRUE"),
        (5, "=\"007\""),
        (6, "=SEQUENCE(2,1)"),
    ] {
        book.apply(usual_sheets::Op::SetCell {
            sheet: id.clone(),
            row: 0,
            col,
            input: input.into(),
        })
        .unwrap();
    }
    let (bytes, _) = xlsx::write(&book).unwrap();
    let zip = usual_ooxml::zip::Archive::new(&bytes).unwrap();
    let xml = String::from_utf8(zip.read("xl/worksheets/sheet1.xml").unwrap().unwrap()).unwrap();
    for tag in ["<f>2+4</f><v>6</v>", "<v>007</v>", "t=\"array\""] {
        assert!(xml.contains(tag), "{tag}: {xml}");
    }
    let (again, _) = xlsx::read(&bytes).unwrap();
    assert_eq!(
        again.cell("sheet-1", 1, 6).unwrap().unwrap().value,
        Value::Number(2.)
    );
}
