import type { ImagePigment } from '../analysis/imagePalette';
import type { InkFlowMode } from './inkFlow';
export type PigmentKind = 'splash' | 'smoke' | 'mist';
export interface PigmentMote {
  origin: [number, number, number]; travel: [number, number, number];
  colour: [number, number, number]; nearby: [number, number, number];
  seed: number; size: number; form: number; aspect: number;
}
const random = (n: number) => { const x = Math.sin(n * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); };
const smooth = (x: number) => { const t = Math.max(0, Math.min(1, x)); return t * t * (3 - 2 * t); };
/** Matched by the GPU: staggered lift and return, entirely on the playback clock. */
export function pigmentFlight(progress: number, seed: number) {
  const delay = (seed % 5) * 0.012;
  return smooth((progress - delay) / 0.34) * (1 - smooth((progress - 0.57 - delay) / (0.41 - delay)));
}
/** Actual opaque source pixels provide colour and coordinates. No semantic labels. */
export function makePigmentMotes(palette: ImagePigment[], aspect: number, mode: InkFlowMode, size: number,
  kind: PigmentKind, low: boolean): PigmentMote[] {
  if (!palette.length) return [];
  const count = kind === 'splash' ? (low ? 28 : 64) : kind === 'smoke' ? (low ? 10 : 24) : (low ? 140 : 420);
  return Array.from({ length: count }, (_, i) => {
    const seed = i + (kind === 'smoke' ? 173 : kind === 'mist' ? 379 : 1);
    const pigment = palette[i % palette.length]!;
    const sample = pigment.samples?.[Math.floor(i / palette.length) % pigment.samples.length];
    const x = (sample?.u ?? pigment.u) - 0.5, y = (0.5 - (sample?.v ?? pigment.v)) * aspect;
    const angle = Math.atan2(y / aspect, x) + (random(seed) - 0.5) * 1.8;
    const reach = (0.10 + random(seed + 3) * 0.44) * size;
    const tier = i % 20;
    const form = mode === 'pour' ? (i % 3 === 0 ? 2 : 3) : mode === 'ribbon' ? (i % 3 === 0 ? 3 : 1)
      : mode === 'splash' ? (i % 2 === 0 ? 0 : 4) : i % 5;
    const scale = tier < 3 ? 0.42 : tier < 10 ? 0.23 : 0.10;
    return { origin: [x, y, 0.008],
      travel: [Math.cos(angle) * reach, Math.sin(angle) * reach * 0.8, (0.04 + random(seed + 8) * 0.14) * size],
      colour: sample?.rgb ?? pigment.rgb, nearby: sample?.nearby ?? pigment.rgb,
      seed, size: kind === 'smoke' ? (0.26 + random(seed + 7) * 0.22) * size
        : kind === 'mist' ? 0.0015 + random(seed + 7) * 0.002 : scale * (0.75 + random(seed + 7) * 0.5) * size,
      form, aspect: form === 2 ? 1.6 : 0.8 + random(seed + 12) * 0.5 };
  });
}
