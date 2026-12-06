# Sheets: formulas

A cell whose input starts with `=` holds a formula: the cell shows what the formula gives, and
the formula bar shows the formula. Formula behavior follows the requirements below and the Excel for the web cases they cover. This is the
engine's part: parsing, operators, references, recalculation, errors and the first functions.
The rest of the function library, and editing formulas (suggestions, coloured references), are
later changes.

What a formula gives is read through `@usual-office/core/sheets`: `Workbook.cells(sheet)` lists every
cell that has an input, a formula's included, with its `input` (as typed) and its `value`. A
value is one of:

- `{ type: 'number', value }`, `{ type: 'text', value }`, `{ type: 'bool', value }`, as today;
- `{ type: 'empty' }`: a formula whose answer is nothing (`=A1` when A1 is empty);
- `{ type: 'error', value }`, where `value` is the error's code: `#NULL!`, `#DIV/0!`,
  `#VALUE!`, `#REF!`, `#NAME?`, `#N/A`, `#NUM!`, `#SPILL!` or `#CALC!`.

### SHEETS-FORMULA-001: Formulas and text

An input that starts with `=` is a formula. One that cannot be read as a formula (`=`, `=1+`,
`=(1`) gives `#VALUE!`. An input that starts with an apostrophe is text, without the apostrophe:
`'=1+2` is the text `=1+2`, and `'42` the text `42`.

### SHEETS-FORMULA-002: Values and operators

Numbers (`3`, `2.5`, `1e3`), text in double quotes (`"a"`, with `""` for a quote inside), `TRUE`
and `FALSE`, and percentages (`50%` is 0.5). The operators, from the first to be applied:

1. `-` before a value (`-A1`), and `%` after one;
2. `^`, applied left to right (`=2^3^2` is 64), after the minus before a value (`=-2^2` is 4);
3. `*` and `/`;
4. `+` and `-`;
5. `&`, which joins text (`=1&2` is the text `12`);
6. `=`, `<>`, `<`, `>`, `<=`, `>=`, which give `TRUE` or `FALSE`. Text is compared without case
   (`="a"="A"` is `TRUE`); a number is never equal to a text (`=1="1"` is `FALSE`).

Parentheses group. Text used as a number is a number when it reads as one (`="2"*3` is 6), and
`#VALUE!` when it does not (`="a"+1`). `TRUE` used as a number is 1, `FALSE` 0.

### SHEETS-FORMULA-003: References

- A cell: `A1`, in either case; `$A$1`, `$A1`, `A$1` are the same cell (the `$` matters only when
  a formula is copied, later).
- A range: `A1:B3`; a whole column `A:A` or columns `A:C`; a whole row `2:2` or rows `2:4`.
- Another sheet's: `Sheet2!A1`, `Sheet2!A1:B3`; a name with anything but letters, digits and `_`
  is in single quotes: `'My costs'!A1` (a quote inside doubled). Sheet names are matched without
  case.
- A formula whose answer is a range of more than one cell (`=A1:A2`, not inside a function that
  takes a range) gives `#VALUE!`; spilling it into the cells below, as Google Sheets does, is a
  later change. A one-cell range (`=A1:A1`) gives that cell's value.
- An empty cell is nothing: used as a number it is 0 (`=A9+1` is 1), as text it is `""`
  (`=A9&"x"` is `x`). A formula whose answer is an empty cell (`=A9`, A9 empty) gives 0, as in
  Excel, so that Paste Link's `=Summary!B4` of an empty cell shows 0 (LINK-SHEET-004).
- A reference past the last row or column, or to a sheet there is no such, gives `#REF!`.

### SHEETS-FORMULA-004: Recalculation

When a cell changes, every formula that depends on it, directly or through other formulas, on
its sheet or another, gives its new value at once: after `apply` returns.

A formula refers to a sheet by its name: a reference gives what the sheet of that name has, now.
Renaming a sheet changes the formulas that refer to it, so that they refer to its new name: their
inputs are rewritten (`=Costs!A1` becomes `=Spending!A1`), and what those references give is
unchanged. A reference that was already to the new name, which no sheet had (and so gave
`#REF!`), now gives what the renamed sheet has, as any reference to that name would.
Removing a sheet leaves the formulas that referred to it as they were written, giving `#REF!`. Adding a
sheet whose name a formula refers to (a formula that gave `#REF!` for it) gives that formula its
value.

### SHEETS-FORMULA-005: Errors

