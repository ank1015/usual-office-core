import './skeleton.css';
import { iconUrl } from './assets.ts';

const LIST_WIDTHS = ['54%', '38%', '62%', '46%'] as const;

export function HomeListSkeleton() {
  return (
    <div className="uo-list-skel" aria-busy="true" aria-label="Loading workbooks">
      {LIST_WIDTHS.map((width, i) => (
        <div key={i} className="uo-list-skel-row">
          <div className="uo-list-skel-name">
            <span className="uo-skel" style={{ width: 27, height: 29 }} />
            <span className="uo-skel" style={{ width, height: 14 }} />
          </div>
          <span className="uo-skel" style={{ width: '44%', height: 12 }} />
          <span />
        </div>
      ))}
    </div>
  );
}

export function HomeShellSkeleton() {
  return (
    <div className="uo-workspace uo-home-skel" aria-busy="true" aria-label="Loading workspace">
      <header className="uo-home-skel-header">
        <div className="uo-home-skel-brand">
          <img src={iconUrl} width="25" height="25" alt="" />
          Usual Office
        </div>
        <span className="uo-skel uo-home-skel-search" />
      </header>
      <main className="uo-home-skel-main">
        <div className="uo-home-skel-title">
          <span className="uo-skel" style={{ width: 124, height: 26 }} />
          <div className="uo-home-skel-actions">
            <span className="uo-skel" style={{ width: 132, height: 36, borderRadius: 8 }} />
            <span className="uo-skel" style={{ width: 90, height: 36, borderRadius: 8 }} />
          </div>
        </div>
        <HomeListSkeleton />
      </main>
    </div>
  );
}

export function EditorShellSkeleton() {
  return (
    <div className="uo-editor-skel" aria-busy="true" aria-label="Loading workbook">
      <header className="uo-editor-skel-header">
        <img src={iconUrl} width="24" height="24" alt="" />
        <span className="uo-skel" style={{ width: 180, height: 18 }} />
        <span className="uo-skel" style={{ width: 96, height: 14, marginLeft: 'auto' }} />
      </header>
      <div className="uo-editor-skel-ribbon">
        <div className="uo-editor-skel-tabs">
          <span className="uo-skel" style={{ width: 42, height: 14 }} />
          <span className="uo-skel" style={{ width: 48, height: 14 }} />
          <span className="uo-skel" style={{ width: 52, height: 14 }} />
          <span className="uo-skel" style={{ width: 56, height: 14 }} />
        </div>
        <div className="uo-editor-skel-tools">
          <span className="uo-skel" style={{ width: 112, height: 24 }} />
          <span className="uo-skel" style={{ width: 84, height: 24 }} />
          <span className="uo-skel" style={{ width: 140, height: 24 }} />
          <span className="uo-skel" style={{ width: 96, height: 24 }} />
        </div>
      </div>
      <div className="uo-editor-skel-surface">
        <div className="uo-editor-skel-page">
          <span className="uo-skel" style={{ width: '42%', height: 24 }} />
          <span className="uo-skel" style={{ width: '92%', height: 13 }} />
          <span className="uo-skel" style={{ width: '86%', height: 13 }} />
          <span className="uo-skel" style={{ width: '74%', height: 13 }} />
        </div>
      </div>
      <div className="uo-editor-skel-status">
        <span className="uo-skel" style={{ width: 110, height: 14 }} />
        <span className="uo-skel" style={{ width: 72, height: 14 }} />
      </div>
    </div>
  );
}

export function SlidesSkeleton() {
  return (
    <div className="uo-slides-skel">
      <div className="uo-slides-skel-strip">
        <span className="uo-skel uo-slides-skel-thumb" />
        <span className="uo-skel uo-slides-skel-thumb" />
        <span className="uo-skel uo-slides-skel-thumb" />
      </div>
      <div className="uo-slides-skel-stage">
        <div className="uo-slides-skel-slide">
          <span className="uo-skel" style={{ width: '58%', height: 28 }} />
          <span className="uo-skel" style={{ width: '84%', height: 14 }} />
          <span className="uo-skel" style={{ width: '72%', height: 14 }} />
        </div>
      </div>
    </div>
  );
}

export function CanvasSkeleton() {
  return (
    <div className="uo-canvas-skel">
      <div className="uo-canvas-skel-pane left">
        <span className="uo-skel" style={{ width: '55%', height: 14 }} />
        <span className="uo-skel" style={{ width: '88%', height: 24 }} />
        <span className="uo-skel" style={{ width: '76%', height: 24 }} />
        <span className="uo-skel" style={{ width: '82%', height: 24 }} />
      </div>
      <div className="uo-canvas-skel-stage">
        <div className="uo-canvas-skel-frame">
          <span className="uo-skel" style={{ width: '48%', height: 22 }} />
          <span className="uo-skel" style={{ width: '100%', height: 120 }} />
          <span className="uo-skel" style={{ width: '70%', height: 14 }} />
        </div>
      </div>
      <div className="uo-canvas-skel-pane right">
        <span className="uo-skel" style={{ width: '50%', height: 14 }} />
        <span className="uo-skel" style={{ width: '100%', height: 32 }} />
        <span className="uo-skel" style={{ width: '100%', height: 32 }} />
        <span className="uo-skel" style={{ width: '80%', height: 24 }} />
      </div>
    </div>
  );
}
