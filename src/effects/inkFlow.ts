import type { ImagePigment } from '../analysis/imagePalette';

export type InkFlowMode = 'mixed' | 'pour' | 'ribbon' | 'splash';
export type InkFinish = 'wet' | 'satin' | 'matte';
export const inkFinishes = {
  wet: { roughness: 0.25, clearcoat: 0.65, clearcoatRoughness: 0.16, envMapIntensity: 0.48 },
  satin: { roughness: 0.44, clearcoat: 0.3, clearcoatRoughness: 0.32, envMapIntensity: 0.38 },
  matte: { roughness: 0.78, clearcoat: 0.04, clearcoatRoughness: 0.65, envMapIntensity: 0.24 },
} as const;
export interface InkStream {
  pigment: ImagePigment;
  colour: [number, number, number];
  nearby: [number, number, number];
  kind: Exclude<InkFlowMode, 'mixed'>;
  x: number; y: number; dx: number; dy: number;
  reach: number; radius: number; speed: number; bend: number; seed: number;
}
export interface FlowPoint { x: number; y: number; z: number; radius: number; flat: number }
const clamp = (x: number) => Math.max(0, Math.min(1, x));
const smooth = (x: number) => { const t = clamp(x); return t * t * (3 - 2 * t); };
const rand = (n: number) => { const v = Math.sin(n * 127.1 + 311.7) * 43758.5453; return v - Math.floor(v); };

/** Each stream has its own volume, speed and curl. Mixed means different shapes, not random colours. */
export function makeInkStreams(palette: ImagePigment[], aspect: number, mode: InkFlowMode, size: number, count = 7): InkStream[] {
  if (!palette.length) return [];
  const kinds = ['pour', 'ribbon', 'splash'] as const;
  return Array.from({ length: count }, (_, i) => {
    const pigment = palette[i % palette.length]!;
    const kind = mode === 'mixed' ? kinds[i % 3]! : mode;
    const seed = i + 1;
    const sample = pigment.samples?.[Math.floor(i / palette.length) % pigment.samples.length];
    // Start on a real pixel of this colour. A centroid can fall in a completely different region.
    const x = (sample?.u ?? pigment.u) - 0.5;
    const y = (0.5 - (sample?.v ?? pigment.v)) * aspect;
    const angle = Math.atan2(y / aspect, x) + (i >= palette.length ? 1.9 : (rand(seed) - 0.5) * 1.6);
    const a = Math.abs(x) + Math.abs(y) < 0.08 ? i * 2.399 : angle;
    const dx = Math.cos(a), dy = Math.sin(a);
    const edge = Math.min(
      (0.5 - Math.sign(dx) * x) / Math.max(0.01, Math.abs(dx)),
      (aspect / 2 - Math.sign(dy) * y) / Math.max(0.01, Math.abs(dy)),
    );
    const speed = (kind === 'pour' ? 0.75 : kind === 'ribbon' ? 1 : 1.6) * (0.8 + rand(seed + 3) * 0.5);
    // A higher-speed stream thins for the same volume. Vary volume between branches as well.
    const radius = (kind === 'pour' ? 0.060 : kind === 'ribbon' ? 0.078 : 0.024)
      * size * (0.65 + rand(seed + 9) * 0.7) / Math.sqrt(speed);
    return { pigment, colour: sample?.rgb ?? pigment.rgb, nearby: sample?.nearby ?? pigment.rgb,
      kind, x, y, dx, dy, reach: edge + (0.16 + rand(seed + 2) * 0.22) * size,
      radius, speed, bend: (0.12 + rand(seed + 5) * 0.15) * size, seed };
  });
}

/** Three staggered waves: lift, spread, then melt back. No wall-clock drift while paused. */
export function inkFlight(progress: number, seed: number, speed: number) {
  const p = clamp(progress), delay = (seed % 3) * 0.025;
  const lift = smooth((p - delay) / (0.35 / Math.sqrt(speed)));
  const settle = smooth((p - 0.60 - delay) / (0.36 - delay));
  return lift * (1 - settle);
}

/** Deterministic animation driven by reveal time: freezes on pause and repeats on replay. No allocations. */
export function inkStreamPoint(s: InkStream, u: number, progress: number, out: FlowPoint): FlowPoint {
  const p = clamp(progress);
  const flight = inkFlight(p, s.seed, s.speed);
  const t = clamp(u), it = 1 - t;
  const phase = p * 9 * s.speed;
  // Cubic spine: two opposite control-point bends make broad S-curves, not rigid radial cables.
  const c1 = 3 * it * it * t, c2 = 3 * it * t * t, c3 = t * t * t;
  const forward = s.reach * (c1 * 0.28 + c2 * 0.68 + c3);
  const sway = Math.sin(phase * 0.55 + s.seed) * 0.18;
  const bend = s.bend * (c1 * (1.1 + sway) - c2 * (0.85 - sway) + c3 * 0.2);
  const fall = s.kind === 'pour' ? 0.22 * t * t : 0;
  out.x = s.x + (s.dx * forward - s.dy * bend) * flight;
  out.y = s.y + (s.dy * forward + s.dx * bend - fall) * flight;
  const depth = s.kind === 'splash' ? 0.55 : 0.42;
  out.z = 0.012 + (c1 * depth * 0.6 + c2 * depth + c3 * depth * 0.55) * flight;
  const head = 0.48 * Math.exp(-(((u - 0.78) / 0.12) ** 2));
  const lumps = 0.74 + 0.25 * Math.sin(t * 19 - phase + s.seed) + 0.13 * Math.sin(t * 37 + phase) + head;
  const taper = Math.sqrt(Math.max(0, 1 - u * u));
  out.radius = s.radius * lumps * taper * flight;
  out.flat = (s.kind === 'ribbon' ? 0.24 : 0.9) * (0.25 + 0.75 * flight);
  return out;
}
