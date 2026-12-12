//! Each property has its own history, so deciding a font change leaves colour intact.
use serde::{Deserialize, Serialize};

use super::{
    MarkChanges, Marks, Paragraph, ParagraphAlign, ParagraphChanges, ParagraphList, Suggestion,
    TextScript,
};
use crate::Change;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
pub struct FormatRevision {
    pub mark: Suggestion,
    pub before: FormatProperty,
    pub after: FormatProperty,
}

trait OptOwned<T> {
    fn opt_owned(self) -> Option<T>;
}
impl<T: Clone> OptOwned<T> for Option<T> {
    fn opt_owned(self) -> Option<T> {
        self
    }
}
impl<T: Clone> OptOwned<T> for Option<&T> {
    fn opt_owned(self) -> Option<T> {
        self.cloned()
    }
}

macro_rules! properties {
    ($($run:ident: $rfield:ident: $rtype:ty),+ ; $($para:ident: $pfield:ident: $ptype:ty),+) => {
        #[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
        #[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
        #[cfg_attr(feature="tsify", derive(tsify::Tsify))]
        #[serde(rename_all="camelCase")]
        pub enum FormatProperty {
            $($run(Option<$rtype>),)+
            $($para(Option<$ptype>),)+
            Style(String),
            FinalSection(Option<Box<super::SectionOptions>>),
        }

        impl FormatProperty {
            fn is_run(&self)->bool {matches!(self,$(Self::$run(_))|+)}
        }
        impl Marks {
            #[cfg(feature = "files")]
            pub(crate) fn revisions_from(&self, old: &Self, mark: &Suggestion) -> Vec<FormatRevision> {
                let mut result = Vec::new();
                $(
                    let cur_val: Option<$rtype> = OptOwned::opt_owned(self.$rfield());
                    let old_val: Option<$rtype> = OptOwned::opt_owned(old.$rfield());
                    if cur_val != old_val {
                        record(&mut result, mark, FormatProperty::$run(old_val), FormatProperty::$run(cur_val));
                    }
                )+
                result
            }
        }
        impl Paragraph {
            #[cfg(feature = "files")]
            pub(crate) fn revisions_from(&self, old: &Self, mark: &Suggestion) -> Vec<FormatRevision> {
                let mut result = Vec::new();
                let sp = self.props();
                let op = old.props();
                $(if sp.$pfield != op.$pfield {
                    record(&mut result, mark, FormatProperty::$para(op.$pfield.clone()), FormatProperty::$para(sp.$pfield.clone()));
                })+
                record(&mut result,mark, FormatProperty::Style(old.style.clone()),FormatProperty::Style(self.style.clone()));
                result
            }
        }
        impl MarkChanges {
            pub(super) fn track(&mut self, old: &Marks, mark: &Suggestion) {
                let mut history = old.formatted().cloned().unwrap_or_default();
                let start = history.len();
                $(if !self.$rfield.is_keep() {
                    let old_val: Option<$rtype> = OptOwned::opt_owned(old.$rfield());
                    let mut next = old_val.clone();
                    self.$rfield.apply_to(&mut next);
                    record(&mut history, mark, FormatProperty::$run(old_val),FormatProperty::$run(next));
                })+
                if history.len() != start { self.formatted = Change::Set(history); }
            }

            pub(super) fn restore(&mut self, property: FormatProperty) {
                match property {
                    $(FormatProperty::$run(value) => self.$rfield = value.map_or(Change::Clear,Change::Set),)+
                    _ => (),
                }
            }
        }

        impl ParagraphChanges {
            pub(super) fn track(&mut self, old: &Paragraph, style: Option<&String>, mark: &Suggestion) {
                let op = old.props();
                let mut history = op.formatted.clone().unwrap_or_default();
                let start = history.len();
                $(if !self.$pfield.is_keep() {
                    let mut next = op.$pfield.clone();
                    self.$pfield.apply_to(&mut next);
                    record(&mut history, mark, FormatProperty::$para(op.$pfield.clone()),FormatProperty::$para(next));
                })+
                if let Some(style) = style { record(&mut history, mark, FormatProperty::Style(old.style.clone()),FormatProperty::Style(style.clone())); }
                if history.len() != start { self.formatted = Change::Set(history); }
            }

            pub(super) fn restore(&mut self, property: FormatProperty, style: &mut Option<String>) {
                match property {
                    $(FormatProperty::$para(value) => self.$pfield = value.map_or(Change::Clear,Change::Set),)+
                    FormatProperty::Style(value) => *style = Some(value),
                    _ => (),
                }
            }
        }
    };
}
properties!(
    Bold:bold:bool, Italic:italic:bool, Underline:underline:bool, Caps:caps:bool, SmallCaps:small_caps:bool, UnderlineStyle:underline_style:super::UnderlineStyle, UnderlineColor:underline_color:String, Strike:strike:bool,
    Script:script:TextScript, Font:font:String, Size:size:f64, Color:color:String,
    Highlight:highlight:String, Link:link:String, CharacterStyle:character_style:String;
    Align:align:ParagraphAlign, IndentLeft:indent_left:f64, IndentRight:indent_right:f64,
    IndentFirst:indent_first:f64, SpaceBefore:space_before:f64, SpaceAfter:space_after:f64,
    LineSpacing:line_spacing:f64, List:list:ParagraphList, PageBreakBefore:page_break_before:bool,
    ColumnBreakBefore:column_break_before:bool, PageBreakAfter:page_break_after:bool,
    SectionBreakAfter:section_break_after:bool, SectionEnd:section_end:Box<super::DocPage>,
    Numbering:numbering:std::sync::Arc<super::ListNumbering>, TabStops:tab_stops:Vec<super::TabStop>,
    Bidi:bidi:bool, KeepNext:keep_next:bool, KeepLines:keep_lines:bool,
    WidowControl:widow_control:bool, ContextualSpacing:contextual_spacing:bool,
    LineRule:line_rule:super::LineRule, Shading:shading:String,
    Borders:borders:Box<super::ParagraphBorders>, Mark:mark:Box<Marks>,
    SuppressLineNumbers:suppress_line_numbers:bool, SuppressStyleList:suppress_style_list:bool
);