- `#DIV/0!`: dividing by 0 (or by an empty cell).
- `#VALUE!`: a value of the wrong kind (`="a"+1`).
- `#NAME?`: a function there is no such (`=FOO(1)`), or a name that is not a reference (`=abc`).
- `#REF!`: an invalid reference, including a reference to a table's absent totals row.
- `#SPILL!`: an array result cannot occupy its destination cells.
- `#CALC!`: a calculation cannot produce a result, such as an empty array.
- `#N/A`: `=NA()`.
- `#NUM!`: a number that cannot be (`=SQRT(-1)` is later; `=10^400`, too large, is now).

**Only the references a formula works out count.** A reference in a branch of `IF` that is not
taken is not worked out: it gives no error, even to a sheet there is no such or to the cell the
formula is in (`=IF(FALSE, Nowhere!A1, 1)` and, in A1, `=IF(FALSE, A1, 1)` are both 1).

An error in a value a formula uses gives that error (`=A1+1`, A1 giving `#DIV/0!`, gives
`#DIV/0!`), except where a function does not use it: `=IF(TRUE, 1, 1/0)` is 1.

### SHEETS-FORMULA-006: The first functions

Function names are matched without case. Arguments are separated by commas.

| Function                                      | What it gives                                                                                                                                                                                                                        |
| --------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `SUM(value, …)`                               | The sum of the numbers. In a reference or range, only numbers count: text, booleans and empty cells are left out. Given directly, a boolean is 1 or 0 and a text that reads as a number is that number; any other text is `#VALUE!`. |
| `AVERAGE(value, …)`                           | SUM's numbers, divided by how many there are; with none, `#DIV/0!`.                                                                                                                                                                  |
| `MIN(value, …)`, `MAX(value, …)`              | The smallest, the largest of SUM's numbers; with none, 0.                                                                                                                                                                            |
| `COUNT(value, …)`                             | How many numbers there are, in references and ranges (other values are not counted).                                                                                                                                                 |
| `COUNTA(value, …)`                            | How many values are not empty.                                                                                                                                                                                                       |
| `IF(test, then, [else])`                      | `then` if `test` is `TRUE` (or a number but 0), else `else`; without `else`, `FALSE`. Only the branch taken is worked out.                                                                                                           |
| `AND(value, …)`, `OR(value, …)`, `NOT(value)` | Logic, on booleans and numbers (0 is `FALSE`).                                                                                                                                                                                       |
| `ROUND(number, [places])`                     | Rounded to `places` decimals (0 without it), halves away from zero: `ROUND(2.5)` is 3, `ROUND(-2.5)` is -3, `ROUND(1234, -2)` is 1200.                                                                                               |
| `ABS(number)`                                 | The number without its sign.                                                                                                                                                                                                         |
| `CONCATENATE(value, …)`                       | The values joined as text.                                                                                                                                                                                                           |
| `LEN(text)`, `UPPER(text)`, `LOWER(text)`     | The text's length in characters; the text in upper, in lower case.                                                                                                                                                                   |
| `NA()`                                        | `#N/A`.                                                                                                                                                                                                                              |

A number joined into text is written as it reads: `=CONCATENATE("x", 2.5)` is `x2.5`.

### SHEETS-FORMULA-007: In the grid

A cell with a formula shows its value, as any cell shows its value; a formula naming an empty
cell shows 0, as in Excel (SHEETS-FORMULA-003), and an error its code (`#DIV/0!`). Errors are
centered by default and marked with a green triangle in the upper leading corner. Selecting the cell shows the formula, as it was
typed, in the formula bar.

### SHEETS-FORMULA-008: Kept, and fast

A workbook's file keeps formulas as their inputs; values are worked out again when it is opened,
and are the same. The budget, measured in the engine's acceptance test (Node, the engine
as `pnpm check` builds it): on a new workbook, setting A1 to 1 and A2 to A10000 each to the cell
above plus 1 (`=A1+1`, `=A2+1`, …), one `apply` each, then setting A1 to 11, takes under 2
seconds in all; A10000 then gives 10,010, with no stack overflow.

### SHEETS-FORMULA-009: Circular references

With iterative calculation disabled, each formula in an active dependency cycle returns 0.
Other formulas can use that value. Breaking the cycle gives the formulas their values again on
recalculation. The status bar does not report circular references: the user decided to leave
out Excel's “Circular References: D4” there (SHEETS-CHROME-006).

### SHEETS-FORMULA-010: Spill ranges

Selecting an array formula or one of its spilled results outlines its range in blue. A blocked
array formula shows a dashed outline of its intended range and `#SPILL!` at the anchor. Inputs,
other spills, merged cells, tables and worksheet edges can block an array. Selecting
a spilled result shows the anchor formula as read-only, gray text in the formula bar.

### SHEETS-FORMULA-011: Dynamic array functions

