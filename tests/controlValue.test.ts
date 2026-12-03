import { describe, expect, it } from 'vitest';
import { controlValue } from '../src/content/controlValue';

describe('precision controls', () => {
  it('clamps values and snaps to slider steps without floating point residue', () => {
    expect(controlValue('99', 0, -3, 3, 0.05)).toBe(3);
    expect(controlValue('-99', 0, -3, 3, 0.05)).toBe(-3);
    expect(controlValue('0.326', 0, -3, 3, 0.05)).toBe(0.35);
    expect(controlValue('0.95', 1, 0.2, 2, 0.05)).toBe(0.95);
  });
  it('keeps the previous valid setting for unfinished or invalid edits', () => {
    for (const text of ['', ' ', '-', 'NaN', 'Infinity', '1e999', 'oops']) {
      expect(controlValue(text, 0.4, -3, 3, 0.05)).toBe(0.4);
    }
  });
});
