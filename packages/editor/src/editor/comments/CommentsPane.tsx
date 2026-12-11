import { DocumentComments } from '../../doc/review/comments.tsx';
import { openPane } from '../ribbon/hosts.tsx';
export function openCommentsPane() {
  openPane({ id: 'comments', title: 'Comments', render: () => <DocumentComments /> });
}
export const CONTROLS = 'button, textarea, input, [role="menu"], [role="dialog"]';
