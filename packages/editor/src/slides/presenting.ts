// `SlideShow` (`@usual-office/editor/slides`): a slides tab that opens straight into its slide
// show, and tells its host when the show ends. The tab reads this from the tree it is shown in.

import { createContext } from 'react';

export type Presenting = {
  /** The slide the show starts at. Default: the first that is not hidden. */
  from?: string | undefined;
  /** The show ended: Escape, past its end page, or full screen left. */
  onEnd?: (() => void) | undefined;
};

export const PresentingContext = createContext<Presenting | undefined>(undefined);
