//! What a list paragraph shows before its text: its bullet, or its number in its format.
//! Worked out as a document is read, never kept, so that it follows every edit around it.

use super::model::{NumberingFormat, Paragraph, ParagraphList};

/// The most levels a list has, as Word's.
pub(crate) const LEVELS: u8 = 9;

/// Bullets by level when a paragraph gives none, over again.
const BULLETS: [&str; 3] = ["•", "○", "▪"];

/// Formats by level when a paragraph gives none, over again.
const FORMATS: [NumberingFormat; 3] = [
    NumberingFormat::Decimal,
    NumberingFormat::Lower,
    NumberingFormat::LowerRoman,
];

/// Gives each list paragraph its label (DOCS-MODEL-002).
#[derive(Default)]
pub(super) struct Labels {
    counts: [u64; LEVELS as usize],
    instances: std::collections::HashMap<String, [Option<u64>; LEVELS as usize]>,
}

impl Labels {
    pub(super) fn apply(&mut self, paragraph: &mut Paragraph) {
        let counts = &mut self.counts;
        if paragraph.props().list.is_some() && paragraph.props().numbering.is_some() {
            let props = paragraph.props_mut();
            let list = props.list.as_ref().expect("list checked");
            let def_arc = props.numbering.as_mut().expect("numbering checked");
            counts.fill(0);
            let values = self
                .instances
                .entry(def_arc.id.clone())
                .or_insert([None; LEVELS as usize]);
            let label = instance_label(values, def_arc, list);
            let computed_values: Vec<u32> = (0..=list.level())
                .map(|level| {
                    let start = def_arc
                        .levels
                        .iter()
                        .find(|l| l.list.level() == level)
                        .map_or(1, |l| l.start_override.unwrap_or(l.start));
                    values[usize::from(level)]
                        .map_or(start, |v| u32::try_from(v).unwrap_or(u32::MAX))
                })
                .collect();
            if def_arc.values != computed_values {
                std::sync::Arc::make_mut(def_arc).values = computed_values;
            }
            props.label = Some(label);
            return;
        }
        let number = next_number(counts, paragraph);
        let computed = paragraph.props().list.as_ref().map(|list| match list {
            ParagraphList::Bullet { level, bullet } => bullet_of(*level, bullet.as_deref()),
            ParagraphList::Number { level, format } => {
                numbered(number.unwrap_or(1), format_of(*level, *format))
            }
        });
        if let Some(label) = computed {
            paragraph.props_mut().label = Some(label);
        } else if let Some(props) = paragraph.props.as_deref_mut() {
            props.label = None;
            paragraph.compact_props();
        }
    }
}

#[cfg(test)]
pub(super) fn label(paragraphs: &mut [Paragraph]) {
    let mut labels = Labels::default();
    for p in paragraphs {
        labels.apply(p);
    }
}

fn instance_label(
    counts: &mut [Option<u64>; LEVELS as usize],
    def: &super::ListNumbering,
    list: &ParagraphList,
) -> String {
    let level = list.level();
    let at = usize::from(level);
    let definition = |index: u8| def.levels.iter().find(|l| l.list.level() == index);
    let start =
        |index| definition(index).map_or(1, |l| u64::from(l.start_override.unwrap_or(l.start)));
    for i in level + 1..LEVELS {
        let restart = definition(i).and_then(|l| l.restart).unwrap_or(i);
        if level < restart {
            counts[usize::from(i)] = None;
        }
    }
    let n = counts[at].map_or_else(|| start(level), |last| last + 1);
    counts[at] = Some(n);
    if definition(level).and_then(|l| l.word_format.as_deref()) == Some("none") {
        return String::new();
    }
    match list {
        ParagraphList::Bullet { bullet, .. } => bullet_of(level, bullet.as_deref()),
        ParagraphList::Number { format, .. } => {
            let Some(l) = definition(level) else {
                return numbered(n, format_of(level, *format));
            };
            let mut chars = l.pattern.chars().peekable();
            let mut result = String::new();
            while let Some(c) = chars.next() {
                if c == '%'
                    && let Some(d @ '1'..='9') = chars.peek().copied()
                {
                    chars.next();
                    let i = d as u8 - b'1';
                    let fmt = match definition(i).map(|d| &d.list) {
                        Some(ParagraphList::Number { format, .. }) => format_of(i, *format),
                        _ => NumberingFormat::Decimal,
                    };
                    let number = numbered(counts[usize::from(i)].unwrap_or_else(|| start(i)), fmt);
                    result.push_str(number.trim_matches(['(', ')', '.']));
                } else {
                    result.push(c);
                }
            }
            result
        }
    }
}

