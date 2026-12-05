// A page's status bar: the sites it may reach (decision 0023), opening their list; the width it
// is shown at; and full screen.

import { useEffect, useState } from 'react';

import { Icon } from '../ribbon/Icon.tsx';
import { useAllowedDomains } from './allowedSites.tsx';
import { DEVICE_WIDTHS, setPageView, usePageView } from './pageView.ts';

/** What the status bar says of the sites: none, or the first and how many more. */
function reaches(domains: readonly string[]): string {
  const [first] = domains;
  if (first === undefined) return 'No network';
  return domains.length === 1 ? `Reaches ${first}` : `Reaches ${first}, +${domains.length - 1}`;
}

function useFullScreen() {
  const [on, setOn] = useState(() => document.fullscreenElement !== null);
  useEffect(() => {
    const sync = () => setOn(document.fullscreenElement !== null);
    document.addEventListener('fullscreenchange', sync);
    return () => document.removeEventListener('fullscreenchange', sync);
  }, []);
  return on;
}

export function PageStatus() {
  const { device } = usePageView();
  const fullScreen = useFullScreen();
  const width = DEVICE_WIDTHS[device];
  const domains = useAllowedDomains();
  return (
    <div className="workbook-status x-status-bar" role="group" aria-label="Page status">
      <button
        type="button"
        className="x-bar-button page-reaches"
        aria-label={`Allowed Sites: ${domains.length === 0 ? 'none' : domains.join(', ')}`}
        data-tip={domains.length === 0 ? 'Allowed Sites' : domains.join(', ')}
        onPointerDown={(e) => e.preventDefault()}
        onClick={() => setPageView({ sites: true })}
      >
        <Icon icon="page:sites" size={16} />
        <span>{reaches(domains)}</span>
      </button>
      <span className="status-spacer" />
      <span className="x-status-text">
        {width === undefined ? 'Full width' : `${width} px wide`}
      </span>
      <button
        type="button"
        className="x-bar-button"
        aria-label={fullScreen ? 'Exit Full Screen' : 'Full Screen'}
        aria-pressed={fullScreen}
        data-tip={fullScreen ? 'Exit Full Screen' : 'Full Screen'}
        onPointerDown={(e) => e.preventDefault()}
        onClick={() => {
          if (document.fullscreenElement !== null) void document.exitFullscreen();
          else void document.documentElement.requestFullscreen?.().catch(() => undefined);
        }}
      >
        <Icon icon={fullScreen ? 'full-screen-exit' : 'full-screen'} size={16} />
      </button>
    </div>
  );
}
