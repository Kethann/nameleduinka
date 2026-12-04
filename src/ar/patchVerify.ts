/**
 * Part-by-part check that a scanned picture really is the saved picture, not a
 * look-alike (for example another student in the same uniform).
 *
 * The straightened scan and the saved picture are split into the same grid of
 * patches; each patch is compared only with the patch in the same place (its
 * position is part of the comparison). A patch is described by:
 *  - structure: its light/dark layout (a small, brightness- and contrast-free grid),
 *  - texture: a histogram of edge directions,
 *  - colour pattern: its colour relative to the whole picture's (so camera white balance cancels),
 *  - relative brightness: how light it is compared with the whole picture.
 * The picture only counts as a match when nearly every patch matches on its own,
 * so a different face, background or texture anywhere is enough to reject it.
 */

export const VERIFY_SIZE = 160;
export const VERIFY_GRID = 5;
const CELLS = 6; // structure samples per patch side
const BINS = 8; // edge direction bins

export interface PatchDescriptor { structure: Float32Array; flat: boolean; texture: Float32Array; chroma: [number, number]; brightness: number }
export interface PictureSignature { size: number; grid: number; lum: Float32Array; rgb: Float32Array; global: { chroma: [number, number]; lum: number } }

/** Builds the signature of a VERIFY_SIZE × VERIFY_SIZE RGBA picture. */
export function pictureSignature(rgba: Uint8ClampedArray, size = VERIFY_SIZE, grid = VERIFY_GRID): PictureSignature {
  const n = size * size;
  const lum = new Float32Array(n);
  const rgb = new Float32Array(n * 3);
  let sr = 0, sg = 0, sb = 0, sl = 0;
  for (let i = 0; i < n; i++) {
    const r = rgba[i * 4]!, g = rgba[i * 4 + 1]!, b = rgba[i * 4 + 2]!;
    rgb[i * 3] = r; rgb[i * 3 + 1] = g; rgb[i * 3 + 2] = b;
    lum[i] = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    sr += r; sg += g; sb += b; sl += lum[i]!;
  }
  const total = sr + sg + sb + 1e-6;
  return { size, grid, lum, rgb, global: { chroma: [sr / total, sg / total], lum: sl / n + 1e-6 } };
}

/** Describes the patch at grid cell (gx, gy), optionally shifted by (dx, dy) pixels to absorb small misalignment. */
export function describePatch(sig: PictureSignature, gx: number, gy: number, dx = 0, dy = 0): PatchDescriptor {
  const { size, grid, lum, rgb } = sig;
  const p = size / grid;
  const x0 = Math.round(gx * p + dx), y0 = Math.round(gy * p + dy);
  const at = (x: number, y: number) => Math.min(size - 1, Math.max(0, y)) * size + Math.min(size - 1, Math.max(0, x));
  // Structure: block means on a CELLS × CELLS grid.
  const structure = new Float32Array(CELLS * CELLS);
  const c = p / CELLS;
  let mean = 0;
  for (let cy = 0; cy < CELLS; cy++) for (let cx = 0; cx < CELLS; cx++) {
    let s = 0, k = 0;
    for (let y = Math.floor(cy * c); y < Math.floor((cy + 1) * c); y++) for (let x = Math.floor(cx * c); x < Math.floor((cx + 1) * c); x++) { s += lum[at(x0 + x, y0 + y)]!; k++; }
    structure[cy * CELLS + cx] = s / Math.max(1, k); mean += s / Math.max(1, k);
  }
  mean /= CELLS * CELLS;
  let varSum = 0;
  for (let i = 0; i < structure.length; i++) { structure[i]! -= mean; varSum += structure[i]! * structure[i]!; }
  const std = Math.sqrt(varSum / structure.length);
  const flat = std < 6;
  if (!flat) for (let i = 0; i < structure.length; i++) structure[i]! /= std;
  // Texture: magnitude-weighted edge directions (orientation, 0..π).
  const texture = new Float32Array(BINS);
  let r = 0, g = 0, b = 0, l = 0, count = 0;
  for (let y = 1; y < p - 1; y++) for (let x = 1; x < p - 1; x++) {
    const i = at(x0 + x, y0 + y);
    const gxv = lum[at(x0 + x + 1, y0 + y)]! - lum[at(x0 + x - 1, y0 + y)]!;
    const gyv = lum[at(x0 + x, y0 + y + 1)]! - lum[at(x0 + x, y0 + y - 1)]!;
    const mag = Math.hypot(gxv, gyv);
    if (mag > 4) {
      let a = Math.atan2(gyv, gxv); if (a < 0) a += Math.PI;
      texture[Math.min(BINS - 1, Math.floor((a / Math.PI) * BINS))]! += mag;
    }
    r += rgb[i * 3]!; g += rgb[i * 3 + 1]!; b += rgb[i * 3 + 2]!; l += lum[i]!; count++;
  }
  let tn = 0; for (const v of texture) tn += v * v; tn = Math.sqrt(tn);
  if (tn > 0) for (let i = 0; i < BINS; i++) texture[i]! /= tn;
  const sum = r + g + b + 1e-6;
  return {
    structure, flat, texture,
    chroma: [r / sum - sig.global.chroma[0], g / sum - sig.global.chroma[1]],
    brightness: Math.log((l / Math.max(1, count) + 4) / (sig.global.lum + 4)),
  };
}