SORT takes an array, an optional one-based sort index (default 1), an optional order (1 ascending
or -1 descending), and an optional flag to sort columns. FILTER selects rows or columns based on
a matching include vector. With no matches it returns its optional fallback, or `#CALC!`.
A zero-size SEQUENCE returns `#CALC!`. Array indices in CHOOSE return an array of the chosen values.
ROW and COLUMN return row and column numbers for the corresponding dimension of a range.

### SHEETS-FORMULA-012: Reference unions

A comma inside a parenthesized expression joins areas for functions accepting multiple areas.
For example, `SUM((A1:A2,B3))` sums both areas. A union used as a single cell result returns
`#VALUE!`.

### SHEETS-FORMULA-013: Numeric and text limits

Zero raised to zero returns `#NUM!`. Formula text results can contain at most 32,767 characters.
TYPE returns 64 for an array, including a single-element array literal.

### SHEETS-FORMULA-014: Function catalog

The function catalog uses Excel's argument names and describes each function's behavior.
SPLIT, ARRAYFORMULA and other functions Excel does not have (JOIN, QUERY, IMPORTRANGE) give
`#NAME?`, as in Excel, and no function list shows them.

### SHEETS-FORMULA-015: SUBTOTAL

SUBTOTAL(function_num, ref1, [ref2, …]) supports Average, Count Numbers, Count, Max, Min,
Product, sample and population standard deviation, Sum, and sample and population variance
(1–11 respectively). All exclude filtered rows and nested subtotals. Codes 101–111 also
exclude manually hidden rows. Totals and their dependents follow visibility changes.

### SHEETS-FORMULA-016: Local names and functions

LET evaluates each binding once, in order, and any number of name/value pairs can refer to
the names before them and to cells. LAMBDA captures local names and accepts arguments when
called inline, from a LET binding or through a workbook name. Local names can be any valid
name, R and C included. A parameter in brackets (`LAMBDA(x,[y],…)`) may be left out of a
call, and ISOMITTED distinguishes an omitted argument from zero. MAP, BYROW, BYCOL and MAKEARRAY apply the function at
each position. REDUCE returns the final accumulator and SCAN returns each intermediate value.

### SHEETS-FORMULA-017: Dynamic array layout and text delimiters

TAKE and DROP count from the end for negative arguments. CHOOSEROWS and CHOOSECOLS
preserve index order and duplicates. SORTBY applies successive keys to break ties.
HSTACK, VSTACK, WRAPROWS, WRAPCOLS and EXPAND pad missing positions with #N/A by
default. TOROW and TOCOL support both scan orders and can skip blanks and errors.
TEXTSPLIT uses separate column and row delimiters. TEXTBEFORE and TEXTAFTER count
delimiter occurrences from either end and accept an optional fallback.

TRIMRANGE removes empty leading and trailing rows and columns independently.
A trimmed reference retains its worksheet coordinates.

### SHEETS-FORMULA-018: Descriptive statistics and linear predictions

Sample and population variance and standard deviation use the corresponding sample
or population divisor. Exclusive percentiles interpolate at rank (n + 1) times k.
RANK.AVG averages tied positions. Correlation, covariance, slope and intercept
pair observations by position, ignoring pairs containing nonnumeric cells.

### SHEETS-FORMULA-019: Probability distributions

Distribution functions accept their Excel shape, scale, probability and cumulative arguments.
Density and cumulative modes return different values. Inverse functions find the quantile
of the specified tail. Invalid probabilities and degrees of freedom return numeric errors.

### SHEETS-FORMULA-020: Matrix and math functions

MMULT requires conformable numeric matrices. MDETERM and MINVERSE require square
numeric matrices. MUNIT produces an identity matrix. RANDARRAY uses the workbook's
random source. Math functions support hyperbolic and reciprocal trigonometry, combinations,
series, square sums, radix conversions, Roman numerals and directional rounding.

### SHEETS-FORMULA-021: Day-count conventions and workweeks

YEARFRAC supports all five basis codes and DAYS360 supports US and European conventions.
ISOWEEKNUM follows the ISO week-year boundary. The international workday functions
accept numeric weekend codes or a seven-character mask beginning on Monday, and holidays.

### SHEETS-FORMULA-022: Bessel functions

BESSELJ, BESSELY, BESSELI and BESSELK use integer orders, truncating fractional
orders. Negative orders give #NUM!. The second-kind functions require positive x.

### SHEETS-FORMULA-023: Cash flows, depreciation and interest

IPMT and PPMT separate interest and principal for each period, including payments due
at the beginning of the period. CUMIPMT and CUMPRINC sum those components inclusively.
XNPV and XIRR discount each payment from its actual date using a 365-day denominator.
MIRR uses separate finance and reinvestment rates. Depreciation functions respect salvage
value and allow the applicable fixed, declining-balance or straight-line convention.

