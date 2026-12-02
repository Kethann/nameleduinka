import { describe, expect, it } from 'vitest';
import { makePigmentMotes, pigmentFlight } from '../src/effects/pigment';
const palette = [{ rgb: [200, 30, 10] as [number, number, number], u: 0.5, v: 0.5, weight: 1,
  samples: [{ u: 0.2, v: 0.8, rgb: [190, 25, 8] as [number, number, number], nearby: [210, 40, 12] as [number, number, number] }] }];
describe('source-pigment splash choreography', () => {
  it('uses real source pixels, deterministic forms and bounded high/low counts', () => {
    for (const low of [true, false]) for (const kind of ['splash', 'smoke', 'mist'] as const) {
      const motes = makePigmentMotes(palette, 1.25, 'mixed', 1, kind, low);
      expect(motes).toEqual(makePigmentMotes(palette, 1.25, 'mixed', 1, kind, low));
      expect(motes.length).toBeLessThanOrEqual(low ? 140 : 420);
      expect(new Set(motes.map((m) => m.form)).size).toBe(5);
      for (const m of motes) {
        expect(m.origin[0]).toBeCloseTo(-0.3);
        expect(m.origin[1]).toBeCloseTo(-0.375);
        expect(m.colour).toEqual(palette[0]!.samples[0]!.rgb);
        expect([...m.origin, ...m.travel, m.size, m.aspect].every(Number.isFinite)).toBe(true);
      }
    }
    expect(makePigmentMotes([], 1, 'mixed', 1, 'splash', false)).toEqual([]);
  });
  it('scales size and depth together, preserves saved modes, and returns before video is clear', () => {
    for (const mode of ['mixed', 'pour', 'ribbon', 'splash'] as const) {
      const small = makePigmentMotes(palette, 1, mode, 0.4, 'splash', false);
      const large = makePigmentMotes(palette, 1, mode, 1.6, 'splash', false);
      expect(large[0]!.size).toBeCloseTo(small[0]!.size * 4);
      expect(large[0]!.travel[2]).toBeCloseTo(small[0]!.travel[2] * 4);
      for (const m of large) {
        expect(pigmentFlight(0, m.seed)).toBe(0);
        expect(pigmentFlight(0.5, m.seed)).toBe(1);
        expect(pigmentFlight(1, m.seed)).toBe(0);
        expect(pigmentFlight(0.9, m.seed)).toBeLessThan(pigmentFlight(0.6, m.seed));
      }
    }
  });
});
