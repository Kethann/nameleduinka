import { parseRecipe, type Effect, type Recipe } from '../effects/recipe';

/**
 * Turns a video analysis into an effect recipe, with plain rules (no AI, no
 * cost). The creator reviews and edits the result before publishing; an AI
 * assistant can refine it further.
 */

export interface FrameStat {
  /** Seconds. */
  t: number;
  /** 0..1 average brightness. */
  brightness: number;
  /** -1..1: positive = warm (reds, oranges), negative = cool (blues). */
  warmth: number;
  /** 0..1 average change from the previous sampled frame. */
  motion: number;
  /** Where the brightest/warmest area is: u 0..1 left→right, v 0..1 top→bottom. */
  hotU: number;
  hotV: number;
}

export interface VideoAnalysis {
  duration: number;
  /** Onset times (s), sorted. */
  beats: number[];
  /** Loudest moments (s), sorted by time. */
  peaks: number[];
  /** Hard cuts between shots (s). */
  cuts: number[];
  frames: FrameStat[];
  /** Main colours, most prominent first, as #rrggbb. */
  palette: string[];
}

export interface Moment {
  t: number;
  what: string;
}

const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);
const r2 = (v: number) => Math.round(v * 100) / 100;

function frameAt(a: VideoAnalysis, t: number): FrameStat | undefined {
  let best: FrameStat | undefined;
  for (const f of a.frames) if (!best || Math.abs(f.t - t) < Math.abs(best.t - t)) best = f;
  return best;
}

function hexToHsl(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16);
  const r = ((n >> 16) & 255) / 255;
  const g = ((n >> 8) & 255) / 255;
  const b = (n & 255) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  h *= 60;
  return [h, s, l];
}

/** Palette colours that read as warm or cool, falling back to sensible defaults. */
function pick(palette: string[], kind: 'warm' | 'cool'): string[] {
  const vivid = palette.filter((c) => {
    const [, s, l] = hexToHsl(c);
    return s > 0.25 && l > 0.15 && l < 0.9;
  });
  const match = vivid.filter((c) => {
    const [h] = hexToHsl(c);
    const warm = h < 70 || h > 320;
    return kind === 'warm' ? warm : !warm;
  });
  const fallback = kind === 'warm' ? ['#fff3b0', '#ff9a1f', '#d9310b', '#3a0a00'] : ['#c8f4ff', '#3fa9ff', '#1a3c8f'];
  const out = [...match, ...fallback].slice(0, 4);
  return out.length ? out : fallback;
}

