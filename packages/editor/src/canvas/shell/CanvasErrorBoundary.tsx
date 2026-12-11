// What a failing canvas shows instead of a blank page: the editor's error, with Try Again to
// draw it once more; a failing dialog closes and says why in a toast.
import { Component, type ReactNode } from 'react';

import { closeDialog } from '../../editor/ribbon/hosts.tsx';
import { showToast } from '../../editor/toast.tsx';
import type { EditorInstance } from '../../host.tsx';

export const CANVAS_FAILED = "This canvas couldn't be shown.";

type Props = {
  children: ReactNode;
  dialog?: boolean;
  /** The editor it is in, whose dialog closes; by default the one the person works in. */
  editor?: EditorInstance | undefined;
};

export class CanvasErrorBoundary extends Component<Props, { error: Error | undefined }> {
  override state: { error: Error | undefined } = { error: undefined };

  static getDerivedStateFromError(error: unknown): { error: Error } {
    return { error: error instanceof Error ? error : new Error(String(error)) };
  }

  override componentDidCatch(error: unknown): void {
    if (!this.props.dialog) return;
    showToast(error instanceof Error ? error.message : String(error), this.props.editor);
    closeDialog(this.props.editor);
    this.setState({ error: undefined });
  }

  override render(): ReactNode {
    const { error } = this.state;
    if (!error) return this.props.children;
    if (this.props.dialog) return null;
    return (
      <div role="alert" className="cv-error">
        <p>
          {CANVAS_FAILED} {error.message}
        </p>
        <button type="button" onClick={() => this.setState({ error: undefined })}>
          Try Again
        </button>
      </div>
    );
  }
}
