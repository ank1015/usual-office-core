import { load } from '@usual-office/core';
// A page that runs the frame runtime on its own, for the browser tests (spec/acceptance/
// canvas-runtime.spec.ts): frames of a real canvas session as iframes through the real frame
// host, with no editor around them. `window.uoHarness` drives it.

import { Canvas, type Op } from '@usual-office/core/canvas';

import { frameHost } from '../frames/host.ts';
import { CanvasSession, localAuthor } from '../session.ts';
import type { RequestType, Reply } from './protocol.ts';
import { register } from './register.ts';

await Promise.all([load({ engines: ['book'] }), load({ engines: ['canvas'] })]);
register();
const session = new CanvasSession(Canvas.create(), { author: localAuthor('Tester') });
const host = frameHost(session);
const events: { frame: string; message: unknown }[] = [];
const EVENTS = [
  'uo:frame-updated',
  'uo:key',
  'uo:wheel',
  'uo:text-state',
  'uo:edit-ended',
  'uo:esc',
  'uo:follow',
  'uo:bleed',
  'uo:commit',
];

type Box = { x?: number; y?: number; width?: number; height?: number; standalone?: boolean };

const harness = {
  session,
  host,
  events,
  /** Adds a frame and shows it as an iframe at its place. */
  add(id: string, html: string, box: Box = {}): Promise<void> {
    const { x = 0, y = 0, width = 400, height = 300, standalone } = box;
    session.apply([
      {
        type: 'addFrame',
        id,
        page: session.view.page,
        x,
        y,
        width,
        height,
        html,
        ...(standalone ? { standalone } : {}),
      },
    ] as Op[]);
    const bus = host.bus(id);
    for (const type of EVENTS) bus.on(type, (message) => events.push({ frame: id, message }));
    const iframe = document.createElement('iframe');
    iframe.setAttribute('sandbox', 'allow-scripts');
    iframe.title = id;
    iframe.name = id;
    iframe.style.cssText = `position:absolute;left:${x}px;top:${y}px;width:${width}px;height:${height}px;border:0`;
    const initial = host.renderInitial(id);
    iframe.srcdoc = initial.srcDoc;
    document.body.append(iframe);
    // A standalone frame's iframe grows by the bleed its strokes need (CANVAS-EDIT-001).
    bus.on('uo:bleed', (message) => {
      const px = Number(message['px']) || 0;
      iframe.style.left = `${x - px}px`;
      iframe.style.top = `${y - px}px`;
      iframe.style.width = `${width + 2 * px}px`;
      iframe.style.height = `${height + 2 * px}px`;
      bus.send({ type: 'uo:view', bleed: px });
    });
    host.attach(id, iframe.contentWindow, initial);
    return new Promise((resolve) => {
      if (bus.ready) resolve();
      const stop = bus.onReady(() => {
        stop();
        resolve();
      });
    });
  },
  request<K extends RequestType>(
    frame: string,
    type: K,
    fields: Record<string, unknown> = {},
  ): Promise<Reply<K> | null> {
    return host.bus(frame).request<Reply<K>>(type, fields);
  },
  send(frame: string, message: { type: string; [field: string]: unknown }): void {
    host.bus(frame).send(message);
  },
  apply(ops: Op[], join?: string): boolean {
    return session.apply(ops, join === undefined ? {} : { join }) !== undefined;
  },
  /** Applies a batch as a link's update does: left out of the history. */
  update(ops: Op[]): boolean {
    return session.apply(ops, { undo: false }) !== undefined;
  },
  frameHtml(frame: string): string {
    return session.canvas.frameHtml(frame);
  },
  undo: () => session.undo(),
};

Object.assign(window, { uoHarness: harness });
