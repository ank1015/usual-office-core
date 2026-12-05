// Review, as Excel for the web's simplified ribbon has it (spec/reference/excel, 70–74): split
// buttons of an icon, a label and ⌄. Comment (New Comment, Show Comments, Previous, Next and
// Delete Comment) | Changes and History (Show Changes, Version History) | Spelling and Statistics
// (Workbook Statistics) | Notes (New or Edit Note, Delete Note, Previous and Next Note,
// Show/Hide Note, Show All Notes, Convert Note to Comment, Convert All Notes) | Protect. Spelling
// and Accessibility are left out for now. Each main part does its menu's first item.

import { ProtectGroup } from '../protection/ManageProtection.tsx';
import { WorkbookStatistics } from '../bottom/WorkbookStatistics.tsx';
import { openCommentsPane } from '../comments/CommentsPane.tsx';
import {
  deleteComments,
  selectedThreads,
  stepComment,
  threadsInOrder,
} from '../comments/navigate.ts';
import { insertComment } from '../comments/threads.ts';
import { type Editor, useEditor } from '../editor.tsx';
import { showChanges } from '../history/request.ts';
import {
  convertNotes,
  deleteNotes,
  editNote,
  noteAt,
  notesOf,
  selectedNotes,
  stepNote,
  toggleAllNotes,
  toggleNote,
  useNotes,
  workbookHasNotes,
} from '../notes/notes.ts';
import { Group, type MenuEntry, RibbonTab, SplitButton } from './controls.tsx';
import { openDialog } from './hosts.tsx';

const statistics = () => openDialog((close) => <WorkbookStatistics close={close} />);

function commentEntries(editor: Editor): MenuEntry[] {
  const none = threadsInOrder(editor).length === 0;
  return [
    {
      label: 'New Comment',
      icon: 'review:new-comment',
      run: () => insertComment(editor),
    },
    { label: 'Show Comments', icon: 'review:show-comments', run: openCommentsPane },
    {
      label: 'Previous Comment',
      icon: 'review:previous-comment',
      disabled: none,
      run: () => stepComment(editor, -1),
    },
    {
      label: 'Next Comment',
      icon: 'review:next-comment',
      disabled: none,
      run: () => stepComment(editor, 1),
    },
    {
      label: 'Delete Comment',
      icon: 'review:delete-comment',
      disabled: selectedThreads(editor).length === 0,
      run: () => deleteComments(editor),
    },
  ];
}

function changesEntries(): MenuEntry[] {
  return [
    {
      label: 'Show Changes',
      icon: 'review:show-changes',
      keywords: ['changes', 'activity', 'who changed', 'edits'],
      run: () => showChanges({ scope: 'workbook' }),
    },
  ];
}

function noteEntries(editor: Editor, all: boolean): MenuEntry[] {
  const { row, col } = editor.selection.active;
  const has = noteAt(notesOf(editor), row, col) !== undefined;
  const selected = selectedNotes(editor).length > 0;
  return [
    {
      label: has ? 'Edit Note' : 'New Note',
      icon: has ? 'review:edit-note' : 'review:new-note',
      keywords: ['note', 'add note', 'insert note'],
      run: () => editNote(editor),
    },
    {
      label: 'Delete Note',
      icon: 'review:delete-note',
      disabled: !selected,
      run: () => deleteNotes(editor),
    },
    { label: 'Previous Note', icon: 'review:previous-note', run: () => stepNote(editor, -1) },
    { label: 'Next Note', icon: 'review:next-note', run: () => stepNote(editor, 1) },
    {
      label: 'Show/Hide Note',
      icon: 'review:show-note',
      keywords: ['show note', 'hide note'],
      disabled: !has,
      run: () => toggleNote(editor),
    },
    {
      label: 'Show All Notes',
      icon: 'review:show-all-notes',
      keywords: ['hide all notes'],
      // A radio item only while on, so that the menu reads as Excel's otherwise.
      checked: all || undefined,
      run: () => toggleAllNotes(editor),
    },
    {
      label: 'Convert Note to Comment',
      icon: 'review:convert-note',
      disabled: !selected,
      run: () => convertNotes(editor, 'selection'),
    },
    {
      label: 'Convert All Notes',
      icon: 'review:convert-all-notes',
      keywords: ['convert notes to comments'],
      disabled: !workbookHasNotes(editor),
      run: () => convertNotes(editor, 'all'),
    },
  ];
}

export function ReviewRibbon() {
  const editor = useEditor();
  const { all } = useNotes();
  return (
    <RibbonTab label="Review tools">
      <Group name="Comments">
        <SplitButton
          label="Comment"
          icon="review:comment"
          text
          onClick={() => insertComment(editor)}
          menu={() => commentEntries(editor)}
        />
      </Group>
      <Group name="Changes">
        <SplitButton
          label="Changes and History"
          icon="review:changes-history"
          text
          onClick={() => showChanges({ scope: 'workbook' })}
          menu={() => changesEntries()}
        />
      </Group>
      <Group name="Proofing">
        <SplitButton
          label="Spelling and Statistics"
          icon="review:spelling-statistics"
          text
          onClick={statistics}
          menu={() => [
            { label: 'Workbook Statistics', icon: 'review:workbook-statistics', run: statistics },
          ]}
        />
      </Group>
      <Group name="Notes">
        <SplitButton
          label="Notes"
          icon="review:notes"
          text
          onClick={() => editNote(editor)}
          menu={() => noteEntries(editor, all)}
        />
      </Group>
      <ProtectGroup />
    </RibbonTab>
  );
}
