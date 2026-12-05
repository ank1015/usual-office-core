//! Local document editing, native files and Word interchange.
mod border;
mod comments;
mod doc;
mod document;
mod error;
mod format;
mod image;
mod ooxml;
mod op;
mod validate;
pub use border::{Border, BorderEdge, BorderLines, BorderStyle};
pub use comments::{Comment, CommentThread};
pub use doc::{
    Bookmark, CaptionLabel, Doc, DocAfter, DocBlock, DocBody, DocBorder, DocBorderDisplay,
    DocBorderEffect, DocBorderSide, DocBorderStyle, DocCell, DocCellChanges, DocColumns,
    DocLineNumbers, DocMargins, DocNote, DocObject, DocPage, DocPageChanges, DocPart,
    DocPictureSize, DocPlace, DocRange, DocRow, DocStyle, DocTable, DocTableChanges, DocTableStyle,
    DocxLeftOut, DocxRead, LETTER, LineNumberRestart, LineRule, ListLevel, ListNumbering,
    MarginStory, MarginVariant, MarkChanges, Marks, NoteFormat, NoteKind, NoteOptions,
    NotePlacement, NoteRestart, NumberingFormat, PageNumberFormat, Paragraph, ParagraphAlign,
    ParagraphBorders, ParagraphChanges, ParagraphList, ReferenceDisplay, ResolvedAnchor, Run,
    SectionOptions, SectionStart, SplitCellIds, Suggestion, TabAlignment, TabLeader, TabStop,
    TextScript, Toc, TocEntry, TocOptions, doc_from_docx, doc_styles,
};
pub use document::Document;
pub use error::Error;
pub use format::{Change, VerticalAlign};
pub use image::ImageFormat;
pub use op::Op;
