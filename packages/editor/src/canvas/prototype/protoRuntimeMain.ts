// A player screen's runtime as a script of its own, which the editor's build emits as a file
// (runtime/vitePlugin.ts): the screen loads it by URL, so a page's strict policy allows it.
import { interactionParser } from './interactions.ts';
import { protoRuntime } from './protoRuntime.ts';

protoRuntime(interactionParser);
