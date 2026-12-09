//! Local document editing, native files and Word interchange.
#![recursion_limit = "1024"]
mod border;
mod comments;
mod doc;
mod document;
mod error;
mod format;
mod image;
use usual_ooxml as ooxml;
mod op;
mod validate;
pub use border::{Border, BorderEdge, BorderLines, BorderStyle};
pub use comments::{Comment, CommentThread};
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
    UnderlineStyle, ViewEntry, ViewPart, doc_styles,
};
#[cfg(feature = "files")]
pub use doc::{DocxLeftOut, DocxRead, doc_from_docx};
pub use document::{Document, named_assets};
pub use error::Error;
pub use format::{Change, VerticalAlign};
pub use image::ImageFormat;
pub use op::Op;
/// A picture's bytes as an asset (CHANGE-ASSET-001).
pub use usual_ooxml::asset::{self, Assets};
