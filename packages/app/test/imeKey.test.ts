// SPDX-License-Identifier: GPL-3.0-or-later
// Scripted typing with an input method on (spec, 2026-11-25): each press is a step, as the key pressed.
import { describe, expect, it } from 'vitest';
import { physicalKey } from '../src/actor/input.ts';

const k = (key: string, code: string, isComposing = false, shiftKey = false) => ({ key, code, isComposing, shiftKey });

describe('physicalKey', () => {
  it('leaves ordinary keys as they are', () => {
    expect(physicalKey(k('a', 'KeyA'))).toBe('a');
    expect(physicalKey(k('Enter', 'Enter'))).toBe('Enter');
    expect(physicalKey(k('Backspace', 'Backspace'))).toBe('Backspace');
  });
  it('gives an IME keystroke as the key pressed', () => {
    expect(physicalKey(k('Process', 'KeyK'))).toBe('k');
    expect(physicalKey(k('Process', 'KeyK', false, true))).toBe('K');
    expect(physicalKey(k('Process', 'Digit3'))).toBe('3');
    expect(physicalKey(k('Process', 'Space'))).toBe(' ');
    expect(physicalKey(k('Unidentified', 'KeyN', true))).toBe('n');
  });
  it('keeps a composed character the browser already gives', () => {
    expect(physicalKey(k('か', 'KeyK', true))).toBe('か');
  });
  it('leaves an IME key it cannot place as it came', () => {
    expect(physicalKey(k('Process', 'Backquote'))).toBe('Process');
  });
});
