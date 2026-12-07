// The comments part (spec/canvas/comments.md, CANVAS-COMMENT-008 to -013): pins, the composer
// and threads over the stage, the Comments pane, and Shift+C.

import { actions } from '../actions.ts';
import { registerSlot } from '../slots.tsx';
import { CommentLayer } from './CommentLayer.tsx';
import { CommentsPane } from './CommentsPane.tsx';
import { commentState, setCommentState } from './store.ts';

export function register() {
  registerSlot('stage.overlay', CommentLayer);
  registerSlot('right.comments', CommentsPane);
  actions.register({
    id: 'view.comments',
    label: 'Comments',
    menu: 'view',
    section: 'show',
    order: 250,
    group: 'View',
    keys: ['Shift+c'],
    checked: ({ session }) => !commentState(session).hidden,
    run: ({ session }) => setCommentState(session, { hidden: !commentState(session).hidden }),
  });
}
