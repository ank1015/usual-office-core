// The comments part (spec/canvas/comments.md, CANVAS-COMMENT-008 to -013): pins, the composer
// and threads over the stage, the Comments pane, and Shift+C.

import { actions } from '../actions.ts';
import { registerSlot } from '../slots.tsx';
import { CommentLayer } from './CommentLayer.tsx';
import { CommentsPane } from './CommentsPane.tsx';
import { commentState, setCommentState } from './store.ts';
import { isBuiltIn, useBuiltIn } from '../../extensions/registry.ts';
import type { SlotProps } from '../slots.tsx';

export function register() {
  registerSlot('stage.overlay', BuiltInCommentLayer);
  registerSlot('right.comments', BuiltInCommentsPane);
  actions.register({
    id: 'view.comments',
    label: 'Comments',
    menu: 'view',
    section: 'show',
    order: 250,
    group: 'View',
    keys: ['Shift+c'],
    hidden: ({ session }) => !isBuiltIn(session.editor, 'usual-office.comments'),
    checked: ({ session }) => !commentState(session).hidden,
    run: ({ session }) => setCommentState(session, { hidden: !commentState(session).hidden }),
  });
}

// Shown while the built-in comments are installed (extensions/builtIns.ts).
function BuiltInCommentLayer(props: SlotProps) {
  return useBuiltIn('usual-office.comments') ? <CommentLayer {...props} /> : null;
}
function BuiltInCommentsPane(props: SlotProps) {
  return useBuiltIn('usual-office.comments') ? <CommentsPane {...props} /> : null;
}
