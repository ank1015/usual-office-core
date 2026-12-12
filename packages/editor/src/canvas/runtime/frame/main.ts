// The frame runtime (CANVAS-EDIT-001): the script that runs first in every frame's iframe, built
// into one function by ../vitePlugin.ts. Every module only declares; what the runtime sets up
// happens here, in this order. The channel pins what it relies on when its module is evaluated,
// ahead of all of this and of any design script. Each iframe evaluates the runtime anew, so the
// modules' values here are that frame's alone: no editor shares them with another.

import { installBleed } from './bleed.ts';
import { listen } from './channel.ts';
import { handle, started } from './commands.ts';
import { installFrameUpdates } from './updates.ts';
import { installLinks } from './links.ts';
import { installRelay } from './relay.ts';
import { installSheets } from './sheets.ts';
import { installText } from './text.ts';
import { installUsual } from './usual.ts';
import { watchEarly } from './morph.ts';

watchEarly();
installUsual();
installSheets();
installBleed();
installRelay();
installLinks();
installFrameUpdates();
installText();
// `uo:ready` at once, not on DOMContentLoaded, which a design script can stop (CANVAS-EDIT-002).
listen(started, handle);
