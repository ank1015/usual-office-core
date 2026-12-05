import { describe, expect, it } from 'vitest';

import { COMMON_EQUATIONS, STRUCTURES } from './equationGallery.ts';
import { linearEquation } from './math.ts';

describe('Equation Tools gallery', () => {
  it('writes every structure and common equation in a form the box reads', () => {
    const all = [
      ...STRUCTURES.flatMap((kind) => [kind.icon, ...kind.items]),
      ...COMMON_EQUATIONS.map(([, linear]) => linear),
    ];
    for (const linear of all) expect(() => linearEquation(linear), linear).not.toThrow();
  });
});
