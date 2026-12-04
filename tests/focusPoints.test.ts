import { describe, expect, it } from 'vitest';
import { focusPointsFromPixels, GRID } from '../src/features/liquid-paint-vfx/engine/focusPoints';

/** A dark street-like background with coloured "people" painted as blobs. */
function scene(people: { x: number; y: number; r: number; rgb: [number, number, number] }[]) {
  const px = new Uint8ClampedArray(GRID * GRID * 4);
  for (let y = 0; y < GRID; y++) for (let x = 0; x < GRID; x++) {
    const i = (y * GRID + x) * 4;
    let rgb: [number, number, number] = [70, 74, 80];
    for (const p of people) if (Math.hypot((x + 0.5) / GRID - p.x, (y + 0.5) / GRID - p.y) < p.r) rgb = p.rgb;
    px.set([...rgb, 255], i);
  }
  return px;
}
const near = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.hypot(a.x - b.x, a.y - b.y) < 0.15;

describe('finding the two subjects for the spirit echoes', () => {
  it('finds both people in a two-person picture, one per echo', () => {
    const hulk = { x: 0.35, y: 0.5, r: 0.17, rgb: [90, 150, 70] as [number, number, number] };
    const ghost = { x: 0.78, y: 0.45, r: 0.12, rgb: [210, 205, 200] as [number, number, number] };
    const [a, b] = focusPointsFromPixels(scene([hulk, ghost]));
    expect([a, b].some((p) => near(p, hulk))).toBe(true);
    expect([a, b].some((p) => near(p, ghost))).toBe(true);
  });
  it('keeps the two focus points apart even with one subject', () => {
    const [a, b] = focusPointsFromPixels(scene([{ x: 0.5, y: 0.5, r: 0.2, rgb: [230, 80, 60] }]));
    expect(near(a, { x: 0.5, y: 0.5 })).toBe(true);
    expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThanOrEqual(0.3);
  });
  it('splits a flat picture left and right instead of failing', () => {
    const [a, b] = focusPointsFromPixels(scene([]));
    expect(a.x).toBeLessThan(0.5);
    expect(b.x).toBeGreaterThan(0.5);
  });
});
