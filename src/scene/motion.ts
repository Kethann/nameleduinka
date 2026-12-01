import type { Motion } from '../content/schema';

export interface MotionState {
  dx: number;
  dy: number;
  dz: number;
  /** Multiplier on size. */
  scale: number;
  /** Multiplier on opacity. */
  opacity: number;
}

const REST: Readonly<MotionState> = { dx: 0, dy: 0, dz: 0, scale: 1, opacity: 1 };
const TAU = Math.PI * 2;

const easeOutCubic = (p: number) => 1 - (1 - p) ** 3;
const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);

/**
 * Evaluate a motion preset at time `t` (seconds on the video clock).
 *
 * - Before `start`: oscillating presets rest; fade and fly-in wait hidden.
 * - Looping: the move repeats every `duration` seconds.
 * - Not looping: the move plays once, then holds its final state
 *   (oscillators end where they began, so nothing jumps).
 */
export function evalMotion(m: Motion, t: number, out: MotionState = { ...REST }): MotionState {
  Object.assign(out, REST);
  if (m.preset === 'none' || !Number.isFinite(t)) return out;

  const d = Math.max(m.duration, 0.1);
  const local = t - m.start;

  if (local < 0) {
    if (m.preset === 'fade') out.opacity = 0;
    if (m.preset === 'flyIn') {
      out.opacity = 0;
      out.dz = flyDistance(m.amount);
    }
    return out;
  }

  // Phase within the cycle, 0..1.
  const p = m.loop ? (local % d) / d : clamp01(local / d);
  const wave = Math.sin(p * TAU);

  switch (m.preset) {
    case 'float':
      out.dy = m.amount * wave;
      break;
    case 'drift':
      out.dx = m.amount * wave;
      out.dz = m.amount * 0.5 * Math.sin(p * TAU * 2);
      break;
    case 'scale':
      out.scale = Math.max(0.01, 1 + m.amount * wave);
      break;
    case 'fade':
      // Looping: breathe between dim and full. Once: fade in.
      out.opacity = m.loop ? 1 - clamp01(m.amount) * 0.5 * (1 - Math.cos(p * TAU)) : p;
      break;
    case 'path': {
      const pts = m.path;
      if (!pts || pts.length === 0) break;
      const [dx, dy] = samplePath(pts, p);
      out.dx = dx;
      out.dy = dy;
      break;
    }
    case 'flyIn': {
      const e = easeOutCubic(p);
      out.dz = (1 - e) * flyDistance(m.amount);
      out.opacity = clamp01(p * 3);
      break;
    }
  }
  return out;
}

/** How far in front of its resting place a fly-in starts (poster widths). */
function flyDistance(amount: number) {
  return Math.max(0.2, amount * 4);
}

/**
 * Position along a hand-drawn path at progress p (0..1), as an offset from the
 * path's first point, so the layer starts where it was placed.
 */
export function samplePath(pts: readonly (readonly [number, number, number])[], p: number): [number, number] {
  const first = pts[0]!;
  if (pts.length === 1 || p <= first[0]) return [0, 0];
  const last = pts[pts.length - 1]!;
  if (p >= last[0]) return [last[1] - first[1], last[2] - first[2]];
  // Binary search for the segment containing p.
  let lo = 0;
  let hi = pts.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (pts[mid]![0] <= p) lo = mid;
    else hi = mid;
  }
  const a = pts[lo]!;
  const b = pts[hi]!;
  const span = b[0] - a[0];
  const w = span > 1e-9 ? (p - a[0]) / span : 0;
  return [a[1] + (b[1] - a[1]) * w - first[1], a[2] + (b[2] - a[2]) * w - first[2]];
}

/**
 * Turn raw pointer samples (seconds, x, y) into a stored path: times scaled to
 * 0..1, at most `maxPoints` points, rounded to keep files small.
 */
export function buildPath(samples: { t: number; x: number; y: number }[], maxPoints = 200) {
  if (samples.length < 2) return null;
  const t0 = samples[0]!.t;
  const total = samples[samples.length - 1]!.t - t0;
  if (total < 0.2) return null;
  const step = Math.max(1, Math.ceil(samples.length / maxPoints));
  const kept = samples.filter((_, i) => i % step === 0 || i === samples.length - 1);
  const r = (v: number) => Math.round(v * 1000) / 1000;
  const path = kept.map((s) => [r(Math.min(1, (s.t - t0) / total)), r(s.x), r(s.y)] as [number, number, number]);
  return { path, duration: Math.min(60, Math.max(0.1, total)) };
}
