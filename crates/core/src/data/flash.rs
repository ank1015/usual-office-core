//! Flash Fill learns a small expression from examples. Learning has a fixed search budget
//! and every returned expression reproduces all the examples in the destination column.

use std::collections::HashSet;

use crate::objects::value_text;
use crate::{CellRef, Error, Range, Value, Workbook};

use super::DataWrite;

const MAX_ROWS: u32 = 10_000;
const MAX_COLUMNS: u32 = 6;
const MAX_PIECES: usize = 8;
const SEARCH_STEPS: usize = 12_000;

#[derive(Clone, Copy)]
enum Part {
    Whole,
    Word(usize),
    LastWord(usize),
    Initial(usize),
    LastInitial(usize),
    Initials,
}

#[derive(Clone, Copy)]
enum Case {
    AsWritten,
    Lower,
    Upper,
    Title,
}

#[derive(Clone, Copy)]
struct Source {
    col: usize,
    part: Part,
    case: Case,
}

impl Source {
    fn read(self, row: &[String]) -> Option<String> {
        let text = row[self.col].trim();
        let words = || {
            text.split(|ch: char| !ch.is_alphanumeric())
                .filter(|word| !word.is_empty())
        };
        let initial = |word: &str| word.chars().next();
        let written = match self.part {
            Part::Whole => text.to_owned(),
            Part::Word(at) => words().nth(at)?.to_owned(),
            Part::LastWord(at) => words().rev().nth(at)?.to_owned(),
            Part::Initial(at) => initial(words().nth(at)?)?.to_string(),
            Part::LastInitial(at) => initial(words().rev().nth(at)?)?.to_string(),
            Part::Initials => words().filter_map(initial).collect(),
        };
        if written.is_empty() {
            return None;
        }
        let result = match self.case {
            Case::AsWritten => written,
            Case::Lower => written.to_lowercase(),
            Case::Upper => written.to_uppercase(),
            Case::Title => {
                let mut new_word = true;
                let mut result = String::new();
                for ch in written.chars() {
                    if new_word {
                        result.extend(ch.to_uppercase());
                    } else {
                        result.extend(ch.to_lowercase());
                    }
                    new_word = !ch.is_alphanumeric();
                }
                result
            }
        };
        Some(result)
    }
}

#[derive(Clone)]
enum Piece {
    Source(Source),
    Fixed(String),
}

struct Example {
    input: Vec<String>,
    output: String,
}

struct Candidate {
    source: Source,
    outputs: Vec<String>,
}

struct Search<'a> {
    examples: &'a [&'a Example],
    candidates: Vec<Candidate>,
    states: HashSet<(Vec<usize>, usize, bool)>,
    steps: usize,
}

impl Search<'_> {
    fn find(&mut self, offsets: &[usize], remaining: usize, learned: bool) -> Option<Vec<Piece>> {
        if self
            .examples
            .iter()
            .zip(offsets)
            .all(|(ex, &offset)| ex.output.len() == offset)
        {
            return learned.then(Vec::new);
        }
        if remaining == 0
            || self.steps == 0
            || !self.states.insert((offsets.to_vec(), remaining, learned))
        {
            return None;
        }
        self.steps -= 1;
        for i in 0..self.candidates.len() {
            let candidate = &self.candidates[i];
            let matched = self
                .examples
                .iter()
                .zip(offsets)
                .zip(&candidate.outputs)
                .map(|((ex, &offset), text)| {
                    ex.output[offset..]
                        .starts_with(text)
                        .then_some(offset + text.len())
                })
                .collect::<Option<Vec<_>>>();
            if let Some(next) = matched {
                let source = candidate.source;
                if let Some(mut pieces) = self.find(&next, remaining - 1, true) {
                    pieces.push(Piece::Source(source));
                    return Some(pieces);
                }
            }
        }
        // A constant piece is any shared prefix at this position. Prefer the entire shared
        // run to shorter fragments, and use the original UTF-8 string when forming it.
        let first = &self.examples[0].output[offsets[0]..];
        let common: Vec<_> = first
            .char_indices()
            .map(|(at, ch)| at + ch.len_utf8())
            .take_while(|&end| {
                self.examples
                    .iter()
                    .zip(offsets)
                    .all(|(ex, &off)| ex.output[off..].starts_with(&first[..end]))
            })
            .collect();
        for end in common.into_iter().rev() {
            let text = first[..end].to_owned();
            let next: Vec<_> = offsets.iter().map(|&at| at + end).collect();
            if let Some(mut pieces) = self.find(&next, remaining - 1, learned) {
                pieces.push(Piece::Fixed(text));
                return Some(pieces);
            }
        }
        None
    }
}

