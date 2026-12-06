"""Generate native benchmark snapshots without holding the dense grid in Python objects."""
import argparse
import json
from pathlib import Path


def area(r, c, end_r, end_c):
    return dict(startRow=r, startCol=c, endRow=end_r, endCol=end_c)


def sheet(i):
    return dict(
        id=f"sheet-{i}",
        name=f"Sheet{i}",
        hidden=False,
        color=None,
        layout=dict(
            rowCount=1048576,
            columnCount=16384,
            columns=[],
            rows=[],
            frozenRows=0,
            frozenColumns=0,
        ),
        cells=[],
        formats=[],
        horizontal=[],
        vertical=[],
        merges=[],
        links=[],
        comments=[],
        filter=None,
        tables=[],
        charts=[],
    )


def decorate(sheets, rows):
    grid = sheets[0]
    grid["formats"] = [
        dict(
            range=area(1, c, rows - 1, c),
            value=dict(numberFormat=dict(kind="custom", pattern=p)),
        )
        for c, p in [(2, "yyyy-mm-dd"), (3, "$#,##0.00")]
    ]
    grid["conditionalRules"] = [
        dict(
            id=f"rule{i}",
            ranges=[area(i * 10, 1, i * 10 + 9, 1)],
            effect=dict(type="dataBar", color="#112233"),
        )
        for i in range(50)
    ]
    grid["notes"] = [dict(row=i, col=4, text=f"Note {i}") for i in range(200)]
    grid["merges"] = [area(0, 22, 0, 23), area(10, 22, 10, 23)]
    for i in range(3):
        other = sheets[i + 1]
        other["tables"] = [
            dict(
                id=f"tbl{i}",
                name=f"DataTable{i}",
                range=area(0, 0, 19, 1),
                hasHeader=True,
                columns=[dict(columnType=dict(type="auto")) for _ in range(2)],
                style=dict(color="#0b8043"),
            )
        ]
        other["filter"] = dict(range=area(0, 0, 19, 1), criteria=[])
    src = dict(sheet="sheet-1", range=area(1, 1, 19, 1))
    grid["charts"] = [
        dict(
            id=f"chart{i}",
            spec=dict(kind="line", series=[dict(range=src, rightAxis=False)]),
            anchor=dict(row=i * 10, col=23, dx=0, dy=0),
            width=300,
            height=180,
        )
        for i in range(2)
    ]
    sheets[-1]["insert"] = dict(
        pivots=[
            dict(
                id="pivot",
                source=dict(type="range", sheet="sheet-1", range=area(0, 0, 19, 1)),
                anchor=dict(row=0, col=8),
                rows=[0],
                columns=[],
                measures=[dict(field=1, aggregate="sum")],
                filters=[],
            )
        ]
    )


def contents(row, col, large):
    if row == 0:
        return f"Field{col}"
    if col == 0 and row <= (10000 if large else 5):
        return "1" if row == 1 else f"=A{row}+1"
    if col == 6 and row <= (500 if large else 4):
        return [
            f"=SUM(B{row+1}:E{row+1})",
            f"=AVERAGE(B{row+1}:D{row+1})",
            "=VLOOKUP(1,Sheet2!A2:B21,2,FALSE)" if large else "=B2",
            "=XLOOKUP(1,Sheet2!A2:A21,Sheet2!B2:B21)" if large else "=C2",
            f"=IF(B{row+1}>10,B{row+1},0)",
        ][row % 5]
    if col == 2:
        return str(45000 + row % 365)
    if col == 3:
        return f"{row%731}.{row%100:02}"
    return f"Item{row%53}" if col % 5 == 4 else str((row * 173 + col) % 100003)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("size", choices=["small", "large"])
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    large = args.size == "large"
    rows, cols = (100000, 20) if large else (20, 10)
    sheets = [sheet(i + 1) for i in range(5 if large else 1)]
    if large:
        decorate(sheets, rows)
    for other in sheets[1:]:
        other["cells"] = [
            dict(row=r, col=c, input=str(r + c) if r else f"Key{c}")
            for r in range(21)
            for c in range(4)
        ]
    sheets[0]["cells"] = "PERF_CELLS"
    left, right = json.dumps(
        dict(format="usual-office/workbook", version=1, sheets=sheets),
        separators=(",", ":"),
    ).split('"PERF_CELLS"')
    with args.output.open("w") as out:
        out.write(left + "[")
        for r in range(rows):
            # Generated inputs use ASCII identifiers and numbers, so each is a JSON string as written.
            line = ",".join(
                f'{{"row":{r},"col":{c},"input":"{contents(r,c,large)}"}}'
                for c in range(cols)
            )
            out.write(("," if r else "") + line)
        out.write("]" + right)


if __name__ == "__main__":
    main()
