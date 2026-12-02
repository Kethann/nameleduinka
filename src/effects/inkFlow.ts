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
    const radius = (kind === 'pour' ? 0.043 : kind === 'ribbon' ? 0.058 : 0.020)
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
  // Gravity builds after launch; the root remains attached to the source pixel.
  const fall = (s.kind === 'pour' ? 0.30 : 0.10) * t * t * smooth((p - 0.14) / 0.6);
  out.x = s.x + (s.dx * forward - s.dy * bend) * flight;
  out.y = s.y + (s.dy * forward + s.dx * bend - fall) * flight;
  const depth = s.kind === 'splash' ? 0.55 : 0.42;
  out.z = 0.012 + (c1 * depth * 0.6 + c2 * depth + c3 * depth * 0.55) * flight;
  // Broad travelling swells, a pinched neck and a rounded leading bead.
  // High-frequency radial noise made the old surface look like crumpled foil.
  const head = 0.65 * Math.exp(-(((t - 0.90) / 0.075) ** 2));
  const neck = 0.23 * Math.exp(-(((t - 0.76) / 0.09) ** 2));
  const lumps = 0.82 + 0.10 * Math.sin(t * 11 - phase + s.seed) - neck + head;
  const taper = Math.sqrt(Math.max(0, 1 - t * t));
  out.radius = s.radius * lumps * taper * flight;
  out.flat = (s.kind === 'ribbon' ? 0.24 : 0.9) * (0.25 + 0.75 * flight);
  return out;
}

/** Detached beads inherit the moving tip, then follow a damped ballistic arc. */
export function inkDropPoint(s: InkStream, index: number, count: number, progress: number, out: FlowPoint): FlowPoint {
  const birth = 0.16 + index / count * 0.36 + (s.seed % 3) * 0.025;
  const age = progress - birth;
  const life = 0.34;
  inkStreamPoint(s, 0.86 + (index % 3) * 0.035, birth, out);
  if (age <= 0 || age >= life) { out.radius = 0; return out; }
  const speed = (0.45 + rand(s.seed * 17 + index) * 0.65) * s.speed;
  const fan = (rand(s.seed * 31 + index) - 0.5) * 0.65;
  const travel = (1 - Math.exp(-age * 2.4)) / 2.4;
  out.x += (s.dx - s.dy * fan) * travel * speed;
  out.y += (s.dy + s.dx * fan) * travel * speed - 1.25 * age * age;
  out.z += travel * (0.35 + rand(index + s.seed) * 0.45);
  const envelope = smooth(age / 0.025) * (1 - smooth((age - life * 0.65) / (life * 0.35)));
  out.radius = s.radius * (0.16 + rand(index * 7 + s.seed) * 0.23) * envelope;
  out.flat = 1 + speed * 0.8 * Math.exp(-age * 9);
  return out;
}
