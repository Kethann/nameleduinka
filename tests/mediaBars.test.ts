import { describe, expect, it } from 'vitest';
import { findContentRect, mergeCrop } from '../src/features/liquid-paint-vfx/engine/mediaBars';

/** A w×h RGBA frame: black bars of the given size, a bright noisy picture inside. */
function frame(w: number, h: number, bars: { left?: number; right?: number; top?: number; bottom?: number }, inner = 160) {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const bar = x < (bars.left ?? 0) || x >= w - (bars.right ?? 0) || y < (bars.top ?? 0) || y >= h - (bars.bottom ?? 0);
    const v = bar ? 4 : inner + ((x * 7 + y * 13) % 40);
    data.set([v, v, v, 255], (y * w + x) * 4);
  }
  return data;
}

describe('black bar detection', () => {
  it('keeps a frame without bars whole', () => {
    expect(findContentRect(frame(48, 48, {}), 48, 48)).toEqual([0, 0, 1, 1]);
  });
  it('cuts a dark strip on the right edge and letterbox bars (y up)', () => {
    const r = findContentRect(frame(48, 48, { right: 6, top: 5, bottom: 5 }), 48, 48)!;
    expect(r[0]).toBe(0);
    expect(r[2]).toBeLessThan(1 - 6 / 48 + 0.001);
    expect(r[2]).toBeGreaterThan(0.8);
    expect(r[1]).toBeGreaterThan(5 / 48 - 0.001);
    expect(r[3]).toBeLessThan(1 - 5 / 48 + 0.001);
  });
  it('never cuts more than 22% from a side and ignores single dark lines', () => {
    const r = findContentRect(frame(48, 48, { left: 30 }), 48, 48)!;
    expect(r[0]).toBeLessThanOrEqual(0.22);
    expect(findContentRect(frame(48, 48, { left: 1 }), 48, 48)![0]).toBe(0);
  });
  it('does not judge a frame that is nearly all dark', () => {
    expect(findContentRect(frame(48, 48, { left: 48 }), 48, 48)).toBeNull();
  });
  it('keeps the smallest cut across video frames', () => {
    expect(mergeCrop([0.1, 0.1, 0.9, 0.9], [0, 0.12, 0.95, 0.85])).toEqual([0, 0.1, 0.95, 0.9]);
    expect(mergeCrop(null, null)).toBeNull();
    expect(mergeCrop([0.1, 0, 1, 1], null)).toEqual([0.1, 0, 1, 1]);
  });
});
