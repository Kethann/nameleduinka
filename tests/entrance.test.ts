import { describe, expect, it } from 'vitest';
import { entranceSchema, type Entrance } from '../src/content/schema';
import { entranceAt, entranceFor } from '../src/scene/entrance';

const ink: Entrance = { style: 'ink', duration: 2, lift: 0.08 };

describe('video entrance', () => {
  it('defaults regular posters to ink and preserves card windows', () => {
    expect(entranceFor({ video: { src: 'a.mp4', loop: true } }).style).toBe('ink');
    expect(entranceFor({ video: { src: 'a.mp4', loop: true, rect: { x: 0, y: 0, width: 1, height: 1 } } }).style).toBe('none');
  });
  it('honours an explicit plain or brush choice', () => {
    for (const style of ['none', 'brush'] as const) {
      expect(entranceFor({ video: { src: 'a.mp4', loop: true, entrance: { ...ink, style } } }).style).toBe(style);
    }
  });
  it('starts hidden and flat, then finishes at the configured depth', () => {
    expect(entranceAt(0, ink)).toEqual({ progress: 0, lift: 0, layers: 0 });
    expect(entranceAt(2, ink)).toEqual({ progress: 1, lift: 0.08, layers: 1 });
    expect(entranceAt(Infinity, ink)).toEqual(entranceAt(2, ink));
  });
  it('keeps pause/resume deterministic and clamps negative or late times', () => {
    expect(entranceAt(1, ink)).toEqual(entranceAt(1, ink));
    expect(entranceAt(-2, ink)).toEqual(entranceAt(0, ink));
    expect(entranceAt(20, ink)).toEqual(entranceAt(2, ink));
    let previous = 0;
    for (let t = 0; t < 2; t += 0.05) {
      const frame = entranceAt(t, ink);
      expect(frame.lift).toBeGreaterThanOrEqual(previous);
      expect(frame.layers).toBeGreaterThanOrEqual(0);
      expect(frame.layers).toBeLessThanOrEqual(1);
      previous = frame.lift;
    }
  });
  it('plain video has no masking delay or forward lift', () => {
    expect(entranceAt(0, { ...ink, style: 'none' })).toEqual({ progress: 1, lift: 0, layers: 1 });
  });
  it('validates settings, rejecting excessive lift, invalid times and unknown styles', () => {
    expect(entranceSchema.safeParse(ink).success).toBe(true);
    for (const patch of [{ lift: 1 }, { duration: 0 }, { duration: Infinity }, { style: 'script' }]) {
      expect(entranceSchema.safeParse({ ...ink, ...patch }).success).toBe(false);
    }
  });
});
