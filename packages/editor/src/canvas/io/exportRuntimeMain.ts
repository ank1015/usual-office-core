// An export's runtime as a script of its own, which the editor's build emits as a file
// (runtime/vitePlugin.ts): the frame loads it by URL, so a page's strict policy allows it.
import { exportRuntime } from './exportRuntime.ts';

exportRuntime();
