// SHEETS-XLSX-001. The fixture uses relationship targets independent of worksheet names.
use std::fmt::Write as _;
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

// SHEETS-XLSX-001/004
#[test]
fn unsupported_formula_cache_survives_native_reload_and_feeds_dependents() {
    let sheet = r#"<sheetData><row r="1"><c r="A1"><f>UNIMPLEMENTED(5)</f><v>9</v></c><c r="B1"><f>A1+1</f><v>10</v></c></row></sheetData>"#;
    let (book, omissions) = xlsx::read(&fixture(sheet, &[], "")).unwrap();
    assert!(omissions.iter().any(|s| s.contains("last Excel result")));
    let saved = usual_sheets::file::to_json(&book);
    assert_eq!(
        serde_json::from_str::<serde_json::Value>(&saved).unwrap()["version"],
        1
    );
    let reopened = usual_sheets::file::from_json(&saved).unwrap();
    let again = xlsx::read(&xlsx::write(&reopened).unwrap().0).unwrap().0;
    for book in [&book, &reopened, &again] {
        for (col, expected) in [(0, 9.), (1, 10.)] {
            assert_eq!(
                book.cell("sheet-1", 0, col).unwrap().unwrap().value,
                Value::Number(expected)
            );
        }
    }
}

#[test]
fn imported_cache_falls_back_on_unsupported_syntax_without_hiding_formula_errors() {
    // SHEETS-XLSX-001/004, SHEETS-FORMULA-009/010
    let sheet = r#"<sheetData>
        <row r="1">
            <c r="A1"><f>SUM(B1#)</f><v>3</v></c>
            <c r="B1"><f>SEQUENCE(2)</f><v>1</v></c>
            <c r="C1"><f>1+"x"</f><v>42</v></c>
            <c r="D1"><f>SEQUENCE(2)</f><v>1</v></c>
            <c r="E1"><f>E1+1</f><v>9</v></c>
            <c r="F1"><f>A1+1</f><v>4</v></c>
        </row>
        <row r="2"><c r="D2"><v>8</v></c></row>
    </sheetData>"#;
    let (book, omissions) = xlsx::read(&fixture(sheet, &[], "")).unwrap();
    assert!(omissions.iter().any(|s| s.contains("last Excel result")));
    let reopened = usual_sheets::file::from_json(&usual_sheets::file::to_json(&book)).unwrap();
    let round_tripped = xlsx::read(&xlsx::write(&reopened).unwrap().0).unwrap().0;
    for book in [&book, &reopened, &round_tripped] {
        for (col, expected) in [
            (0, Value::Number(3.)),
            (2, Value::Error(usual_sheets::FormulaError::Value)),
            (3, Value::Error(usual_sheets::FormulaError::Spill)),
            (4, Value::Number(0.)),
            (5, Value::Number(4.)),
        ] {
            assert_eq!(
                book.cell("sheet-1", 0, col).unwrap().unwrap().value,
                expected
            );
        }
    }
}

#[test]
fn shared_rich_text_outline_panes_and_dimensions_round_trip() {
    let strings = format!(
        r#"<sst xmlns="{NS}"><si><r><rPr><b/></rPr><t>One</t></r><r><t> two</t></r></si></sst>"#
    );
    let sheet = r#"<sheetPr><tabColor rgb="FF123456"/></sheetPr><sheetViews><sheetView workbookViewId="0" zoomScale="125" showGridLines="0"><pane xSplit="2" ySplit="1" state="frozen" topLeftCell="C2"/></sheetView></sheetViews><cols><col min="3" max="4" width="12" hidden="1" outlineLevel="1"/></cols><sheetData><row r="1" ht="30"><c r="A1" t="s"><v>0</v></c><c r="B1" t="b"><v>1</v></c></row><row r="2" outlineLevel="1"/><row r="3" outlineLevel="2"/><row r="4" outlineLevel="1"/></sheetData><mergeCells><mergeCell ref="D7:E8"/></mergeCells>"#;
    let (book, omitted) = xlsx::read(&fixture(
        sheet,
        &[("xl/strings.xml", &strings)],
        &format!(r#"<Relationship Id="ss" Type="{REL}/sharedStrings" Target="strings.xml"/>"#),
    ))
    .unwrap();
    assert!(omitted.iter().any(|n| n.contains("rich text")));
    assert_eq!(
        book.cell("sheet-1", 0, 0).unwrap().unwrap().value,
        Value::Text("One two".into())
    );
    assert_eq!(
        book.cell("sheet-1", 0, 1).unwrap().unwrap().value,
        Value::Bool(true)
    );
    let native = usual_sheets::file::to_json(&book);
    for token in ["125", "#123456", "outline", "merges"] {
        assert!(native.contains(token), "{token}");
    }
    let again = xlsx::read(&xlsx::write(&book).unwrap().0).unwrap().0;
    assert_eq!(native, usual_sheets::file::to_json(&again));
}

#[test]
fn conditional_formats_keep_their_thresholds_order_and_settings() {
    let mut xml = String::from("<sheetData/>");
    for (i, rule) in [
        r#"<cfRule type="cellIs" operator="greaterThan"><formula>12</formula></cfRule>"#,
        r#"<cfRule type="top10" rank="3" bottom="1" percent="1"/>"#,
        r#"<cfRule type="dataBar"><dataBar showValue="0"><cfvo type="min"/><cfvo type="max"/><color rgb="FF0066DD"/></dataBar></cfRule>"#,
        r#"<cfRule type="iconSet"><iconSet iconSet="3Arrows" reverse="1"><cfvo type="percent" val="0"/><cfvo type="percent" val="33"/><cfvo type="percent" val="67"/></iconSet></cfRule>"#,
    ].iter().enumerate() {
        let rule = rule.replacen("<cfRule ", &format!("<cfRule priority=\"{}\" ", i + 1), 1);
        write!(xml, r#"<conditionalFormatting sqref="A1:A9">{rule}</conditionalFormatting>"#).unwrap();
    }
    let (book, omissions) = xlsx::read(&fixture(&xml, &[], "")).unwrap();
    assert!(omissions.is_empty(), "{omissions:?}");
    let native = usual_sheets::file::to_json(&book);
    for name in ["cellValue", "rank", "dataBar", "icons"] {
        assert!(native.contains(name), "{name}");
    }
    let again = xlsx::read(&xlsx::write(&book).unwrap().0).unwrap().0;
    assert_eq!(native, usual_sheets::file::to_json(&again));
}

fn exported_sheet(native: &str) -> serde_json::Value {
    let book = usual_sheets::file::from_json(native).unwrap();
    let again = xlsx::read(&xlsx::write(&book).unwrap().0).unwrap().0;
    serde_json::from_str::<serde_json::Value>(&usual_sheets::file::to_json(&again)).unwrap()
}

#[test]
fn pictures_print_names_notes_tables_and_threads_reopen() {
    let printing = exported_sheet(include_str!("fixtures/printing.json"));
    let sheet = &printing["sheets"][0];
    assert_eq!(sheet["insert"]["drawings"][0]["content"]["altText"], "Logo");
    assert_eq!(sheet["insert"]["drawings"][0]["placement"]["width"], 64);
    assert!(
        sheet["pageLayout"]["printArea"].is_object()
            || sheet["pageLayout"]["printAreas"].is_array()
    );
    assert!(!printing["definedNames"].as_array().unwrap().is_empty());
    let home = exported_sheet(include_str!("fixtures/home.json"));
    assert_eq!(home["sheets"][0]["notes"][0]["text"], "Carry over");
    assert_eq!(
        home["sheets"][0]["tables"][0]["style"]["preset"]["index"],
        12
    );
    let objects = exported_sheet(include_str!("fixtures/objects.json"));
    let comments = objects["sheets"][0]["comments"].as_array().unwrap();
    let thread = comments.iter().find(|t| t["resolved"] == true).unwrap();
    assert_eq!(thread["messages"][1]["author"], "Ben");
    assert_eq!(thread["messages"][1]["text"], "Yes, checked twice");
    assert_eq!(
        thread["messages"][1]["at"].as_f64(),
        Some(1_764_000_060_000.)
    );
    let sales = &objects["sheets"][0];
    assert_eq!(sales["name"], "Sales");
    assert_eq!(sales["color"], "#1a73e8");
    assert_eq!(objects["sheets"][1]["name"], "Data");
    assert_eq!(objects["sheets"][1]["hidden"], true);
    assert_eq!(sales["charts"][0]["spec"]["kind"], "combo");
    assert_eq!(
        sales["charts"][0]["spec"]["series"]
            .as_array()
            .unwrap()
            .len(),
        2
    );
    assert_eq!(sales["charts"][1]["spec"]["kind"], "pie");
}

#[test]
fn table_style_options_and_filter_predicates_are_preserved() {
    let table = format!(
        r#"<table xmlns="{NS}" id="9" name="Sales" displayName="Sales" ref="C1:D4" totalsRowCount="1"><autoFilter ref="C1:D3"/><tableColumns count="2"><tableColumn id="1" name="City" totalsRowLabel="Total"/><tableColumn id="2" name="Sales" totalsRowFunction="sum"/></tableColumns><tableStyleInfo name="TableStyleMedium9" showFirstColumn="1" showLastColumn="1" showColumnStripes="1" showRowStripes="0"/><extLst><ext uri="extension"><x14:table xmlns:x14="http://schemas.microsoft.com/office/spreadsheetml/2009/9/main" altText="Locations" altTextSummary="Sales by city"/></ext></extLst></table>"#
    );
    let rels = format!(
        r#"<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="t" Type="{REL}/table" Target="../tables/sales.xml"/></Relationships>"#
    );
    let xml = r#"<sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>Value</t></is></c></row><row r="2"><c r="A2"><v>7</v></c></row></sheetData><autoFilter ref="A1:A8"><filterColumn colId="0"><customFilters><customFilter operator="greaterThan" val="5"/></customFilters></filterColumn></autoFilter><tableParts count="1"><tablePart r:id="t"/></tableParts>"#;
    let bytes = fixture(
        xml,
        &[
            ("xl/worksheets/_rels/data.xml.rels", &rels),
            ("xl/tables/sales.xml", &table),
        ],
        "",
    );
    let (book, omitted) = xlsx::read(&bytes).unwrap();
    assert!(omitted.is_empty(), "{omitted:?}");
    let (exported, omissions) = xlsx::write(&book).unwrap();
    assert!(omissions.is_empty(), "{omissions:?}");
    let zip = usual_ooxml::zip::Archive::new(&exported).unwrap();
    let part = String::from_utf8(zip.read("xl/tables/table1.xml").unwrap().unwrap()).unwrap();
    for attr in [
        r#"totalsRowCount="1""#,
        r#"totalsRowLabel="Total""#,
        r#"totalsRowFunction="sum""#,
        r#"autoFilter ref="C1:D3""#,
    ] {
        assert!(part.contains(attr), "{attr} missing from {part}");
    }
    let (again, _) = xlsx::read(&exported).unwrap();
    assert_eq!(
        usual_sheets::file::to_json(&book),
        usual_sheets::file::to_json(&again)
    );
    for model in [&book, &again] {
        let tables = model.tables("sheet-1").unwrap();
        assert_eq!(tables[0].columns[1].name, "Sales");
        assert_eq!(tables[0].style.total_row, Some(true));
        assert_eq!(tables[0].style.alt_title.as_deref(), Some("Locations"));
        assert_eq!(tables[0].style.alt_text.as_deref(), Some("Sales by city"));
        assert_eq!(model.cell("sheet-1", 3, 2).unwrap().unwrap().input, "Total");
        assert_eq!(
            model.cell("sheet-1", 3, 3).unwrap().unwrap().input,
            "=SUBTOTAL(109,D2:D3)"
        );
        assert_eq!(tables[0].style.show_row_stripes, Some(false));
        assert_eq!(tables[0].style.show_column_stripes, Some(true));
        assert_eq!(tables[0].style.show_first_column, Some(true));
        assert_eq!(tables[0].style.show_last_column, Some(true));
        assert!(usual_sheets::file::to_json(model).contains("greaterThan"));
    }
}

// SHEETS-RIBBON-008, SHEETS-XLSX-003: a hidden row keeps its per-column choices.
#[test]
fn table_with_hidden_totals_reopens_without_extra_cells() {
    let table = format!(
        r#"<table xmlns="{NS}" name="Orders" ref="A1:C3" totalsRowShown="0"><tableColumns count="3"><tableColumn id="1" name="Item" totalsRowLabel="Total"/><tableColumn id="2" name="Units" totalsRowFunction="countNums"/><tableColumn id="3" name="Cost" totalsRowFunction="custom"><totalsRowFormula>SUM(C2:C3)*2</totalsRowFormula></tableColumn></tableColumns><tableStyleInfo name="" showRowStripes="0"/></table>"#
    );
    let rels = format!(
        r#"<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="t" Type="{REL}/table" Target="../tables/table1.xml"/></Relationships>"#
    );
    let input = fixture(
        r#"<sheetData/><tableParts count="1"><tablePart r:id="t"/></tableParts>"#,
        &[
            ("xl/worksheets/_rels/data.xml.rels", &rels),
            ("xl/tables/table1.xml", &table),
        ],
        "",
    );
    let (book, omissions) = xlsx::read(&input).unwrap();
    assert!(omissions.is_empty(), "{omissions:?}");
    let (again, _) = xlsx::read(&xlsx::write(&book).unwrap().0).unwrap();
    for model in [&book, &again] {
        let table = &model.tables("sheet-1").unwrap()[0];
        assert_eq!(table.style.total_row, None);
        assert_eq!(table.style.filter_button, Some(false));
        assert_eq!(table.style.cleared, Some(true));
        assert_eq!(
            table.style.saved_totals.as_ref().unwrap(),
            &["Total", "=SUBTOTAL(102,B2:B3)", "=SUM(C2:C3)*2"]
        );
        assert!(model.cell("sheet-1", 3, 1).unwrap().is_none());
    }
}

#[test]
fn oversized_blank_formatting_keeps_the_workbook_and_styled_data() {
    let mut book = usual_sheets::Workbook::new();
    for op in [
        serde_json::json!({"type":"setCell","sheet":"sheet-1","row":5,"col":4,"input":"41"}),
        serde_json::json!({"type":"setFormat","sheet":"sheet-1","range":{"startRow":0,"startCol":0,"endRow":99999,"endCol":99},"format":{"bold":true}}),
    ] {
        book.apply(serde_json::from_value(op).unwrap()).unwrap();
    }
    let (bytes, omitted) = xlsx::write(&book).unwrap();
    assert!(omitted.iter().any(|s| s.contains("blank cells")));
    let again = xlsx::read(&bytes).unwrap().0;
    assert_eq!(
        again.cell("sheet-1", 5, 4).unwrap().unwrap().value,
        Value::Number(41.)
    );
    assert_eq!(again.format("sheet-1", 5, 4).unwrap().bold, Some(true));
}

/// SHEETS-OBJECTS-004.
#[test]
fn contextual_picture_and_chart_options_round_trip() {
    let mut book: serde_json::Value =
        serde_json::from_str(include_str!("fixtures/printing.json")).unwrap();
    let drawing = &mut book["sheets"][0]["insert"]["drawings"][0];
    drawing["details"] = serde_json::json!({"name":"Brand mark","altTitle":"Logo","crop":[2.,5.,0.,10.],"border":"#4472c4","shadow":true});
    let expected = drawing["details"].clone();
    let after = exported_sheet(&book.to_string());
    assert_eq!(
        after["sheets"][0]["insert"]["drawings"][0]["details"],
        expected
    );
    let mut charts: serde_json::Value =
        serde_json::from_str(include_str!("fixtures/objects.json")).unwrap();
    charts["sheets"][0]["charts"][0]["spec"]["appearance"] =
        serde_json::json!({"dataTable":true,"titlePosition":"overlay"});
    charts["sheets"][0]["charts"][0]["spec"]["title"] = serde_json::json!("Sales");
    charts["sheets"][0]["charts"][0]["spec"]["horizontalAxis"] = serde_json::json!({"hidden":true});
    let after = exported_sheet(&charts.to_string());
    assert_eq!(
        after["sheets"][0]["charts"][0]["spec"]["horizontalAxis"]["hidden"],
        true
    );
    assert_eq!(
        after["sheets"][0]["charts"][0]["spec"]["insertOptions"]["overlayTitle"],
        true
    );
    assert_eq!(
        after["sheets"][0]["charts"][0]["spec"]["insertOptions"]["dataTable"],
        true
    );
}

// SHEETS-PROTECT-001. Defaults and polarity from independently authored SpreadsheetML.
#[test]
fn reads_excel_sheet_restrictions_and_legacy_edit_range() {
    use usual_sheets::AllowedAction;
    let bytes = fixture(
        r#"<sheetData/><sheetProtection sheet="1" objects="1" scenarios="1" selectLockedCells="1" formatRows="0"/><protectedRanges><protectedRange name="Input" sqref="B2:C4" password="83AF"/></protectedRanges>"#,
        &[],
        "",
    );
    let (mut book, omitted) = xlsx::read(&bytes).unwrap();
    assert!(omitted.is_empty());
    let sheet = book.sheets().remove(0);
    let policy = sheet.protection.unwrap();
    assert_eq!(
        policy.allowed,
        [
            AllowedAction::SelectUnlockedCells,
            AllowedAction::FormatRows
        ]
    );
    let range = usual_sheets::parse_range("B2:C4").unwrap();
    assert!(!book.editable_range(&sheet.id, range).unwrap());
    book.access_protection(&sheet.id, Some("Input"), "password", false)
        .unwrap();
    assert!(book.editable_range(&sheet.id, range).unwrap());
}

// SHEETS-XLSX-003, SHEETS-XLSX-004
#[test]
fn conditional_data_bar_extensions_and_rule_priority_round_trip() {
    let xml = r#"<sheetData><row r="1"><c r="A1"><v>-10</v></c></row><row r="2"><c r="A2"><v>20</v></c></row></sheetData>
      <conditionalFormatting sqref="A1:A2"><cfRule type="top10" rank="1" priority="3"/></conditionalFormatting>
      <conditionalFormatting sqref="A1:A2"><cfRule type="dataBar" priority="2"><dataBar showValue="0"><cfvo type="min"/><cfvo type="max"/><color rgb="FF0044CC"/></dataBar></cfRule></conditionalFormatting>
      <conditionalFormatting sqref="A1:A2"><cfRule type="dataBar" priority="1"><dataBar><cfvo type="min"/><cfvo type="max"/><color rgb="FF0066DD"/></dataBar>
        <extLst><ext uri="{B025F937-C7B1-47D3-B67F-A62EFF666E3E}"><x14:id xmlns:x14="http://schemas.microsoft.com/office/spreadsheetml/2009/9/main">{A0100000-0000-0000-0000-000000000001}</x14:id></ext></extLst>
      </cfRule></conditionalFormatting>
      <extLst><ext uri="{78C0D931-6437-407D-A8EE-F0AAD7539E65}"><x14:conditionalFormattings xmlns:x14="http://schemas.microsoft.com/office/spreadsheetml/2009/9/main" xmlns:xm="http://schemas.microsoft.com/office/excel/2006/main">
        <x14:conditionalFormatting><x14:cfRule type="dataBar" id="{A0100000-0000-0000-0000-000000000001}"><x14:dataBar gradient="0"><x14:cfvo type="autoMin"/><x14:cfvo type="autoMax"/><x14:negativeFillColor rgb="FFC02030"/></x14:dataBar></x14:cfRule><xm:sqref>A1:A2</xm:sqref></x14:conditionalFormatting>
      </x14:conditionalFormattings></ext></extLst>"#;
    let (book, omissions) = xlsx::read(&fixture(xml, &[], "")).unwrap();
    assert!(omissions.is_empty(), "{omissions:?}");
    let (bytes, omissions) = xlsx::write(&book).unwrap();
    assert!(omissions.is_empty(), "{omissions:?}");
    let (reopened, omissions) = xlsx::read(&bytes).unwrap();
    assert!(omissions.is_empty(), "{omissions:?}");
    for workbook in [&book, &reopened] {
        let sheet = &workbook.sheets()[0].id;
        let rules = workbook.conditional_rules(sheet).unwrap();
        assert!(
            matches!(&rules[0].effect, usual_sheets::ConditionalEffect::DataBar {
            gradient: false, min: None, max: None, negative_color: Some(color), ..
        } if color == "#c02030")
        );
        assert!(matches!(
            &rules[1].effect,
            usual_sheets::ConditionalEffect::DataBar {
                gradient: true,
                bar_only: true,
                ..
            }
        ));
        assert!(matches!(
            &rules[2].effect,
            usual_sheets::ConditionalEffect::Rank { .. }
        ));
    }
}

// SHEETS-XLSX-003, SHEETS-XLSX-004
#[test]
fn conditional_cell_outline_round_trips_as_differential_format() {
    use usual_sheets::{
        Border, BorderStyle, ConditionalEffect, ConditionalRule, FormatPatch, Op,
        ValidationOperator,
    };
    let (mut book, _) = xlsx::read(&fixture("<sheetData/>", &[], "")).unwrap();
    let border = Border {
        style: BorderStyle::Dashed,
        color: "#9c0006".into(),
    };
    book.apply(Op::SetConditionalRule {
        sheet: book.sheets()[0].id.clone(),
        rule: ConditionalRule {
            id: "outline".into(),
            ranges: vec![usual_sheets::parse_range("A1:A3").unwrap()],
            anchor: None,
            stop_if_true: true,
            border: Some(border.clone()),
            effect: ConditionalEffect::CellValue {
                operator: ValidationOperator::Greater,
                formulas: vec!["=0".into()],
                format: FormatPatch::default(),
            },
        },
    })
    .unwrap();
    let (bytes, omissions) = xlsx::write(&book).unwrap();
    assert!(omissions.is_empty());
    let (again, omissions) = xlsx::read(&bytes).unwrap();
    assert!(omissions.is_empty());
    let rules = again.conditional_rules(&again.sheets()[0].id).unwrap();
    assert_eq!(rules[0].border.as_ref(), Some(&border));
    assert!(rules[0].stop_if_true);
}

// SHEETS-XLSX-002. Calc can assign a custom ID to the built-in General format.
#[test]
fn libreoffice_general_styles_do_not_expand_blank_columns() {
    let styles = format!(
        r#"<styleSheet xmlns="{NS}"><numFmts><numFmt numFmtId="164" formatCode="General"/></numFmts><cellXfs><xf numFmtId="164" applyAlignment="false"><alignment vertical="bottom" wrapText="false" indent="0" textRotation="0"/></xf><xf numFmtId="2"/></cellXfs></styleSheet>"#
    );
    let bytes = fixture(
        r#"<cols><col min="1" max="1" width="20" style="0"/></cols><sheetData><row r="1"><c r="A1" s="1"><v>2</v></c></row><row r="2"><c r="A2" s="0"><v>3</v></c></row></sheetData>"#,
        &[("xl/styles.xml", &styles)],
        &format!(r#"<Relationship Id="style" Type="{REL}/styles" Target="styles.xml"/>"#),
    );
    let (book, _) = xlsx::read(&bytes).unwrap();
    assert!(
        book.format("sheet-1", 100_000, 0)
            .unwrap()
            .number_format
            .is_none()
    );
    assert_eq!(book.cell("sheet-1", 0, 0).unwrap().unwrap().display, "2.00");
    let (exported, _) = xlsx::write(&book).unwrap();
    assert!(exported.len() < 20_000);
    assert_eq!(
        book.formats("sheet-1").unwrap(),
        xlsx::read(&exported).unwrap().0.formats("sheet-1").unwrap()
    );
}

// SHEETS-XLSX-002. The wizard templates repeat the same blank-cell style down thousands of rows.
#[test]
fn libreoffice_repeated_cell_styles_form_rectangles() {
    let styles = format!(
        r#"<styleSheet xmlns="{NS}"><fonts><font/><font><b/></font></fonts><cellXfs><xf/><xf fontId="1"/></cellXfs></styleSheet>"#
    );
    let mut data = String::from("<sheetData>");
    for row in 1..=40 {
        write!(data, r#"<row r="{row}"><c r="A{row}" s="1"/><c r="B{row}" s="1"/><c r="D{row}" s="1"/></row>"#).unwrap();
    }
    data.push_str("</sheetData>");
    let bytes = fixture(
        &data,
        &[("xl/styles.xml", &styles)],
        &format!(r#"<Relationship Id="style" Type="{REL}/styles" Target="styles.xml"/>"#),
    );
    let (book, _) = xlsx::read(&bytes).unwrap();
    let native: serde_json::Value =
        serde_json::from_str(&usual_sheets::file::to_json(&book)).unwrap();
    assert_eq!(native["sheets"][0]["formats"].as_array().unwrap().len(), 2);
    assert_eq!(book.format("sheet-1", 39, 1).unwrap().bold, Some(true));
    assert_eq!(book.format("sheet-1", 39, 2).unwrap().bold, None);
    assert_eq!(book.format("sheet-1", 39, 3).unwrap().bold, Some(true));
}

// SHEETS-XLSX-002. Defaults describe cells well outside the populated range too.
#[test]
fn worksheet_dimension_defaults_reopen_without_explicit_rows() {
    let bytes = fixture(
        r#"<sheetFormatPr defaultRowHeight="18" defaultColWidth="10"/><cols><col min="2" max="2" width="12" hidden="1"/></cols><sheetData><row r="3" ht="30"><c r="A3"><v>1</v></c></row></sheetData>"#,
        &[],
        "",
    );
    let (book, _) = xlsx::read(&bytes).unwrap();
    let layout = book.layout("sheet-1").unwrap();
    assert_eq!(layout.rows.last().unwrap().height, Some(24));
    assert_eq!(layout.rows.last().unwrap().end, Some(1_048_575));
    assert_eq!(layout.columns.last().unwrap().width, Some(70));
    assert_eq!(layout.columns.last().unwrap().end, Some(16_383));
    let (exported, _) = xlsx::write(&book).unwrap();
    assert!(exported.len() < 20_000);
    assert_eq!(
        xlsx::read(&exported).unwrap().0.layout("sheet-1").unwrap(),
        layout,
    );
}

// SHEETS-XLSX-003. Calc keeps the worksheet's typed header and a separate structured-reference name.
#[test]
fn table_import_keeps_numeric_header_cell_and_structured_name() {
    let table = format!(
        r#"<table xmlns="{NS}" id="1" name="Orders" displayName="Orders" ref="A1:A2"><tableColumns count="1"><tableColumn id="1" name="Amount"/></tableColumns></table>"#
    );
    let bytes = fixture(
        r#"<sheetData><row r="1"><c r="A1"><v>17</v></c></row><row r="2"><c r="A2"><v>8</v></c></row><row r="3"><c r="A3"><f>SUM(Orders[Amount])</f><v>8</v></c></row></sheetData><tableParts count="1"><tablePart r:id="tbl"/></tableParts>"#,
        &[
            ("xl/tables/orders.xml", &table),
            (
                "xl/worksheets/_rels/data.xml.rels",
                &format!(
                    r#"<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="tbl" Type="{REL}/table" Target="../tables/orders.xml"/></Relationships>"#
                ),
            ),
        ],
        "",
    );
    let (book, _) = xlsx::read(&bytes).unwrap();
    let native = usual_sheets::file::to_json(&book);
    for checked in [
        book.clone(),
        usual_sheets::file::from_json(&native).unwrap(),
        xlsx::read(&xlsx::write(&book).unwrap().0).unwrap().0,
    ] {
        assert_eq!(
            checked.cell("sheet-1", 0, 0).unwrap().unwrap().value,
            Value::Number(17.)
        );
        assert_eq!(
            checked.tables("sheet-1").unwrap()[0].columns[0].name,
            "Amount"
        );
        assert_eq!(
            checked.cell("sheet-1", 2, 0).unwrap().unwrap().value,
            Value::Number(8.)
        );
    }
}

// SHEETS-XLSX-002. An explicit XF replaces the column default on that cell.
#[test]
fn column_default_with_cell_exceptions_stays_compact() {
    let styles = format!(
        r#"<styleSheet xmlns="{NS}"><fonts><font/><font><b/></font></fonts><cellXfs><xf/><xf fontId="1"/><xf numFmtId="2"/></cellXfs></styleSheet>"#
    );
    let bytes = fixture(
        r#"<cols><col min="1" max="1" width="20" style="1"/></cols><sheetData><row r="1"><c r="A1" s="0"><v>4</v></c></row><row r="2"><c r="A2" s="2"><v>5</v></c></row><row r="3"><c r="A3"><v>6</v></c></row></sheetData>"#,
        &[("xl/styles.xml", &styles)],
        &format!(r#"<Relationship Id="style" Type="{REL}/styles" Target="styles.xml"/>"#),
    );
    let (book, _) = xlsx::read(&bytes).unwrap();
    for row in [0, 1] {
        assert_eq!(book.format("sheet-1", row, 0).unwrap().bold, None);
    }
    assert_eq!(book.format("sheet-1", 2, 0).unwrap().bold, Some(true));
    let (exported, _) = xlsx::write(&book).unwrap();
    assert!(exported.len() < 20_000);
    assert_eq!(
        xlsx::read(&exported)
            .unwrap()
            .0
            .format_regions("sheet-1")
            .unwrap(),
        book.format_regions("sheet-1").unwrap(),
    );
}

// SHEETS-XLSX-003. Excel charts often carry a zero transform extent in a two-cell anchor.
#[test]
fn two_cell_chart_uses_actual_visible_sheet_dimensions() {
    let rels = |entries: &str| {
        format!(
            r#"<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">{entries}</Relationships>"#
        )
    };
    let drawing = format!(
        r#"<xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:r="{REL}"><xdr:twoCellAnchor><xdr:from><xdr:col>0</xdr:col><xdr:row>0</xdr:row></xdr:from><xdr:to><xdr:col>3</xdr:col><xdr:row>4</xdr:row></xdr:to><xdr:graphicFrame><xdr:xfrm><a:ext cx="0" cy="0"/></xdr:xfrm><a:graphic><a:graphicData><c:chart r:id="chart"/></a:graphicData></a:graphic></xdr:graphicFrame></xdr:twoCellAnchor></xdr:wsDr>"#
    );
    let chart = r#"<c:chartSpace xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart"><c:chart><c:plotArea><c:barChart><c:barDir val="col"/><c:ser><c:val><c:numRef><c:f>'Sales &amp; Tax'!$A$1:$A$2</c:f></c:numRef></c:val></c:ser></c:barChart></c:plotArea></c:chart></c:chartSpace>"#;
    let bytes = fixture(
        r#"<cols><col min="1" max="1" width="20"/><col min="2" max="2" hidden="1"/></cols><sheetData><row r="1" ht="30"><c r="A1"><v>6</v></c></row><row r="2" hidden="1"><c r="A2"><v>7</v></c></row></sheetData><drawing r:id="draw"/>"#,
        &[
            ("xl/drawings/drawing1.xml", &drawing),
            ("xl/charts/chart1.xml", chart),
            (
                "xl/worksheets/_rels/data.xml.rels",
                &rels(&format!(
                    r#"<Relationship Id="draw" Type="{REL}/drawing" Target="../drawings/drawing1.xml"/>"#
                )),
            ),
            (
                "xl/drawings/_rels/drawing1.xml.rels",
                &rels(&format!(
                    r#"<Relationship Id="chart" Type="{REL}/chart" Target="../charts/chart1.xml"/>"#
                )),
            ),
        ],
        "",
    );
    let (book, _) = xlsx::read(&bytes).unwrap();
    let charts = book.charts("sheet-1").unwrap();
    assert_eq!((charts[0].width, charts[0].height), (204, 80));
    assert_eq!(
        xlsx::read(&xlsx::write(&book).unwrap().0)
            .unwrap()
            .0
            .charts("sheet-1")
            .unwrap(),
        charts,
    );
}

// SHEETS-XLSX-003. A note's author is in the legacy comments part, separate from its text.
#[test]
fn notes_keep_author_names_and_text() {
    let comments = format!(
        r#"<comments xmlns="{NS}"><authors><author>River</author><author>Sky</author></authors><commentList><comment ref="B1" authorId="1"><text><t>First&#10;second</t></text></comment><comment ref="C1" authorId="0"><text><t>Other</t></text></comment></commentList></comments>"#
    );
    let rels = format!(
        r#"<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="note" Type="{REL}/comments" Target="../comments.xml"/></Relationships>"#
    );
    let bytes = fixture(
        "<sheetData/>",
        &[
            ("xl/comments.xml", &comments),
            ("xl/worksheets/_rels/data.xml.rels", &rels),
        ],
        "",
    );
    let (book, _) = xlsx::read(&bytes).unwrap();
    let notes = book.notes("sheet-1").unwrap();
    assert_eq!(notes[0].author.as_deref(), Some("Sky"));
    assert_eq!(notes[0].text, "First\nsecond");
    assert_eq!(notes[1].author.as_deref(), Some("River"));
    let native = usual_sheets::file::from_json(&usual_sheets::file::to_json(&book)).unwrap();
    let (again, _) = xlsx::read(&xlsx::write(&native).unwrap().0).unwrap();
    assert_eq!(again.notes("sheet-1").unwrap(), notes);
}

// SHEETS-XLSX-002. A producer may use a font other than Calibri 11 at index zero.
#[test]
fn populated_cells_keep_the_source_default_font() {
    let styles = format!(
        r#"<styleSheet xmlns="{NS}"><fonts><font><name val="Arial"/><sz val="10"/></font></fonts><cellXfs><xf fontId="0"/><xf fontId="0" numFmtId="2"/></cellXfs></styleSheet>"#
    );
    let bytes = fixture(
        r#"<cols><col min="1" max="1" style="0"/></cols><sheetData><row r="1"><c r="A1" s="0"><v>1</v></c><c r="B1" s="1"><v>2</v></c></row></sheetData>"#,
        &[("xl/styles.xml", &styles)],
        &format!(r#"<Relationship Id="style" Type="{REL}/styles" Target="styles.xml"/>"#),
    );
    let (book, _) = xlsx::read(&bytes).unwrap();
    let native = usual_sheets::file::to_json(&book);
    let restored = usual_sheets::file::from_json(&native).unwrap();
    let (bytes, _) = xlsx::write(&restored).unwrap();
    let archive = usual_ooxml::zip::Archive::new(&bytes).unwrap();
    let styles = archive.read("xl/styles.xml").unwrap().unwrap();
    let styles = std::str::from_utf8(&styles).unwrap();
    assert!(styles.contains(r#"<fonts count="3"><font><name val="Arial"/><sz val="10"/></font>"#));
    let mut changed = book.clone();
    let blank = usual_sheets::file::to_json(&usual_sheets::Workbook::new());
    let reverse = changed
        .apply_with_reverse(usual_sheets::Op::ReplaceWorkbook { file: blank })
        .unwrap()
        .reverse;
    for op in reverse {
        changed.apply(op).unwrap();
    }
    assert_eq!(usual_sheets::file::to_json(&changed), native);
    assert!(bytes.len() < 20_000);
    for checked in [book, xlsx::read(&bytes).unwrap().0] {
        for col in 0..=1 {
            let format = checked.format("sheet-1", 0, col).unwrap();
            assert_eq!(format.font_family.as_deref(), Some("Arial"));
            assert_eq!(format.font_size, Some(10.));
        }
    }
}

// SHEETS-XLSX-002, SHEETS-PROTECT-001. The cell XF can take alignment from its named style
// while controlling whether the cell is locked.
#[test]
fn cell_inherits_alignment_and_keeps_its_protection_override() {
    let styles = format!(
        r#"<styleSheet xmlns="{NS}"><cellStyleXfs><xf/><xf><alignment horizontal="right" vertical="center" wrapText="1"/></xf></cellStyleXfs><cellXfs><xf xfId="1" applyAlignment="0" applyProtection="1"><alignment horizontal="left"/><protection locked="0"/></xf><xf/></cellXfs></styleSheet>"#
    );
    let bytes = fixture(
        r#"<cols><col min="2" max="2" style="0"/></cols><sheetData><row r="1"><c r="A1" s="0"><v>5</v></c><c r="B1" s="1"><v>6</v></c></row></sheetData><sheetProtection sheet="1"/>"#,
        &[("xl/styles.xml", &styles)],
        &format!(r#"<Relationship Id="style" Type="{REL}/styles" Target="styles.xml"/>"#),
    );
    let (book, _) = xlsx::read(&bytes).unwrap();
    let format = book.format("sheet-1", 0, 0).unwrap();
    assert_eq!(
        format.horizontal_align,
        Some(usual_sheets::HorizontalAlign::Right)
    );
    assert_eq!(
        format.vertical_align,
        Some(usual_sheets::VerticalAlign::Middle)
    );
    assert_eq!(format.wrap, Some(usual_sheets::Wrap::Wrap));
    assert_eq!(format.locked, Some(false));
    let (again, _) = xlsx::read(&xlsx::write(&book).unwrap().0).unwrap();
    assert_eq!(again.format("sheet-1", 0, 0).unwrap(), format);
    assert!(again.sheets()[0].protection.as_ref().unwrap().enabled);
    for (address, editable) in [("A1", true), ("B1", false), ("B2", true)] {
        let range = usual_sheets::parse_range(address).unwrap();
        assert_eq!(again.editable_range("sheet-1", range).unwrap(), editable);
    }
}

// SHEETS-XLSX-002. Hairlines and dotted outlines are distinct Excel stroke styles.
#[test]
fn hairline_border_reopens_as_hairline() {
    let styles = format!(
        r#"<styleSheet xmlns="{NS}"><borders><border/><border><bottom style="hair"><color rgb="FF123456"/></bottom></border></borders><cellXfs><xf/><xf borderId="1"/></cellXfs></styleSheet>"#
    );
    let bytes = fixture(
        r#"<sheetData><row r="1"><c r="A1" s="1"><v>5</v></c></row></sheetData>"#,
        &[("xl/styles.xml", &styles)],
        &format!(r#"<Relationship Id="style" Type="{REL}/styles" Target="styles.xml"/>"#),
    );
    let (book, _) = xlsx::read(&bytes).unwrap();
    let borders = book.borders("sheet-1").unwrap();
    assert_eq!(
        borders.horizontal[0].border.style,
        usual_sheets::BorderStyle::Hairline
    );
    assert_eq!(
        xlsx::read(&xlsx::write(&book).unwrap().0)
            .unwrap()
            .0
            .borders("sheet-1")
            .unwrap(),
        borders,
    );
}

// SHEETS-XLSX-002. Calc lets stored row heights adapt to the source font and rotation.
#[test]
fn automatic_row_height_survives_native_and_excel_reopen() {
    let bytes = fixture(
        r#"<sheetData><row r="1" ht="28" customHeight="false"><c r="A1"><v>9</v></c></row></sheetData>"#,
        &[],
        "",
    );
    let (book, _) = xlsx::read(&bytes).unwrap();
    let layout = book.layout("sheet-1").unwrap();
    assert_eq!(layout.rows[0].automatic, Some(true));
    let native = usual_sheets::file::from_json(&usual_sheets::file::to_json(&book)).unwrap();
    let (again, _) = xlsx::read(&xlsx::write(&native).unwrap().0).unwrap();
    assert_eq!(again.layout("sheet-1").unwrap(), layout);
}

// SHEETS-XLSX-002. The Diner template uses a font family class and an outlined title.
#[test]
fn outlined_and_shadowed_fonts_keep_their_family_class() {
    let styles = format!(
        r#"<styleSheet xmlns="{NS}"><fonts><font/><font><name val="URW Chancery L"/><sz val="32"/><family val="0"/><outline val="true"/><shadow val="true"/></font></fonts><cellXfs><xf/><xf fontId="1"/></cellXfs></styleSheet>"#
    );
    let bytes = fixture(
        r#"<sheetData><row r="1"><c r="A1" s="1" t="inlineStr"><is><t>Diner</t></is></c></row></sheetData>"#,
        &[("xl/styles.xml", &styles)],
        &format!(r#"<Relationship Id="style" Type="{REL}/styles" Target="styles.xml"/>"#),
    );
    let (book, _) = xlsx::read(&bytes).unwrap();
    let format = book.format("sheet-1", 0, 0).unwrap();
    assert_eq!(format.font_family_class, Some(0));
    assert_eq!(format.font_outline, Some(true));
    assert_eq!(format.font_shadow, Some(true));
    assert_eq!(
        xlsx::read(&xlsx::write(&book).unwrap().0)
            .unwrap()
            .0
            .format("sheet-1", 0, 0)
            .unwrap(),
        format,
    );
}

// SHEETS-FORMULA-016
#[test]
fn lambda_parameters_and_new_function_names_survive_excel_interchange() {
    let expression = "_xlfn.LAMBDA(_xlpm.v,_xlfn.STDEV.S(_xlpm.v,3))(1)";
    let xml =
        format!("<sheetData><row r=\"1\"><c r=\"A1\"><f>{expression}</f></c></row></sheetData>");
    let (book, _) = xlsx::read(&fixture(&xml, &[], "")).unwrap();
    let value = book
        .cell(&book.sheets()[0].id, 0, 0)
        .unwrap()
        .unwrap()
        .value;
    assert_eq!(value, Value::Number(2.0_f64.sqrt()));
    let (bytes, _) = xlsx::write(&book).unwrap();
    let archive = usual_ooxml::zip::Archive::new(&bytes).unwrap();
    let xml =
        String::from_utf8(archive.read("xl/worksheets/sheet1.xml").unwrap().unwrap()).unwrap();
    assert!(xml.contains(expression), "{xml}");
}

fn styled(styles: &str, sheet: &str) -> Vec<u8> {
    let styles = format!(r#"<styleSheet xmlns="{NS}">{styles}</styleSheet>"#);
    fixture(
        sheet,
        &[("xl/styles.xml", &styles)],
        &format!(r#"<Relationship Id="style" Type="{REL}/styles" Target="styles.xml"/>"#),
    )
}

// SHEETS-XLSX-006
#[test]
fn pattern_and_gradient_fills_reopen() {
    use usual_sheets::{GradientKind, PatternStyle};
    let fills = r#"<fills count="6"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="darkTrellis"><fgColor rgb="FF4472C4"/><bgColor rgb="FFFFFFFF"/></patternFill></fill><fill><patternFill patternType="gray0625"><fgColor rgb="FFC00000"/></patternFill></fill><fill><gradientFill degree="90"><stop position="0"><color rgb="FFFFC000"/></stop><stop position="1"><color rgb="FFC00000"/></stop></gradientFill></fill><fill><gradientFill type="path" left="0.5" right="0.5" top="0.5" bottom="0.5"><stop position="0"><color rgb="FFFFFFFF"/></stop><stop position="1"><color rgb="FF4472C4"/></stop></gradientFill></fill></fills>"#;
    let xfs = r#"<cellXfs><xf/><xf fillId="1"/><xf fillId="2"/><xf fillId="3"/><xf fillId="4"/><xf fillId="5"/></cellXfs>"#;
    let bytes = styled(
        &format!("<fonts><font/></fonts>{fills}<borders><border/></borders>{xfs}"),
        r#"<sheetData><row r="1"><c r="A1" s="1"/><c r="B1" s="2"/><c r="C1" s="3"/><c r="D1" s="4"/><c r="E1" s="5"/></row></sheetData>"#,
    );
    let (book, omitted) = xlsx::read(&bytes).unwrap();
    assert!(omitted.is_empty(), "{omitted:?}");
    let (again, omitted) = xlsx::read(&xlsx::write(&book).unwrap().0).unwrap();
    assert!(omitted.is_empty(), "{omitted:?}");
    for book in [&book, &again] {
        let at = |col| book.format("sheet-1", 0, col).unwrap();
        // The reserved gray125 that a cell refers to shows no fill.
        assert!(at(0).fill_pattern.is_none() && at(0).fill_color.is_none());
        let trellis = at(1);
        let pattern = trellis.fill_pattern.unwrap();
        assert_eq!(pattern.style, PatternStyle::DarkTrellis);
        assert_eq!(pattern.color, "#4472c4");
        assert_eq!(trellis.fill_color.as_deref(), Some("#ffffff"));
        assert_eq!(at(2).fill_pattern.unwrap().style, PatternStyle::Gray0625);
        let linear = at(3).fill_gradient.unwrap();
        assert_eq!(linear.kind, GradientKind::Linear);
        assert!((linear.degree - 90.0).abs() < f64::EPSILON);
        assert_eq!(linear.stops[0].color, "#ffc000");
        assert!((linear.stops[1].position - 1.0).abs() < f64::EPSILON);
        let path = at(4).fill_gradient.unwrap();
        assert_eq!(path.kind, GradientKind::Path);
        assert!((path.left - 0.5).abs() < f64::EPSILON && (path.bottom - 0.5).abs() < f64::EPSILON);
    }
    assert_eq!(
        usual_sheets::file::to_json(&book),
        usual_sheets::file::to_json(&again)
    );
}

// SHEETS-XLSX-006
#[test]
fn a_fill_colour_alone_replaces_a_pattern() {
    use usual_sheets::{FillPattern, FormatPatch, Op, PatternStyle, Range, Workbook};
    let mut book = Workbook::new();
    let range = Range {
        start_row: 0,
        end_row: 0,
        start_col: 0,
        end_col: 0,
    };
    let set = |format: FormatPatch| Op::SetFormat {
        sheet: "sheet-1".into(),
        range,
        format,
    };
    book.apply(set(FormatPatch {
        fill_pattern: usual_sheets::Change::Set(FillPattern {
            style: PatternStyle::LightGrid,
            color: "#FF0000".into(),
        }),
        ..FormatPatch::default()
    }))
    .unwrap();
    assert_eq!(
        book.format("sheet-1", 0, 0)
            .unwrap()
            .fill_pattern
            .unwrap()
            .color,
        "#ff0000"
    );
    book.apply(set(FormatPatch {
        fill_color: usual_sheets::Change::Set("#00ff00".into()),
        ..FormatPatch::default()
    }))
    .unwrap();
    let format = book.format("sheet-1", 0, 0).unwrap();
    assert!(format.fill_pattern.is_none());
    assert_eq!(format.fill_color.as_deref(), Some("#00ff00"));
}

// SHEETS-XLSX-006
#[test]
fn every_border_style_and_the_diagonals_reopen() {
    use usual_sheets::BorderStyle;
    let names = [
        ("hair", BorderStyle::Hairline),
        ("dotted", BorderStyle::Dotted),
        ("dashDotDot", BorderStyle::DashDotDot),
        ("dashDot", BorderStyle::DashDot),
        ("dashed", BorderStyle::Dashed),
        ("thin", BorderStyle::Solid),
        ("mediumDashDotDot", BorderStyle::MediumDashDotDot),
        ("slantDashDot", BorderStyle::SlantDashDot),
        ("mediumDashDot", BorderStyle::MediumDashDot),
        ("mediumDashed", BorderStyle::MediumDashed),
        ("medium", BorderStyle::SolidMedium),
        ("thick", BorderStyle::SolidThick),
        ("double", BorderStyle::Double),
    ];
    let mut borders = String::from("<border/>");
    let mut xfs = String::from("<xf/>");
    let mut cells = String::new();
    for (i, (name, _)) in names.iter().enumerate() {
        write!(
            borders,
            r#"<border><bottom style="{name}"><color rgb="FFC00000"/></bottom></border>"#
        )
        .unwrap();
        write!(xfs, r#"<xf borderId="{}"/>"#, i + 1).unwrap();
        write!(
            cells,
            r#"<c r="{}1" s="{}"/>"#,
            char::from(b'A' + u8::try_from(i).unwrap()),
            i + 1
        )
        .unwrap();
    }
    borders.push_str(r#"<border diagonalUp="1" diagonalDown="1"><left/><right/><top/><bottom/><diagonal style="mediumDashed"><color rgb="FF0070C0"/></diagonal></border>"#);
    write!(xfs, r#"<xf borderId="{}"/>"#, names.len() + 1).unwrap();
    write!(cells, r#"<c r="Z1" s="{}"/>"#, names.len() + 1).unwrap();
    let bytes = styled(
        &format!(
            "<fonts><font/></fonts><fills><fill/><fill/></fills><borders>{borders}</borders><cellXfs>{xfs}</cellXfs>"
        ),
        &format!(r#"<sheetData><row r="1">{cells}</row></sheetData>"#),
    );
    let (book, omitted) = xlsx::read(&bytes).unwrap();
    assert!(omitted.is_empty(), "{omitted:?}");
    let (again, _) = xlsx::read(&xlsx::write(&book).unwrap().0).unwrap();
    for book in [&book, &again] {
        let lines = book.borders("sheet-1").unwrap().horizontal;
        for (i, (name, style)) in names.iter().enumerate() {
            let line = lines
                .iter()
                .find(|edge| edge.row == 1 && edge.col == u32::try_from(i).unwrap())
                .unwrap_or_else(|| panic!("{name}"));
            assert_eq!(line.border.style, *style, "{name}");
            assert_eq!(line.border.color, "#c00000");
        }
        let format = book.format("sheet-1", 0, 25).unwrap();
        for diagonal in [format.diagonal_up, format.diagonal_down] {
            let diagonal = diagonal.unwrap();
            assert_eq!(diagonal.style, BorderStyle::MediumDashed);
            assert_eq!(diagonal.color, "#0070c0");
        }
    }
}

// SHEETS-XLSX-006: of two lines on the edge two cells share, the heavier one is drawn.
#[test]
fn adjacent_borders_keep_the_heavier_line() {
    let borders = r#"<borders><border/><border><right style="thick"/></border><border><left style="thin"><color rgb="FFFF0000"/></left></border><border><bottom style="hair"/></border><border><top style="double"><color rgb="FF00FF00"/></top></border></borders>"#;
    let bytes = styled(
        &format!(
            r#"<fonts><font/></fonts><fills><fill/><fill/></fills>{borders}<cellXfs><xf/><xf borderId="1"/><xf borderId="2"/><xf borderId="3"/><xf borderId="4"/></cellXfs>"#
        ),
        r#"<sheetData><row r="1"><c r="F1" s="1"/><c r="G1" s="2"/></row><row r="3"><c r="A3" s="3"/></row><row r="4"><c r="A4" s="4"/></row></sheetData>"#,
    );
    let (book, _) = xlsx::read(&bytes).unwrap();
    let lines = book.borders("sheet-1").unwrap();
    let between = lines
        .vertical
        .iter()
        .find(|edge| edge.row == 0 && edge.col == 6)
        .unwrap();
    assert_eq!(between.border.style, usual_sheets::BorderStyle::SolidThick);
    assert_eq!(between.border.color, "#000000");
    let under = lines
        .horizontal
        .iter()
        .find(|edge| edge.row == 3 && edge.col == 0)
        .unwrap();
    assert_eq!(under.border.style, usual_sheets::BorderStyle::Double);
}

// SHEETS-XLSX-006
#[test]
fn alignment_underlines_and_theme_reopen() {
    use usual_sheets::{HorizontalAlign, VerticalAlign, Wrap};
    let theme = r#"<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="Office"><a:themeElements><a:clrScheme name="Office"><a:dk1><a:sysClr val="windowText" lastClr="000000"/></a:dk1><a:lt1><a:sysClr val="window" lastClr="FFFFFF"/></a:lt1><a:dk2><a:srgbClr val="1F497D"/></a:dk2><a:lt2><a:srgbClr val="EEECE1"/></a:lt2><a:accent1><a:srgbClr val="4F81BD"/></a:accent1><a:accent2><a:srgbClr val="C0504D"/></a:accent2><a:accent3><a:srgbClr val="9BBB59"/></a:accent3><a:accent4><a:srgbClr val="8064A2"/></a:accent4><a:accent5><a:srgbClr val="4BACC6"/></a:accent5><a:accent6><a:srgbClr val="F79646"/></a:accent6><a:hlink><a:srgbClr val="0000FF"/></a:hlink><a:folHlink><a:srgbClr val="800080"/></a:folHlink></a:clrScheme></a:themeElements></a:theme>"#;
    let styles = format!(
        r#"<styleSheet xmlns="{NS}"><fonts><font/><font><u val="singleAccounting"/></font><font><u val="doubleAccounting"/></font></fonts><fills><fill/><fill/></fills><borders><border/></borders><cellXfs><xf/><xf><alignment horizontal="fill"/></xf><xf><alignment horizontal="distributed" vertical="justify"/></xf><xf><alignment vertical="distributed" shrinkToFit="1"/></xf><xf fontId="1"/><xf fontId="2"/></cellXfs></styleSheet>"#
    );
    let bytes = fixture(
        r#"<sheetData><row r="1"><c r="A1" s="1"/><c r="B1" s="2"/><c r="C1" s="3"/><c r="D1" s="4"/><c r="E1" s="5"/></row></sheetData>"#,
        &[("xl/styles.xml", &styles), ("xl/theme/theme1.xml", theme)],
        &format!(
            r#"<Relationship Id="style" Type="{REL}/styles" Target="styles.xml"/><Relationship Id="th" Type="{REL}/theme" Target="theme/theme1.xml"/>"#
        ),
    );
    let (book, omitted) = xlsx::read(&bytes).unwrap();
    assert!(omitted.is_empty(), "{omitted:?}");
    let theme = book.theme().unwrap();
    assert_eq!(theme.len(), 12);
    assert_eq!(theme[4], "#4f81bd");
    assert_eq!(theme[9], "#f79646");
    let native = usual_sheets::file::to_json(&book);
    assert_eq!(
        usual_sheets::file::from_json(&native).unwrap().theme(),
        Some(theme)
    );
    let (again, _) = xlsx::read(&xlsx::write(&book).unwrap().0).unwrap();
    for book in [&book, &again] {
        let at = |col| book.format("sheet-1", 0, col).unwrap();
        assert_eq!(at(0).horizontal_align, Some(HorizontalAlign::Fill));
        assert_eq!(at(1).horizontal_align, Some(HorizontalAlign::Distributed));
        assert_eq!(at(1).vertical_align, Some(VerticalAlign::Justify));
        assert_eq!(at(2).vertical_align, Some(VerticalAlign::Distributed));
        assert_eq!(at(2).wrap, Some(Wrap::Shrink));
        assert_eq!(
            (at(3).underline, at(3).accounting_underline),
            (Some(true), Some(true))
        );
        assert_eq!(
            (at(4).double_underline, at(4).accounting_underline),
            (Some(true), Some(true))
        );
    }
}

// SHEETS-XLSX-006: a data bar without Excel 2010's settings is Excel 2007's.
#[test]
fn a_data_bar_without_extensions_runs_from_the_lowest_value() {
    let mut cells = String::new();
    for (row, n) in [-12, -1, 3, 66].iter().enumerate() {
        write!(
            cells,
            r#"<row r="{}"><c r="A{}"><v>{n}</v></c></row>"#,
            row + 1,
            row + 1
        )
        .unwrap();
    }
    let xml = format!(
        r#"<sheetData>{cells}</sheetData><conditionalFormatting sqref="A1:A4"><cfRule type="dataBar" priority="1"><dataBar><cfvo type="min"/><cfvo type="max"/><color rgb="FF63C384"/></dataBar></cfRule></conditionalFormatting>"#
    );
    let (book, _) = xlsx::read(&fixture(&xml, &[], "")).unwrap();
    let (again, _) = xlsx::read(&xlsx::write(&book).unwrap().0).unwrap();
    for book in [&book, &again] {
        let bars = book
            .conditional_formats(
                "sheet-1",
                usual_sheets::Range {
                    start_row: 0,
                    end_row: 3,
                    start_col: 0,
                    end_col: 0,
                },
            )
            .unwrap();
        let bar = |i: usize| bars[i].data_bar.clone().unwrap();
        // No axis and no red: the lowest value has the shortest bar, a tenth of the cell.
        assert!(bars.iter().all(|f| {
            let bar = f.data_bar.as_ref().unwrap();
            bar.axis == 0.0 && bar.color == "#63c384" && bar.legacy
        }));
        assert!((bar(0).fraction - 0.1).abs() < 1e-9);
        assert!((bar(3).fraction - 0.9).abs() < 1e-9);
        assert!((bar(1).fraction - (0.1 + 0.8 * 11.0 / 78.0)).abs() < 1e-9);
    }
}

// SHEETS-XLSX-006: the Normal style's black is not the cell's own colour, so a dark table
// style's white text shows on cells that use it.
#[test]
fn the_default_fonts_black_is_no_cell_colour() {
    let styles = r#"<fonts><font><sz val="11"/><color theme="1"/><name val="Calibri"/></font></fonts><fills><fill/><fill/></fills><borders><border/></borders><numFmts><numFmt numFmtId="164" formatCode="&quot;$&quot;#,##0.00"/></numFmts><cellXfs><xf/><xf numFmtId="164" applyNumberFormat="1"/></cellXfs>"#;
    let (book, _) = xlsx::read(&styled(
        styles,
        r#"<sheetData><row r="1"><c r="A1" s="1"><v>1.5</v></c></row></sheetData>"#,
    ))
    .unwrap();
    let format = book.format("sheet-1", 0, 0).unwrap();
    assert!(format.number_format.is_some());
    assert_eq!(format.text_color, None);
}

// SHEETS-XLSX-006. Column widths count digits of the Normal style's font.
#[test]
fn column_widths_count_digits_of_the_normal_font() {
    let styles = r#"<fonts><font><sz val="10"/><name val="Courier New"/></font></fonts><fills><fill/><fill/></fills><borders><border/></borders><cellXfs><xf/></cellXfs>"#;
    let (book, _) = xlsx::read(&styled(
        styles,
        r#"<cols><col min="1" max="1" width="14.25" customWidth="1"/></cols><sheetData/>"#,
    ))
    .unwrap();
    let layout = book.layout("sheet-1").unwrap();
    // 14.25 digits of 8 pixels; the other columns are eight digits and padding, rounded up.
    assert_eq!(layout.columns[0].width, Some(114));
    assert_eq!(layout.columns.last().unwrap().width, Some(72));
    // Written again with a Calibri Normal style, the column keeps its pixels.
    let (again, _) = xlsx::read(&xlsx::write(&book).unwrap().0).unwrap();
    assert_eq!(again.layout("sheet-1").unwrap().columns[0].width, Some(114));
}
