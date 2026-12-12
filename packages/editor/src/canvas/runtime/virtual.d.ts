declare module 'virtual:canvas-runtime' {
  // Where each script a canvas's frames run is served, as an absolute URL: each is built into
  // one classic script by vitePlugin.ts.
  /** The frame runtime (frame/main.ts). */
  export const frame: string;
  /** A player screen's (prototype/protoRuntimeMain.ts). */
  export const prototype: string;
  /** An export's off-screen frame's (io/exportRuntimeMain.ts). */
  export const exported: string;
}