### SHEETS-FORMULA-024: Securities and coupons

Coupon dates follow maturity at annual, semiannual or quarterly intervals. PRICE
deducts accrued interest from discounted future cash flows. YIELD inverts this price.
Duration weights the payment times by present value. Discount, maturity-interest and
Treasury bill functions use the applicable settlement, maturity and day-count basis.

### SHEETS-FORMULA-025: Text conversion

FIXED and DOLLAR round at the requested decimal position. NUMBERVALUE accepts
explicit decimal and grouping separators. UNICODE and UNICHAR use Unicode code points.
Strict ARRAYTOTEXT and VALUETOTEXT quote text and preserve embedded quotation marks.

### SHEETS-FORMULA-026: Reference information

ISREF and AREAS inspect a reference including unions. FORMULATEXT reads the original
formula and ISFORMULA checks whether the referenced cell contains one. SHEET returns
a one-based sheet index and SHEETS counts worksheets. CELL can report a reference's
row, column, absolute address, contents or value type.

### SHEETS-FORMULA-027: Regression arrays

LINEST and LOGEST return coefficients in reverse predictor order, followed by the
intercept. The stats option adds standard errors, fit statistics and sums of squares.
TREND and GROWTH apply the fitted coefficients to new observations. Known y values
may be arranged as a row or column. Multiple predictors use the other dimension.

### SHEETS-FORMULA-028: Statistical tests and ranks

T.TEST supports paired, equal-variance and unequal-variance samples. F.TEST uses
both tails. CHISQ.TEST derives degrees of freedom from the table dimensions.
Z.TEST accepts an optional population standard deviation. Percentage ranks
interpolate and truncate to the requested significance.

### SHEETS-FORMULA-029: Compatibility distributions

The Compatibility category includes the older distribution, statistical test, rank
and covariance names. Each accepts its historical Excel signature and tail convention.

### SHEETS-FORMULA-030: AGGREGATE

AGGREGATE selects one of 19 aggregate or order statistics. Its option controls
exclusion of nested subtotals and aggregates, manually hidden rows and errors.
Filtered rows are excluded. Order statistics use the additional k or quart argument.

### SHEETS-FORMULA-031: Irregular interest periods

ODDFPRICE, ODDFYIELD, ODDLPRICE and ODDLYIELD account for irregular first or last
coupon periods and accrued interest. AMORLINC prorates the first accounting period.
ISPMT calculates periodic interest for an equal-principal loan.

### SHEETS-FORMULA-032: Regular expressions

REGEXTEST checks for a match, REGEXEXTRACT returns matches or capture groups, and
REGEXREPLACE substitutes matches by occurrence. Groups in a replacement are referenced
with a dollar sign and group number. Invalid patterns produce #VALUE!.

### SHEETS-FORMULA-033: International text

ASC and DBCS preserve character widths in the default English editing language. The byte-position text functions follow
their character-position equivalents for the workbook's single-byte default language.
BAHTTEXT spells a currency amount in Thai with baht and satang units.

### SHEETS-FORMULA-034: Grouped aggregations

GROUPBY aggregates observations sharing row fields. PIVOTBY also splits each
group by column fields. Both accept an aggregation function or a LAMBDA, support
multiple value fields and allow a filter array. A total-depth argument of zero
omits totals. PERCENTOF divides a subset sum by its comparison total. A two-argument
PIVOTBY aggregation receives the column, row, grand or parent total selected by relative_to.

### SHEETS-FORMULA-035: Database fields and criteria

Database functions identify fields by column label or one-based index. Criteria in
the same row must all match, and a record may match any criteria row. DGET requires
exactly one matching record. DCOUNT and DCOUNTA distinguish numeric and nonempty
fields. DSUM, DAVERAGE, DMIN, DMAX, DPRODUCT and the variance and standard-deviation
functions aggregate the matching records.

### SHEETS-FORMULA-036: PivotTable references

GETPIVOTDATA reads the displayed measure of the PivotTable containing its reference.
Field and item pairs select a row, column or subtotal. Missing fields, items and
references outside a report give #REF!. Changes to the source or report update the result.

### SHEETS-FORMULA-037: Function help while typing and in Function Arguments

The suggestions under a formula show the chosen function's description on one line, ending in
an ellipsis when it is longer than the row. The help of the function being typed lists every
argument with what it is, the one being typed highlighted. Function Arguments has a box for
every argument; when the window is too short for them all, they scroll between the dialog's
header and its buttons.
