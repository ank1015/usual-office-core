import { describe, expect, it } from 'vitest';

import { parseInteractions, readEntry } from './interactions.ts';
import {
  checkInteraction,
  checkRect,
  historyStep,
  overlayPlacement,
  screenLayout,
  transitionFrames,
} from './playerRules.ts';

const attrs = (values: Record<string, string>) => parseInteractions((name) => values[name]);

describe('the parser', () => {
  it('reads the attribute form first, then the JSON entries, at most 20', () => {
    const json = JSON.stringify(
      Array.from({ length: 21 }, (_, i) => ({ on: 'click', action: `navigate:f${i}` })),
    );
    const list = attrs({
      'data-uo-on': 'hover',
      'data-uo-action': 'back',
      'data-uo-interactions': json,
    });
    expect(list).toHaveLength(20);
    expect(list[0]).toMatchObject({ trigger: 'hover', action: 'back' });
    expect(list[19]?.target).toBe('f18');
  });
  it('clamps delays and durations, and reads key:Space', () => {
    expect(readEntry({ on: 'delay:900000', action: 'back' })?.delay).toBe(600000);
    expect(readEntry({ on: 'key:Space', action: 'back' })?.key).toBe(' ');
    expect(readEntry({ on: 'click', action: 'back', duration: '9000' })?.duration).toBe(5000);
    expect(readEntry({ on: 'click', action: 'back', transition: 'zoom' })?.transition).toBe(
      'instant',
    );
  });
  it('refuses what it cannot use', () => {
    expect(readEntry({ on: 'click', action: 'url:javascript:alert(1)' })).toBeUndefined();
    expect(readEntry({ on: 'click', action: `navigate:${'a'.repeat(65)}` })).toBeUndefined();
    expect(readEntry({ on: 'wiggle', action: 'back' })).toBeUndefined();
    expect(readEntry({ on: 'click', action: 'navigate:../../x' })).toBeUndefined();
  });
  it('resolves overlay settings', () => {
    expect(readEntry({ on: 'click', action: 'overlay:m', position: 'top-right' })?.overlay).toEqual(
      {
        position: 'top-right',
        offset: { x: 0, y: 0 },
        closeOutside: true,
        backdrop: false,
      },
    );
    expect(
      readEntry({ on: 'click', action: 'overlay:m', position: 'anchor', offset: '20,99999' })
        ?.overlay?.offset,
    ).toEqual({ x: 20, y: 10000 });
    expect(
      readEntry({ on: 'click', action: 'overlay:m', offset: '20,99999' })?.overlay?.offset,
    ).toEqual({ x: 0, y: 0 });
    expect(
      attrs({
        'data-uo-on': 'click',
        'data-uo-action': 'overlay:m',
        'data-uo-overlay-backdrop': '',
      })[0]?.overlay?.backdrop,
    ).toBe(true);
  });
});

describe('what a screen posts', () => {
  it('is checked again', () => {
    expect(
      checkInteraction({
        trigger: 'click',
        action: 'navigate',
        target: '../../x',
        transition: 'instant',
        duration: 300,
      }),
    ).toBeUndefined();
    expect(
      checkInteraction({
        trigger: 'click',
        action: 'navigate',
        target: 'b',
        transition: 'dissolve',
        duration: 200,
      }),
    ).toMatchObject({ action: 'navigate', target: 'b', transition: 'dissolve', duration: 200 });
    expect(checkRect({ x: 1, y: 2, width: 3, height: Infinity })).toBeUndefined();
    expect(checkRect({ x: 1, y: 2, width: 3, height: 2e6 })).toBeUndefined();
  });
});

describe('scaling', () => {
  const phone = { width: 390, height: 844 };
  const screen = { w: 1440, h: 900 };
  it('fits without enlarging, and fills by covering', () => {
    expect(screenLayout(phone, screen, 'fit').scale).toBe(1);
    expect(screenLayout(phone, screen, 'fill').scale).toBeCloseTo(1440 / 390);
    expect(screenLayout(phone, screen, 'fit-width').scale).toBeCloseTo(1440 / 390);
    expect(screenLayout(phone, screen, 'responsive')).toEqual({
      width: 1440,
      height: 900,
      scale: 1,
    });
  });
});

describe('transitions', () => {
  it('slides a screen reached by slide-left out to the right going back', () => {
    const frames = transitionFrames('slide-left', true);
    expect(frames.outgoing.at(-1)).toEqual({ transform: 'translate(100%, 0%)' });
    expect(frames.outgoingOnTop).toBe(true);
  });
});

describe('overlays', () => {
  it('places an anchored one at its anchor, at the base scale', () => {
    const base = { left: 100, top: 50, width: 400, height: 800 };
    expect(
      overlayPlacement(
        'anchor',
        base,
        1,
        { width: 100, height: 100 },
        { w: 600, h: 900 },
        { x: 10, y: 40 },
      ),
    ).toEqual({ left: 110, top: 90 });
    expect(
      overlayPlacement(
        'bottom-center',
        base,
        1,
        { width: 100, height: 100 },
        { w: 600, h: 900 },
        undefined,
      ),
    ).toEqual({ left: 250, top: 750 });
  });
});

describe('history', () => {
  it('walks back through repeated frames by depth', () => {
    const stack = [
      { frame: 'a', depth: 0 },
      { frame: 'b', depth: 1 },
      { frame: 'a', depth: 2 },
    ];
    expect(historyStep(stack, { frame: 'b', depth: 1 })).toBe('back');
    expect(historyStep(stack, { frame: 'a', depth: 0 })).toBe('jump');
    expect(historyStep(stack, { frame: 'a', depth: 2 })).toBe('none');
  });
});
