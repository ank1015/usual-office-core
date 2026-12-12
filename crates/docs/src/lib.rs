//! Local document editing, native files and Word interchange.
#![recursion_limit = "1024"]
mod checkpoint;
mod comments;
mod doc;
mod document;
mod error;
mod format;
#[cfg(feature = "files")]
use usual_ooxml as ooxml;
mod op;
#[cfg(feature = "schema")]
pub mod schema;
mod tab;
mod validate;
pub use comments::CommentThread;
pub use doc::links::*;
pub use doc::{
    BandRevision, Bookmark, CaptionLabel, Doc, DocAfter, DocBlock, DocBody, DocBorder,
    DocBorderDisplay, DocBorderEffect, DocBorderSide, DocBorderStyle, DocCell, DocCellChanges,
    DocColumns, DocLineNumbers, DocMargins, DocNote, DocObject, DocPage, DocPageChanges, DocPart,
    DocPictureSize, DocPlace, DocRange, DocRow, DocStyle, DocTable, DocTableChanges, DocTableStyle,
    DrawingAnchor, DrawingAxis, DrawingShape, FormatProperty, FormatRevision, LETTER,
    LineNumberRestart, LineRule, ListLevel, ListNumbering, MarginStory, MarginVariant, MarkChanges,
    Marks, NamedStyle, NoteFormat, NoteKind, NoteOptions, NotePlacement, NoteRestart,
    NumberingFormat, PageNumberFormat, Paragraph, ParagraphAlign, ParagraphBorders,
    ParagraphChanges, ParagraphList, PictureBorder, PictureWrap, ReferenceDisplay, ResolvedAnchor,
    RevisionCategory, Run, SectionOptions, SectionStart, SplitCellIds, Suggestion, TabAlignment,
    TabLeader, TabStop, TableRevision, TextBoxStory, TextScript, Toc, TocEntry, TocOptions,
    UnderlineStyle,
};
#[cfg(feature = "files")]
pub use doc::{DocxLeftOut, DocxRead, doc_from_docx};
#[cfg(feature = "views")]
pub use doc::{ViewEntry, ViewPart, ViewPatchPlan, doc_styles};
pub use document::Document;
pub use error::Error;
pub use format::VerticalAlign;
pub use op::Op;
pub use usual_base::asset::{self, Assets, named_assets};
pub use usual_base::{
    Border, BorderEdge, BorderLines, BorderStyle, Change, Comment, ImageFormat, LinkAddress,
    LinkCell, LinkColumn, LinkError, LinkParagraph, LinkReference, LinkScalar, LinkState,
    LinkValue,
};
