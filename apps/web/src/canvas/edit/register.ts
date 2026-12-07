// Element editing's part of the editor: its commands, the stage overlay, the layers panel's
// element rows and the HTML tab (CANVAS-EDIT).
import { actions } from '../actions.ts';
import { DesignPane } from '../design/DesignPane.tsx';
import { HtmlPane } from '../design/HtmlPane.tsx';
import { registerSlot } from '../slots.tsx';
import { elementActions } from './actions.ts';
import { clipboardActions } from './clipboard.ts';
import { LayerRows } from './LayerRows.tsx';
import { EditOverlay } from './Overlay.tsx';

export function register(): void {
  actions.register(...clipboardActions(), ...elementActions());
  registerSlot('stage.overlay', EditOverlay);
  registerSlot('layers.elements', LayerRows);
  registerSlot('right.design', DesignPane);
  registerSlot('right.html', HtmlPane);
}