/** 0..1 similarity of two patches in the same place. */
export function patchSimilarity(a: PatchDescriptor, b: PatchDescriptor): number {
  let structure: number;
  if (a.flat || b.flat) structure = a.flat && b.flat ? 1 : 0.15;
  else {
    let dot = 0; for (let i = 0; i < a.structure.length; i++) dot += a.structure[i]! * b.structure[i]!;
    structure = Math.max(0, dot / a.structure.length); // normalized cross-correlation, clamped at 0
  }
  let texture: number;
  const ta = a.texture.some((v) => v > 0), tb = b.texture.some((v) => v > 0);
  if (!ta || !tb) texture = ta === tb ? 1 : 0.3;
  else { texture = 0; for (let i = 0; i < BINS; i++) texture += a.texture[i]! * b.texture[i]!; }
  const colour = Math.exp(-Math.hypot(a.chroma[0] - b.chroma[0], a.chroma[1] - b.chroma[1]) * 28);
  const brightness = Math.exp(-Math.abs(a.brightness - b.brightness) * 2.2);
  return 0.45 * structure + 0.2 * texture + 0.2 * colour + 0.15 * brightness;
}

export interface VerifyResult { matched: number; total: number; ratio: number; scores: number[]; accepted: boolean }
export const PATCH_PASS = 0.72;
export const MATCH_RATIO = 0.88;

/** Compares a straightened scan with the saved picture patch by patch. */
export function verifyPicture(saved: PictureSignature, scan: PictureSignature, minRatio = MATCH_RATIO): VerifyResult {
  const { grid, size } = saved;
  const shift = Math.round(size / grid / 8);
  const scores: number[] = [];
  for (let gy = 0; gy < grid; gy++) for (let gx = 0; gx < grid; gx++) {
    const ref = describePatch(saved, gx, gy);
    let best = 0;
    // Allow a small slide so a slightly off cut-out does not fail a true match.
    for (const dy of [-shift, 0, shift]) for (const dx of [-shift, 0, shift]) {
      best = Math.max(best, patchSimilarity(ref, describePatch(scan, gx, gy, dx, dy)));
      if (best >= 0.98) break;
    }
    scores.push(best);
  }
  const matched = scores.filter((s) => s >= PATCH_PASS).length;
  const ratio = matched / scores.length;
  return { matched, total: scores.length, ratio, scores, accepted: ratio >= minRatio };
}