/// The number of each numbered paragraph, `None` for the others. A numbered paragraph counts the
/// numbered paragraphs at its level before it, back to the last paragraph at a lower level or
/// not in a list; one at a level below restarts those above it.
#[cfg(feature = "files")]
pub(crate) fn numbers(paragraphs: &[Paragraph]) -> Vec<Option<u64>> {
    let mut counts = [0_u64; LEVELS as usize];
    paragraphs
        .iter()
        .map(|p| next_number(&mut counts, p))
        .collect()
}

fn next_number(counts: &mut [u64; LEVELS as usize], paragraph: &Paragraph) -> Option<u64> {
    let props = paragraph.props();
    let (Some(list), None) = (&props.list, &props.numbering) else {
        *counts = [0; LEVELS as usize];
        return None;
    };
    let level = usize::from(list.level().min(LEVELS - 1));
    for count in &mut counts[level + 1..] {
        *count = 0;
    }
    match list {
        ParagraphList::Bullet { .. } => None,
        ParagraphList::Number { .. } => {
            counts[level] += 1;
            Some(counts[level])
        }
    }
}

/// A bullet paragraph's bullet: its own, or its level's.
pub(crate) fn bullet_of(level: u8, bullet: Option<&str>) -> String {
    bullet.map_or_else(
        || BULLETS[usize::from(level) % BULLETS.len()].to_owned(),
        str::to_owned,
    )
}

/// A numbered paragraph's format: its own, or its level's.
pub(crate) fn format_of(level: u8, format: Option<NumberingFormat>) -> NumberingFormat {
    format.unwrap_or(FORMATS[usize::from(level) % FORMATS.len()])
}

/// A number in a format: `3.`, `b)`, `(iv)`.
pub(crate) fn numbered(n: u64, format: NumberingFormat) -> String {
    use NumberingFormat as F;
    if n > 32767 {
        return n.to_string();
    }
    let (number, before, after) = match format {
        F::Decimal => (n.to_string(), "", "."),
        F::DecimalParen => (n.to_string(), "", ")"),
        F::DecimalParens => (n.to_string(), "(", ")"),
        F::Lower => (letters(n), "", "."),
        F::LowerParen => (letters(n), "", ")"),
        F::LowerParens => (letters(n), "(", ")"),
        F::Upper => (letters(n).to_uppercase(), "", "."),
        F::UpperParens => (letters(n).to_uppercase(), "(", ")"),
        F::UpperParen => (letters(n).to_uppercase(), "", ")"),
        F::LowerRoman => (roman(n), "", "."),
        F::LowerRomanParens => (roman(n), "(", ")"),
        F::LowerRomanParen => (roman(n), "", ")"),
        F::UpperRoman => (roman(n).to_uppercase(), "", "."),
        F::UpperRomanParens => (roman(n).to_uppercase(), "(", ")"),
        F::UpperRomanParen => (roman(n).to_uppercase(), "", ")"),
    };
    format!("{before}{number}{after}")
}

/// As Word counts in letters: a to z, then aa, bb, … zz, then aaa.
pub(super) fn letters(n: u64) -> String {
    let index = (n.max(1) - 1) % 26;
    let times = (n.max(1) - 1) / 26 + 1;
    let letter = char::from(b'a' + u8::try_from(index).unwrap_or(0));
    std::iter::repeat_n(letter, usize::try_from(times).unwrap_or(usize::MAX)).collect()
}

/// In Roman numerals, lower case.
pub(super) fn roman(mut n: u64) -> String {
    const NUMERALS: [(u64, &str); 13] = [
        (1000, "m"),
        (900, "cm"),
        (500, "d"),
        (400, "cd"),
        (100, "c"),
        (90, "xc"),
        (50, "l"),
        (40, "xl"),
        (10, "x"),
        (9, "ix"),
        (5, "v"),
        (4, "iv"),
        (1, "i"),
    ];
    let mut out = String::new();
    for (value, numeral) in NUMERALS {
        while n >= value {
            out.push_str(numeral);
            n -= value;
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn numbers_are_written_in_their_format() {
        assert_eq!(numbered(3, NumberingFormat::Decimal), "3.");
        assert_eq!(numbered(2, NumberingFormat::LowerParen), "b)");
        assert_eq!(numbered(4, NumberingFormat::LowerRoman), "iv.");
        assert_eq!(numbered(1994, NumberingFormat::UpperRomanParen), "MCMXCIV)");
        assert_eq!(numbered(27, NumberingFormat::Upper), "AA.");
        assert_eq!(numbered(28, NumberingFormat::LowerParens), "(bb)");
    }
}
