# Preset geometry data

From ECMA-376 Part 1, 5th edition (December 2016), `OfficeOpenXML-DrawingMLGeometries.zip`,
published at https://ecma-international.org/publications-and-standards/standards/ecma-376/.
The files are copied unchanged.

- `presetShapeDefinitions.xml`: the 187 preset shapes (`a:prstGeom`).
- `presetTextWarpDefinitions.xml`: the preset text warps (`a:prstTxWarp`).

`supplement.xml` is ours: the 5th edition's file has `upDownArrow` twice and no `upArrow`, so
`upArrow` is defined there as the standard's `downArrow` mirrored top to bottom. `build.rs`
adds it, strips white space and deflates both files for the engine.