fn learn(examples: &[Example], width: usize) -> Option<Vec<Piece>> {
    // Keep each search step small; the final model is checked against every held-out example.
    let count = examples.len().min(12);
    let training: Vec<_> = (0..count)
        .map(|i| &examples[i * examples.len() / count])
        .collect();
    let parts = std::iter::once(Part::Whole)
        .chain((0..6).flat_map(|at| [Part::Word(at), Part::LastWord(at)]))
        .chain((0..6).flat_map(|at| [Part::Initial(at), Part::LastInitial(at)]))
        .chain([Part::Initials]);
    let mut candidates = Vec::new();
    let mut seen = HashSet::new();
    for part in parts {
        for col in 0..width {
            for case in [Case::AsWritten, Case::Lower, Case::Upper, Case::Title] {
                let source = Source { col, part, case };
                if let Some(outputs) = training
                    .iter()
                    .map(|ex| source.read(&ex.input))
                    .collect::<Option<Vec<_>>>()
                    && outputs
                        .iter()
                        .zip(&training)
                        .all(|(text, ex)| ex.output.contains(text))
                    && seen.insert(outputs.clone())
                {
                    candidates.push(Candidate { source, outputs });
                }
            }
        }
    }
    let mut search = Search {
        examples: &training,
        candidates,
        states: HashSet::new(),
        steps: SEARCH_STEPS,
    };
    let offsets = vec![0; count];
    for pieces in 1..=MAX_PIECES {
        if let Some(mut model) = search.find(&offsets, pieces, false) {
            model.reverse();
            if examples
                .iter()
                .all(|ex| compose(&model, &ex.input).as_ref() == Some(&ex.output))
            {
                return Some(model);
            }
        }
    }
    None
}

fn compose(model: &[Piece], row: &[String]) -> Option<String> {
    let mut output = String::new();
    for piece in model {
        match piece {
            Piece::Source(source) => output.push_str(&source.read(row)?),
            Piece::Fixed(text) => output.push_str(text),
        }
    }
    Some(output)
}

impl Workbook {
    /// The writes Flash Fill learns from the destination's existing examples.
    ///
    /// # Errors
    /// Returns an error if the request is invalid or the examples have no supported pattern.
    pub fn flash_fill_preview(
        &self,
        sheet: &str,
        source: Range,
        output_column: u32,
    ) -> Result<Vec<DataWrite>, Error> {
        source.check()?;
        let index = self.sheet_index(sheet)?;
        let data = &self.sheets[index];
        // Whole columns read as far as the sheet is used.
        let source = Range {
            end_row: self.used_end(index).map_or(source.start_row, |end| {
                end.row.clamp(source.start_row, source.end_row)
            }),
            ..source
        };
        let width = source.end_col - source.start_col + 1;
        let height = source.end_row - source.start_row + 1;
        if !data.bounds().contains(source)
            || width > MAX_COLUMNS
            || height > MAX_ROWS
            || output_column >= crate::MAX_COLS
            || (source.start_col..=source.end_col).contains(&output_column)
        {
            return Err(Error::InvalidData(
                "Flash Fill needs up to six source columns and 10,000 rows, and a separate output column",
            ));
        }
        let mut examples = Vec::new();
        let mut targets = Vec::new();
        for row in source.start_row..=source.end_row {
            let input: Vec<_> = (source.start_col..=source.end_col)
                .map(|col| value_text(&self.data_value(index, CellRef { row, col })))
                .collect();
            let at = CellRef {
                row,
                col: output_column,
            };
            let present = self.data_value(index, at);
            if present == Value::Empty && !data.cells.contains_key(&at) {
                if input.iter().any(|text| !text.is_empty()) {
                    targets.push((at, input));
                }
            } else {
                let output = value_text(&present);
                if !output.is_empty() {
                    if output.chars().count() > 256 {
                        return Err(Error::InvalidData(
                            "a Flash Fill example can have up to 256 characters",
                        ));
                    }
                    examples.push(Example { input, output });
                }
            }
        }
        if examples.is_empty() {
            return Err(Error::InvalidData(
                "Flash Fill needs an example in its output column",
            ));
        }
        let model = learn(&examples, width as usize).ok_or(Error::InvalidData(
            "Flash Fill could not learn a supported pattern from the examples",
        ))?;
        Ok(targets
            .into_iter()
            .filter_map(|(at, input)| compose(&model, &input).map(|text| DataWrite { at, text }))
            .collect())
    }
}
