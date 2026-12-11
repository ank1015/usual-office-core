import { may } from '../protection/policy.ts';
import { ProtectGroup } from '../protection/ManageProtection.tsx';
import { useFileInfo } from '../../editor/fileInfo.ts';
import { WorkbookStatistics } from '../bottom/WorkbookStatistics.tsx';
import { openCommentsPane } from '../comments/CommentsPane.tsx';
import {
  COMMENTS_PANE,
  deleteComments,
  selectedThreads,
  stepComment,
  threadsInOrder,
} from '../comments/navigate.ts';
import { insertComment, openThreadAt, threadsOf } from '../comments/threads.ts';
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
import { openSpelling } from '../proofing/SpellingPane.tsx';
import {
  Button,
  Group,
  MenuButton,
  type MenuEntry,
  RibbonTab,
} from '../../editor/ribbon/controls.tsx';
import './review.css';
import { closePane, openDialog, usePaneId } from './hosts.tsx';
import type { InScope } from '../scope.ts';
import { BuiltIn } from '../../extensions/BuiltIn.tsx';
import { useBuiltIn } from '../../extensions/registry.ts';

const statistics = (scope: InScope) =>
  openDialog(scope, (close) => <WorkbookStatistics close={close} />);

function noteEntries(editor: Editor, all: boolean): MenuEntry[] {
  const { row, col } = editor.selection.active;
  const has = noteAt(notesOf(editor), row, col) !== undefined;
  const selected = selectedNotes(editor).length > 0;
  return [
    {
      label: has ? 'Edit Note' : 'New Note',
      icon: has ? 'review:edit-note' : 'review:new-note',
      keywords: ['note', 'add note', 'insert note'],
      disabled: !may(editor, 'editObjects'),
      run: () => editNote(editor),
    },
    {
      label: 'Delete Note',
      icon: 'review:delete-note',
      disabled: !may(editor, 'editObjects') || !selected,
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
      icon: all ? 'checkmark' : 'review:show-all-notes',
      keywords: ['hide all notes'],
      // A radio item only while on, so that the menu reads as Excel's otherwise.
      checked: all || undefined,
      run: () => toggleAllNotes(editor),
    },
    {
      label: 'Convert Note to Comment',
      icon: 'review:convert-note',
      disabled: !may(editor, 'editObjects') || !selected,
      run: () => convertNotes(editor, 'selection'),
    },
    {
      label: 'Convert All Notes',
      icon: 'review:convert-all-notes',
      keywords: ['convert notes to comments'],
      disabled: !may(editor, 'editObjects') || !workbookHasNotes(editor),
      run: () => convertNotes(editor, 'all'),
    },
  ];
}

export function ReviewRibbon() {
  const editor = useEditor();
  const { all } = useNotes();
  const versionHistory = useFileInfo()?.versionHistory;
  // Show Changes and Version History are built-ins a host may replace (extensions/builtIns.ts).
  const changes = useBuiltIn('usual-office.changes');
  const versions = useBuiltIn('usual-office.version-history');
  const commentsOpen = usePaneId() === COMMENTS_PANE;
  const { row, col } = editor.selection.active;
  const hasNote = noteAt(notesOf(editor), row, col) !== undefined;
  const hasThread = openThreadAt(threadsOf(editor), row, col) !== undefined;
  const none = threadsInOrder(editor).length === 0;
  return (
    <RibbonTab label="Review tools">
      <BuiltIn name="usual-office.comments">
        <Group name="Comments">
          <Button
            label="New Comment"
            icon="review:new-comment"
            text
            disabled={!may(editor, 'editObjects') || (hasNote && !hasThread)}
            onClick={() => insertComment(editor)}
          />
          <Button
            label="Show Comments"
            icon="review:show-comments"
            text
            pressed={commentsOpen}
            onClick={() => (commentsOpen ? closePane(editor) : openCommentsPane(editor))}
          />
          <Button
            label="Previous Comment"
            icon="review:previous-comment"
            disabled={none}
            onClick={() => stepComment(editor, -1)}
          />
          <Button
            label="Next Comment"
            icon="review:next-comment"
            disabled={none}
            onClick={() => stepComment(editor, 1)}
          />
          <Button
            label="Delete Comment"
            icon="review:delete-comment"
            disabled={!may(editor, 'editObjects') || selectedThreads(editor).length === 0}
            onClick={() => deleteComments(editor)}
          />
        </Group>
      </BuiltIn>
      {changes || versions ? (
        <Group name="Changes">
          {changes ? (
            <Button
              label="Show Changes"
              icon="review:show-changes"
              text
              keywords={['changes', 'activity', 'who changed', 'edits']}
              onClick={() => showChanges(editor)}
            />
          ) : null}
          {versions ? (
            <Button
              label="Version History"
              icon="review:version-history"
              text
              disabled={!versionHistory}
              onClick={() => versionHistory?.()}
            />
          ) : null}
        </Group>
      ) : null}
      <Group name="Proofing">
        <Button
          label="Spelling"
          icon="review:spelling-statistics"
          shortcut="f7"
          text
          onClick={() => openSpelling(editor)}
        />
        <Button
          label="Workbook Statistics"
          icon="review:workbook-statistics"
          text
          onClick={() => statistics(editor)}
        />
      </Group>
      <ProtectGroup />
      <Group name="Notes">
        <MenuButton label="Notes" icon="review:notes" text menu={() => noteEntries(editor, all)} />
      </Group>
    </RibbonTab>
  );
}