export function recipeFromAnalysis(a: VideoAnalysis): { recipe: Recipe; moments: Moment[] } {
  const effects: Effect[] = [];
  const moments: Moment[] = [];
  const dur = Math.max(0.5, a.duration);
  const end = (t: number) => r2(clamp(t, 0.1, dur));
  const meanMotion = a.frames.length ? a.frames.reduce((s, f) => s + f.motion, 0) / a.frames.length : 0;

  // 1. Loud moments: fire-like frames get embers + smoke; others get droplets or bubbles.
  const peaks = a.peaks.filter((t, i, arr) => i === 0 || t - arr[i - 1]! >= 1.5).slice(0, 3);
  peaks.forEach((t, i) => {
    const f = frameAt(a, t);
    const u = r2(clamp(f?.hotU ?? 0.5, 0.05, 0.95));
    const v = r2(clamp(f?.hotV ?? 0.5, 0.05, 0.95));
    const start = r2(clamp(t - 0.1, 0, dur - 0.2));
    const warm = (f?.warmth ?? 0) > 0.05 && (f?.brightness ?? 0) > 0.25;
    if (warm) {
      moments.push({ t, what: 'fire-like flash: embers and smoke' });
      effects.push({
        id: `embers-${i + 1}`,
        type: 'embers',
        time: { start, end: end(t + 3) },
        origin: { u, v },
        spread: { direction: [0, 0.6, 1], cone: 40, distance: 1.6, depth: 1 },
        look: { colors: pick(a.palette, 'warm'), size: 0.016, rate: 80, glow: 0.9, opacity: 1 },
        physics: { speed: 0.55, gravity: -0.05, drag: 0.6, turbulence: 0.6, elasticity: 0, lifetime: 2.2 },
        audio: { sizeBoost: 0.6, speedBoost: 0.4, burst: 25 },
      });
      if (effects.filter((e) => e.type === 'smoke').length === 0) {
        effects.push({
          id: `smoke-${i + 1}`,
          type: 'smoke',
          time: { start: r2(clamp(t + 0.3, 0, dur - 0.2)), end: end(t + 4) },
          origin: { u, v: r2(clamp(v - 0.05, 0, 1)) },
          spread: { direction: [0, 1, 0.3], cone: 25, distance: 1.2, depth: 0.6 },
          look: { colors: ['#4a4744', '#1e1d1c'], size: 0.09, rate: 7, glow: 0, opacity: 0.2 },
          physics: { speed: 0.12, gravity: -0.08, drag: 0.4, turbulence: 0.25, elasticity: 0, lifetime: 3.5 },
          audio: { sizeBoost: 0, speedBoost: 0, burst: 0 },
        });
      }
    } else {
      moments.push({ t, what: 'big hit: paint drops fly out' });
      effects.push({
        id: `drops-${i + 1}`,
        type: 'droplets',
        time: { start, end: end(t + 2.5) },
        origin: { u, v },
        spread: { direction: [0, 0.8, 1], cone: 50, distance: 2, depth: 1 },
        look: { colors: pick(a.palette, (f?.warmth ?? 0) >= 0 ? 'warm' : 'cool'), size: 0.03, rate: 10, glow: 0, opacity: 1 },
        physics: { speed: 0.9, gravity: 1.6, drag: 0.2, turbulence: 0.1, elasticity: 0.25, lifetime: 2.2 },
        audio: { sizeBoost: 0.3, speedBoost: 0.5, burst: 8 },
      });
    }
  });

  // 2. Fast-moving stretches: the artwork flows like wet paint.
  const busy: [number, number][] = [];
  let runStart = -1;
  for (const f of a.frames) {
    const isBusy = meanMotion > 0 && f.motion > meanMotion * 1.4 && f.motion > 0.02;
    if (isBusy && runStart < 0) runStart = f.t;
    if (!isBusy && runStart >= 0) {
      if (f.t - runStart >= 0.8) busy.push([runStart, f.t]);
      runStart = -1;
    }
  }
  if (runStart >= 0 && dur - runStart >= 0.8) busy.push([runStart, dur]);
  const longest = busy.sort((x, y) => y[1] - y[0] - (x[1] - x[0]))[0];
  if (longest) {
    const f = frameAt(a, (longest[0] + longest[1]) / 2);
    moments.push({ t: longest[0], what: 'lots of movement: the poster flows like wet paint' });
    effects.push({
      id: 'paint-flow',
      type: 'paint',
      time: { start: r2(longest[0]), end: end(Math.max(longest[1], longest[0] + 1)) },
      origin: { u: r2(clamp(f?.hotU ?? 0.5, 0.1, 0.9)), v: r2(clamp(f?.hotV ?? 0.5, 0.1, 0.9)) },
      spread: { direction: [1, 0.3, 0], cone: 150, distance: 1, depth: 0.8 },
      look: { colors: pick(a.palette, (f?.warmth ?? 0) >= 0 ? 'warm' : 'cool').slice(0, 3), size: 0.08, rate: 4, glow: 0, opacity: 0.25 },
      physics: { speed: 0.7, gravity: 0.3, drag: 1, turbulence: 1.2, elasticity: 0, lifetime: 2.2 },
      audio: { sizeBoost: 0.4, speedBoost: 0.5, burst: 2 },
    });
  }

  // 3. Scene cuts: a quick bounce of glossy balls.
  a.cuts.slice(0, 2).forEach((t, i) => {
    const f = frameAt(a, t);
    moments.push({ t, what: 'scene change: a burst of bouncing balls' });
    effects.push({
      id: `cut-${i + 1}`,
      type: 'elastic',
      time: { start: r2(clamp(t, 0, dur - 0.2)), end: end(t + 1.2) },
      origin: { u: r2(clamp(f?.hotU ?? 0.5, 0.1, 0.9)), v: 0.3 },
      spread: { direction: [0, 0.4, 1], cone: 45, distance: 2, depth: 0.8 },
      look: { colors: pick(a.palette, 'cool').slice(0, 2), size: 0.028, rate: 18, glow: 0.3, opacity: 1 },
      physics: { speed: 0.6, gravity: 1.4, drag: 0.1, turbulence: 0, elasticity: 0.65, lifetime: 2.5 },
      audio: { sizeBoost: 0.3, speedBoost: 0, burst: 4 },
    });
  });

  // 4. Nothing stood out: a gentle glow of embers in the warmest spot, on the beat.
  if (effects.length === 0) {
    const f = a.frames.reduce<FrameStat | undefined>((best, x) => (!best || x.brightness > best.brightness ? x : best), undefined);
    moments.push({ t: 0, what: 'calm video: soft sparks on the beat' });
    effects.push({
      id: 'soft-sparks',
      type: 'embers',
      time: { start: 0, end: end(dur) },
      origin: { u: r2(clamp(f?.hotU ?? 0.5, 0.1, 0.9)), v: r2(clamp(f?.hotV ?? 0.5, 0.1, 0.9)) },
      spread: { direction: [0, 0.5, 1], cone: 60, distance: 1.4, depth: 1 },
      look: { colors: pick(a.palette, 'warm'), size: 0.012, rate: 20, glow: 1, opacity: 0.9 },
      physics: { speed: 0.35, gravity: -0.04, drag: 0.5, turbulence: 0.7, elasticity: 0, lifetime: 2.5 },
      audio: { sizeBoost: 0.5, speedBoost: 0.3, burst: 8 },
    });
  }

  const beats = a.beats.filter((t) => t >= 0 && t <= 600).map(r2);
  const recipe = { version: 1 as const, beats: [...new Set(beats)].sort((x, y) => x - y).slice(0, 4000), effects: effects.slice(0, 8) };
  const checked = parseRecipe(recipe);
  if (!checked.ok) throw new Error('Generated recipe failed validation: ' + checked.errors.join('; '));
  return { recipe: checked.value, moments: moments.sort((x, y) => x.t - y.t) };
}