fn record(
    history: &mut Vec<FormatRevision>,
    mark: &Suggestion,
    before: FormatProperty,
    after: FormatProperty,
) {
    if before != after {
        history.push(FormatRevision {
            mark: mark.clone(),
            before,
            after,
        });
    }
}

pub(super) fn resolve(
    history: &[FormatRevision],
    ids: Option<&Vec<String>>,
    accept: bool,
    mut restore: impl FnMut(FormatProperty),
) -> Change<Vec<FormatRevision>> {
    let mut kept = history.to_vec();
    let mut changed = false;
    for index in (0..history.len()).rev() {
        let Some(entry) = kept.get(index) else {
            continue;
        };
        if ids.is_some_and(|ids| !ids.contains(&entry.mark.id)) {
            continue;
        }
        changed = true;
        let entry = kept.remove(index);
        let same = |other: &FormatRevision| {
            std::mem::discriminant(&entry.before) == std::mem::discriminant(&other.before)
        };
        if accept {
            // An accepted later value is now the baseline for earlier changes to this property.
            for earlier in kept[..index].iter_mut().filter(|r| same(r)) {
                earlier.before.clone_from(&entry.after);
                earlier.after.clone_from(&entry.after);
            }
        } else if let Some(later) = kept[index..].iter_mut().find(|r| same(r)) {
            later.before = entry.before;
        } else {
            restore(entry.before);
        }
    }
    if !changed {
        return Change::Keep;
    }
    kept.retain(|r| r.before != r.after);
    if kept.is_empty() {
        Change::Clear
    } else {
        Change::Set(kept)
    }
}

impl Marks {
    #[cfg(feature = "files")]
    pub(crate) fn original(&self) -> Self {
        let mut original = self.clone();
        let mut changes = MarkChanges::default();
        let revs = original.formatted().cloned();
        original.set_formatted(None);
        for r in revs.into_iter().flatten().rev() {
            changes.restore(r.before);
        }
        changes.apply(&mut original);
        original
    }
}

impl Paragraph {
    #[cfg(feature = "files")]
    pub(crate) fn original_properties(&self) -> Self {
        let mut original = Paragraph::new(self.id.clone(), self.style.clone()).setting_as(self);
        let mut changes = ParagraphChanges::default();
        let mut style = None;
        let revs = original
            .props
            .as_deref_mut()
            .and_then(|p| p.formatted.take());
        original.compact_props();
        for r in revs.into_iter().flatten().rev() {
            changes.restore(r.before, &mut style);
        }
        if let Some(style) = style {
            original.style = style;
        }
        changes.apply(&mut original);
        original
    }
}

pub(super) fn validate(
    history: Option<&Vec<FormatRevision>>,
    run: bool,
) -> Result<(), crate::Error> {
    for rev in history.into_iter().flatten() {
        super::review::check_suggestions([Some(&rev.mark), None])?;
        if rev.before.is_run() != run
            || std::mem::discriminant(&rev.before) != std::mem::discriminant(&rev.after)
        {
            return Err(crate::Error::InvalidDoc(
                "a formatting revision must describe the same property before and after".into(),
            ));
        }
        for value in [&rev.before, &rev.after] {
            if let FormatProperty::FinalSection(section) = value
                && !super::is_page(&super::DocPage {
                    section: section.clone(),
                    ..super::LETTER
                })
            {
                return Err(crate::Error::InvalidDoc("invalid section revision".into()));
            }
            if run {
                let mut changes = MarkChanges::default();
                changes.restore(value.clone());
                super::checked_marks(changes.given())?;
            } else {
                let mut changes = ParagraphChanges::default();
                let mut style = None;
                changes.restore(value.clone(), &mut style);
                super::check_settings(&changes.given())?;
            }
        }
    }
    Ok(())
}
