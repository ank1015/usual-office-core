// Where each part of the editor registers its commands, panes and frame runtime: each part
// exports a `register` function that calls `actions.register`, `registerSlot` and
// `setFrameRuntime`. Each builder adds its own line here.
import { register as registerAssets } from './assets/register.tsx';
import { register as registerComments } from './comments/register.tsx';
import { register as registerEdit } from './edit/register.ts';
import { register as registerIo } from './io/register.tsx';
import { register as registerLinks } from './links/register.tsx';
import { register as registerPresence } from './presence.tsx';
import { register as registerPrototype } from './prototype/register.tsx';
import { register as registerRuntime } from './runtime/register.ts';
import { register as registerStage } from './stage/actions.ts';
import { register as registerTokens } from './tokens/register.tsx';

// Shared by every editor on the page: the parts register their commands and slots once.
let registered = false;

/** Registers every part once, before the first canvas editor shows. */
export function registerParts(): void {
  if (registered) return;
  registered = true;
  registerStage();
  registerRuntime();
  registerEdit();
  registerIo();
  registerPrototype();
  registerTokens();
  registerAssets();
  registerComments();
  registerLinks();
  registerPresence();
}
