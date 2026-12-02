import { describe, expect, it } from 'vitest';
import { paletteFromPixels } from '../src/analysis/imagePalette';
import { inkDropPoint, inkFinishes, inkFlight, inkStreamPoint, makeInkStreams, type FlowPoint } from '../src/effects/inkFlow';
import { entranceSchema } from '../src/content/schema';

const pixels = new Uint8Array([255, 0, 0, 255, 255, 0, 0, 255, 0, 0, 255, 255, 0, 255, 0, 0]);
const palette = paletteFromPixels(pixels, 4, 1);
const p = (): FlowPoint => ({ x: 0, y: 0, z: 0, radius: 0, flat: 0 });

describe('picture palette ink', () => {
  it('detached drops replay exactly, round off after launch and disappear before the reveal ends', () => {
    for (const s of makeInkStreams(palette, 1.25, 'mixed', 1.6)) {
      const birth = 0.16 + (s.seed % 3) * 0.025;
      const early = inkDropPoint(s, 0, 10, birth + 0.04, p());
      const late = inkDropPoint(s, 0, 10, birth + 0.22, p());
      expect(early.radius).toBeGreaterThan(0);
      expect(late.flat).toBeLessThan(early.flat);
      expect(inkDropPoint(s, 0, 10, birth + 0.04, p())).toEqual(early);
      for (let j = 0; j < 10; j++) {
        expect(inkDropPoint(s, j, 10, 0, p()).radius).toBe(0);
        expect(inkDropPoint(s, j, 10, 0.97, p()).radius).toBe(0);
        for (let t = 0; t <= 1; t += 0.01) {
          expect(Object.values(inkDropPoint(s, j, 10, t, p())).every(Number.isFinite)).toBe(true);
        }
      }
    }
  });
  it('uses only visible image colours with spatial origins and weights', () => {
    expect(palette).toHaveLength(2);
    expect(palette[0]!.rgb).toEqual([255, 0, 0]);
    expect(palette[1]!.rgb).toEqual([0, 0, 255]);
    expect(palette[0]!.u).toBeLessThan(palette[1]!.u);
    expect(palette[0]!.weight).toBeCloseTo(2 / 3);
  });
  it('handles empty, transparent and monochrome pictures without invented colours', () => {
    expect(paletteFromPixels([], 0, 0)).toEqual([]);
    expect(paletteFromPixels([255, 0, 0, 0], 1, 1)).toEqual([]);
    expect(paletteFromPixels([31, 31, 31, 255], 1, 1)[0]!.rgb).toEqual([31, 31, 31]);
    expect(makeInkStreams([], 1, 'mixed', 1)).toEqual([]);
  });
  it('anchors separated colour regions on real pixels, never their empty midpoint', () => {
    const data = new Uint8Array([220, 10, 10, 255, 0, 0, 0, 0, 220, 10, 10, 255]);
    const split = paletteFromPixels(data, 3, 1);
    expect(split[0]!.u).toBe(0.5); // The old centroid falls on a transparent pixel.
    for (const sample of split[0]!.samples!) {
      expect(sample.u).not.toBe(0.5);
      expect(sample.rgb).toEqual([220, 10, 10]);
      expect(sample.nearby).toEqual([220, 10, 10]);
    }
    for (const s of makeInkStreams(split, 1, 'mixed', 1)) {
      expect(s.x).not.toBe(0);
      expect(s.colour).toEqual([220, 10, 10]);
    }
  });
  it('samples local marbling from opaque neighbours without recolouring the source', () => {
    const colours = paletteFromPixels(pixels, 4, 1);
    for (const pigment of colours) for (const sample of pigment.samples!) {
      const i = (Math.floor(sample.v) * 4 + Math.floor(sample.u * 4)) * 4;
      expect(sample.rgb).toEqual(Array.from(pixels.slice(i, i + 3)));
      expect(sample.nearby).not.toEqual([0, 255, 0]); // Transparent pixels must not bleed in.
    }
  });
  it('mixes different widths and flow speeds without substituting palette colours', () => {
    const streams = makeInkStreams(palette, 1.25, 'mixed', 1);
    expect(new Set(streams.map((s) => s.kind)).size).toBe(3);
    expect(new Set(streams.map((s) => s.radius)).size).toBeGreaterThan(3);
    for (const stream of streams) expect(palette).toContain(stream.pigment);
  });
  it('size scales thickness and outward reach; heavy pours are thicker than splashes', () => {
    const small = makeInkStreams(palette, 1, 'pour', 0.4)[0]!;
    const large = makeInkStreams(palette, 1, 'pour', 1.6)[0]!;
    expect(large.radius).toBeCloseTo(small.radius * 4);
    expect(large.reach).toBeGreaterThan(small.reach);
    expect(small.radius).toBeGreaterThan(makeInkStreams(palette, 1, 'splash', 0.4)[0]!.radius);
  });
  it('is deterministic, rooted inside the picture, and reaches into real geometry depth', () => {
    const s = makeInkStreams(palette, 1.25, 'mixed', 1)[0]!;
    const a = inkStreamPoint(s, 0.7, 0.5, p());
    expect(inkStreamPoint(s, 0.7, 0.5, p())).toEqual(a);
    expect(a.z).toBeGreaterThan(0.1);
    const root = inkStreamPoint(s, 0, 0.5, p());
    expect(Math.abs(root.x)).toBeLessThan(0.5);
    expect(Math.abs(root.y)).toBeLessThan(1.25 / 2);
  });
  it('starts and ends without visible volume; stays finite across all modes and aspect ratios', () => {
    for (const mode of ['mixed', 'pour', 'ribbon', 'splash'] as const) for (const aspect of [0.2, 1.25, 5]) {
      for (const s of makeInkStreams(palette, aspect, mode, 1.6)) {
        expect(inkStreamPoint(s, 0.5, 0, p()).radius).toBe(0);
        expect(inkStreamPoint(s, 0.5, 1, p()).radius).toBe(0);
        for (let t = 0; t <= 1; t += 0.1) expect(Object.values(inkStreamPoint(s, t, t, p())).every(Number.isFinite)).toBe(true);
      }
    }
  });
  it('spreads in staggered waves and returns toward the picture, not just shrinking in place', () => {
    const s = makeInkStreams(palette, 1, 'ribbon', 1)[0]!;
    const peak = inkStreamPoint(s, 0.8, 0.5, p());
    const settling = inkStreamPoint(s, 0.8, 0.85, p());
    const ended = inkStreamPoint(s, 0.8, 1, p());
    expect(Math.hypot(settling.x - s.x, settling.y - s.y)).toBeLessThan(Math.hypot(peak.x - s.x, peak.y - s.y));
    expect(settling.z).toBeLessThan(peak.z);
    expect(settling.flat).toBeLessThan(peak.flat);
    expect(ended.x).toBe(s.x);
    expect(ended.y).toBe(s.y);
    expect(inkFlight(0.12, 1, 1)).not.toBe(inkFlight(0.12, 2, 1));
    for (let t = 0; t <= 1; t += 0.01) expect(inkFlight(t, 1, 1)).toBeGreaterThanOrEqual(0);
  });
  it('offers ordered non-metallic finishes without changing the palette', () => {
    expect(inkFinishes.wet.roughness).toBeLessThan(inkFinishes.satin.roughness);
    expect(inkFinishes.satin.roughness).toBeLessThan(inkFinishes.matte.roughness);
    expect(inkFinishes.wet.clearcoat).toBeGreaterThan(inkFinishes.matte.clearcoat);
  });
  it('validates flow controls and keeps old entrance settings compatible', () => {
    const base = { style: 'ink', duration: 2, lift: 0.1 };
    expect(entranceSchema.safeParse(base).success).toBe(true);
    expect(entranceSchema.safeParse({ ...base, flow: { mode: 'pour', size: 1.2 } }).success).toBe(true);
    for (const finish of ['wet', 'satin', 'matte']) {
      expect(entranceSchema.parse({ ...base, flow: { mode: 'ribbon', size: 1, finish } }).flow?.finish).toBe(finish);
    }
    expect(entranceSchema.safeParse({ ...base, flow: { finish: 'metal' } }).success).toBe(false);
    for (const flow of [{ mode: 'random', size: 1 }, { mode: 'pour', size: 8 }, { mode: 'splash', size: -1 }]) {
      expect(entranceSchema.safeParse({ ...base, flow }).success).toBe(false);
    }
  });
});
