// SPDX-License-Identifier: GPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import { rectFit } from '../src/actor/input.ts';

describe('rectFit: a contained stage from its drawn box', () => {
  it('takes the place and the scale of the device element', () => {
    expect(rectFit({ left: 120, top: 48, width: 195 }, 390)).toEqual({ scale: 0.5, x: 120, y: 48 });
  });
  it('a device with no width keeps scale 1', () => {
    expect(rectFit({ left: 0, top: 0, width: 0 }, 0)).toEqual({ scale: 1, x: 0, y: 0 });
  });
});