/** Pick onsets from an energy envelope: peaks above a moving threshold, at least `minGap` apart. */
export function pickOnsets(env: Float32Array | number[], hop: number, minGap = 0.25, sensitivity = 1.5): number[] {
  const n = env.length;
  const flux = new Float32Array(n);
  for (let i = 1; i < n; i++) flux[i] = Math.max(0, env[i]! - env[i - 1]!);
  const out: number[] = [];
  const half = 8;
  let last = -Infinity;
  for (let i = 1; i < n - 1; i++) {
    let sum = 0;
    let cnt = 0;
    for (let j = Math.max(0, i - half); j <= Math.min(n - 1, i + half); j++) {
      sum += flux[j]!;
      cnt++;
    }
    const threshold = (sum / cnt) * sensitivity + 1e-6;
    const t = i * hop;
    if (flux[i]! > threshold && flux[i]! >= flux[i - 1]! && flux[i]! >= flux[i + 1]! && t - last >= minGap) {
      out.push(t);
      last = t;
    }
  }
  return out;
}

/** The loudest moments: highest-energy points at least `minGap` apart, in time order. */
export function pickPeaks(env: Float32Array | number[], hop: number, count = 3, minGap = 1.5): number[] {
  const idx = Array.from({ length: env.length }, (_, i) => i).sort((a, b) => env[b]! - env[a]!);
  const mean = Array.from(env).reduce((s, v) => s + v, 0) / Math.max(1, env.length);
  const chosen: number[] = [];
  for (const i of idx) {
    if (env[i]! < mean * 1.3) break;
    const t = i * hop;
    if (chosen.every((c) => Math.abs(c - t) >= minGap)) chosen.push(t);
    if (chosen.length >= count) break;
  }
  return chosen.sort((a, b) => a - b);
}
