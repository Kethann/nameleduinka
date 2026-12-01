import { describe, expect, it } from 'vitest';
import { pickOnsets, pickPeaks, recipeFromAnalysis, type VideoAnalysis } from '../src/analysis/recipeFromAnalysis';

const frames = (n: number, fn: (t: number) => Partial<VideoAnalysis['frames'][number]>) =>
  Array.from({ length: n }, (_, i) => ({ t: i * 0.2, brightness: 0.3, warmth: 0, motion: 0.01, hotU: 0.5, hotV: 0.5, ...fn(i * 0.2) }));

describe('recipe from analysis', () => {
  it('fire-like loud moment gives embers (and smoke) at the hot spot', () => {
    const a: VideoAnalysis = {
      duration: 8,
      beats: [1, 2, 3, 4],
      peaks: [3],
      cuts: [],
      frames: frames(40, (t) => (Math.abs(t - 3) < 0.3 ? { warmth: 0.4, brightness: 0.7, hotU: 0.3, hotV: 0.7 } : {})),
      palette: ['#ff8800', '#3366ff'],
    };
    const { recipe, moments } = recipeFromAnalysis(a);
    const embers = recipe.effects.find((e) => e.type === 'embers')!;
    expect(embers).toBeTruthy();
    expect(embers.origin.u).toBeCloseTo(0.3);
    expect(embers.origin.v).toBeCloseTo(0.7);
    expect(embers.time.start).toBeLessThanOrEqual(3);
    expect(recipe.effects.some((e) => e.type === 'smoke')).toBe(true);
    expect(recipe.beats).toEqual([1, 2, 3, 4]);
    expect(moments[0]!.what).toMatch(/fire/);
  });

  it('movement gives flowing paint; cuts give a bounce; result always validates', () => {
    const a: VideoAnalysis = {
      duration: 6,
      beats: [],
      peaks: [],
      cuts: [4],
      frames: frames(30, (t) => ({ motion: t > 1 && t < 3 ? 0.2 : 0.02 })),
      palette: [],
    };
    const { recipe } = recipeFromAnalysis(a);
    expect(recipe.effects.some((e) => e.type === 'paint')).toBe(true);
    expect(recipe.effects.some((e) => e.type === 'elastic')).toBe(true);
    for (const e of recipe.effects) expect(e.time.end).toBeLessThanOrEqual(6);
  });

  it('a calm video still gets something gentle', () => {
    const { recipe } = recipeFromAnalysis({ duration: 5, beats: [], peaks: [], cuts: [], frames: frames(25, () => ({})), palette: [] });
    expect(recipe.effects.length).toBe(1);
  });

  it('finds onsets and the loudest peaks in an energy envelope', () => {
    const env = new Float32Array(400).fill(0.05);
    for (const k of [50, 100, 150, 200, 250, 300]) env[k] = 1; // a hit every second (hop 20 ms)
    env[200] = 3;
    const onsets = pickOnsets(env, 0.02);
    expect(onsets.length).toBe(6);
    expect(onsets[0]).toBeCloseTo(1);
    const peaks = pickPeaks(env, 0.02, 2);
    expect(peaks).toContain(4);
    expect(peaks.length).toBe(2);
  });
});
