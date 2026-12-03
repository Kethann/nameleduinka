/**
 * Lightweight Web-to-App Camera Vision Pipeline (plain TypeScript, no DOM UI).
 *
 * 1. Corner detection & planar homography perspective correction (flatten + crop).
 * 2. 224x224 resize & channel normalization for vision encoders.
 * 3. Compact vector embedding + cosine similarity matching against reference artworks.
 */

export interface NormalizedPoint {
  x: number; // 0..1
  y: number; // 0..1
}

export interface QuadCorners {
  tl: NormalizedPoint;
  tr: NormalizedPoint;
  br: NormalizedPoint;
  bl: NormalizedPoint;
}

export interface ReferenceEmbedding {
  id: string;
  title: string;
  vector: Float32Array;
}

export interface EmbeddingMatch {
  id: string;
  title: string;
  similarity: number;
}

export const DEFAULT_ALIGNED_QUAD: QuadCorners = {
  tl: { x: 0.14, y: 0.12 },
  tr: { x: 0.86, y: 0.12 },
  br: { x: 0.86, y: 0.88 },
  bl: { x: 0.14, y: 0.88 },
};

/**
 * Project a 4x4 column-major MindAR modelViewTransform into normalized 2D viewport
 * quad corners for a unit-width poster plane centered at the origin.
 */
export function projectMatrixToQuad(
  worldMatrix: readonly number[],
  aspect = 0.8,
  focal = 1.65,
): QuadCorners | null {
  if (worldMatrix.length < 16) return null;
  const hw = 0.5;
  const hh = 0.5 / Math.max(0.25, aspect);
  const local: Array<[number, number]> = [
    [-hw, hh],
    [hw, hh],
    [hw, -hh],
    [-hw, -hh],
  ];

  const projected: NormalizedPoint[] = [];
  for (const [lx, ly] of local) {
    const cx = (worldMatrix[0] ?? 0) * lx + (worldMatrix[4] ?? 0) * ly + (worldMatrix[12] ?? 0);
    const cy = (worldMatrix[1] ?? 0) * lx + (worldMatrix[5] ?? 0) * ly + (worldMatrix[13] ?? 0);
    const cz = (worldMatrix[2] ?? 0) * lx + (worldMatrix[6] ?? 0) * ly + (worldMatrix[14] ?? 0);
    const denom = Math.abs(cz) < 1e-4 ? -1 : -cz;
    if (denom <= 0.05) return null;
    const nx = 0.5 + (cx / denom) * focal * 0.5;
    const ny = 0.5 - (cy / denom) * focal * 0.5;
    if (!Number.isFinite(nx) || !Number.isFinite(ny)) return null;
    projected.push({
      x: Math.max(0.03, Math.min(0.97, nx)),
      y: Math.max(0.03, Math.min(0.97, ny)),
    });
  }

  return {
    tl: projected[0]!,
    tr: projected[1]!,
    br: projected[2]!,
    bl: projected[3]!,
  };
}

/**
 * Lightweight edge-contrast quad detector on a downsampled RGBA frame.
 * Finds the dominant framed artwork bounds when MindAR hasn't locked yet.
 */
export function detectFrameQuadFromRgba(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
): QuadCorners {
  if (width < 16 || height < 16) return DEFAULT_ALIGNED_QUAD;

  const lum = (x: number, y: number) => {
    const i = (y * width + x) * 4;
    return 0.299 * (rgba[i] ?? 0) + 0.587 * (rgba[i + 1] ?? 0) + 0.114 * (rgba[i + 2] ?? 0);
  };

  let minX = width;
  let maxX = 0;
  let minY = height;
  let maxY = 0;
  let hits = 0;

  const marginX = Math.floor(width * 0.08);
  const marginY = Math.floor(height * 0.08);
  for (let y = marginY; y < height - marginY; y += 2) {
    for (let x = marginX; x < width - marginX; x += 2) {
      const gx = Math.abs(lum(x + 1, y) - lum(x - 1, y));
      const gy = Math.abs(lum(x, y + 1) - lum(x, y - 1));
      if (gx + gy > 52) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
        hits++;
      }
    }
  }

  if (hits < 24 || maxX - minX < width * 0.22 || maxY - minY < height * 0.22) {
    return DEFAULT_ALIGNED_QUAD;
  }

  const l = Math.max(0.06, minX / width);
  const r = Math.min(0.94, maxX / width);
  const t = Math.max(0.06, minY / height);
  const b = Math.min(0.94, maxY / height);
  return {
    tl: { x: l, y: t },
    tr: { x: r, y: t },
    br: { x: r, y: b },
    bl: { x: l, y: b },
  };
}

/** Smoothly interpolate between two quads for fluid bracket snapping. */
export function lerpQuad(from: QuadCorners, to: QuadCorners, alpha: number): QuadCorners {
  const t = Math.max(0, Math.min(1, alpha));
  const lerpPt = (a: NormalizedPoint, b: NormalizedPoint): NormalizedPoint => ({
    x: a.x + (b.x - a.x) * t,
    y: a.y + (b.y - a.y) * t,
  });
  return {
    tl: lerpPt(from.tl, to.tl),
    tr: lerpPt(from.tr, to.tr),
    br: lerpPt(from.br, to.br),
    bl: lerpPt(from.bl, to.bl),
  };
}

/**
 * Solve an 8x8 linear system (Gaussian elimination) for a planar homography
 * mapping destination unit square (0..1, 0..1) -> source quad corners.
 */
function computeUnitToQuadHomography(quad: QuadCorners): Float64Array {
  const dst = [
    [0, 0],
    [1, 0],
    [1, 1],
    [0, 1],
  ] as const;
  const src = [
    [quad.tl.x, quad.tl.y],
    [quad.tr.x, quad.tr.y],
    [quad.br.x, quad.br.y],
    [quad.bl.x, quad.bl.y],
  ] as const;

  const A: number[][] = [];
  const B: number[] = [];
  for (let i = 0; i < 4; i++) {
    const [u, v] = dst[i]!;
    const [x, y] = src[i]!;
    A.push([u, v, 1, 0, 0, 0, -x * u, -x * v]);
    B.push(x);
    A.push([0, 0, 0, u, v, 1, -y * u, -y * v]);
    B.push(y);
  }

  const n = 8;
  for (let col = 0; col < n; col++) {
    let pivot = col;
    for (let row = col + 1; row < n; row++) {
      if (Math.abs(A[row]![col]!) > Math.abs(A[pivot]![col]!)) pivot = row;
    }
    [A[col], A[pivot]] = [A[pivot]!, A[col]!];
    [B[col], B[pivot]] = [B[pivot]!, B[col]!];

    const div = A[col]![col]!;
    if (Math.abs(div) < 1e-10) continue;
    for (let j = col; j < n; j++) A[col]![j]! /= div;
    B[col]! /= div;

    for (let row = 0; row < n; row++) {
      if (row === col) continue;
      const factor = A[row]![col]!;
      for (let j = col; j < n; j++) A[row]![j]! -= factor * A[col]![j]!;
      B[row]! -= factor * B[col]!;
    }
  }

  return Float64Array.from([B[0]!, B[1]!, B[2]!, B[3]!, B[4]!, B[5]!, B[6]!, B[7]!, 1]);
}

/**
 * Perspective-correct (flatten and crop) an angled source RGBA buffer into a straight
 * `outWidth x outHeight` RGBA buffer using bilinear sampling.
 */
export function perspectiveWarpRgba(
  srcRgba: Uint8ClampedArray,
  srcW: number,
  srcH: number,
  quad: QuadCorners,
  outW = 224,
  outH = 224,
): Uint8ClampedArray {
  const out = new Uint8ClampedArray(outW * outH * 4);
  const H = computeUnitToQuadHomography(quad);
  const h0 = H[0]!;
  const h1 = H[1]!;
  const h2 = H[2]!;
  const h3 = H[3]!;
  const h4 = H[4]!;
  const h5 = H[5]!;
  const h6 = H[6]!;
  const h7 = H[7]!;

  for (let dy = 0; dy < outH; dy++) {
    const v = (dy + 0.5) / outH;
    for (let dx = 0; dx < outW; dx++) {
      const u = (dx + 0.5) / outW;
      const denom = h6 * u + h7 * v + 1;
      const sxNorm = (h0 * u + h1 * v + h2) / denom;
      const syNorm = (h3 * u + h4 * v + h5) / denom;

      const sx = Math.max(0, Math.min(srcW - 1.001, sxNorm * (srcW - 1)));
      const sy = Math.max(0, Math.min(srcH - 1.001, syNorm * (srcH - 1)));
      const x0 = Math.floor(sx);
      const y0 = Math.floor(sy);
      const fx = sx - x0;
      const fy = sy - y0;

      const i00 = (y0 * srcW + x0) * 4;
      const i10 = i00 + 4;
      const i01 = i00 + srcW * 4;
      const i11 = i01 + 4;

      const outIdx = (dy * outW + dx) * 4;
      for (let c = 0; c < 3; c++) {
        const top = (srcRgba[i00 + c] ?? 0) * (1 - fx) + (srcRgba[i10 + c] ?? 0) * fx;
        const bot = (srcRgba[i01 + c] ?? 0) * (1 - fx) + (srcRgba[i11 + c] ?? 0) * fx;
        out[outIdx + c] = Math.round(top * (1 - fy) + bot * fy);
      }
      out[outIdx + 3] = 255;
    }
  }
  return out;
}

const IMAGENET_MEAN = [0.485, 0.456, 0.406] as const;
const IMAGENET_STD = [0.229, 0.224, 0.225] as const;

/**
 * Resize/normalize a 224x224 RGBA buffer into a channel-normalized Float32Array
 * (`224 * 224 * 3`) ready for MobileNet / CLIP / compact feature extraction.
 */
export function normalize224Rgb(rgba224: Uint8ClampedArray): Float32Array {
  const pixels = 224 * 224;
  const tensor = new Float32Array(pixels * 3);
  for (let i = 0; i < pixels; i++) {
    const s = i * 4;
    const d = i * 3;
    tensor[d] = ((rgba224[s] ?? 0) / 255 - IMAGENET_MEAN[0]) / IMAGENET_STD[0];
    tensor[d + 1] = ((rgba224[s + 1] ?? 0) / 255 - IMAGENET_MEAN[1]) / IMAGENET_STD[1];
    tensor[d + 2] = ((rgba224[s + 2] ?? 0) / 255 - IMAGENET_MEAN[2]) / IMAGENET_STD[2];
  }
  return tensor;
}

/**
 * Extract a compact 128-dimensional L2-normalized visual embedding from the
 * normalized 224x224 tensor (4x4 spatial color moments + 4x4 directional edge energy).
 * Works 100% offline in both browser and React Native/Capacitor.
 */
export function extractCompactEmbedding(normalized224: Float32Array): Float32Array {
  const dim = 128;
  const vec = new Float32Array(dim);
  const grid = 4;
  const cellSize = 224 / grid; // 56

  for (let cy = 0; cy < grid; cy++) {
    for (let cx = 0; cx < grid; cx++) {
      const cellIdx = cy * grid + cx;
      let rSum = 0;
      let gSum = 0;
      let bSum = 0;
      let rSq = 0;
      let gSq = 0;
      let bSq = 0;
      let edgeH = 0;
      let edgeV = 0;
      let count = 0;

      const yStart = cy * cellSize;
      const xStart = cx * cellSize;
      for (let y = yStart + 1; y < yStart + cellSize - 1; y += 2) {
        for (let x = xStart + 1; x < xStart + cellSize - 1; x += 2) {
          const p = (y * 224 + x) * 3;
          const r = normalized224[p] ?? 0;
          const g = normalized224[p + 1] ?? 0;
          const b = normalized224[p + 2] ?? 0;
          rSum += r;
          gSum += g;
          bSum += b;
          rSq += r * r;
          gSq += g * g;
          bSq += b * b;

          const pRight = (y * 224 + (x + 1)) * 3;
          const pDown = ((y + 1) * 224 + x) * 3;
          edgeH += Math.abs((normalized224[pRight] ?? 0) - r);
          edgeV += Math.abs((normalized224[pDown] ?? 0) - r);
          count++;
        }
      }

      const inv = 1 / Math.max(1, count);
      const base = cellIdx * 8;
      vec[base] = rSum * inv;
      vec[base + 1] = gSum * inv;
      vec[base + 2] = bSum * inv;
      vec[base + 3] = Math.sqrt(Math.max(0, rSq * inv - vec[base]! * vec[base]!));
      vec[base + 4] = Math.sqrt(Math.max(0, gSq * inv - vec[base + 1]! * vec[base + 1]!));
      vec[base + 5] = Math.sqrt(Math.max(0, bSq * inv - vec[base + 2]! * vec[base + 2]!));
      vec[base + 6] = edgeH * inv;
      vec[base + 7] = edgeV * inv;
    }
  }

  let norm = 0;
  for (let i = 0; i < dim; i++) norm += vec[i]! * vec[i]!;
  norm = Math.sqrt(norm) || 1;
  for (let i = 0; i < dim; i++) vec[i]! /= norm;
  return vec;
}

export function cosineSimilarity(a: Float32Array, b: Float32Array): number {
  const len = Math.min(a.length, b.length);
  if (len === 0) return 0;
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < len; i++) {
    const va = a[i] ?? 0;
    const vb = b[i] ?? 0;
    dot += va * vb;
    na += va * va;
    nb += vb * vb;
  }
  const denom = Math.sqrt(na) * Math.sqrt(nb);
  return denom > 1e-8 ? dot / denom : 0;
}

export function matchByEmbedding(
  query: Float32Array,
  references: readonly ReferenceEmbedding[],
  minSimilarity = 0.72,
): EmbeddingMatch | null {
  let best: EmbeddingMatch | null = null;
  for (const ref of references) {
    const sim = cosineSimilarity(query, ref.vector);
    if (sim >= minSimilarity && (!best || sim > best.similarity)) {
      best = { id: ref.id, title: ref.title, similarity: sim };
    }
  }
  return best;
}

/**
 * Capture & preprocess an aligned quad from a live video or canvas into a 224x224
 * perspective-cropped canvas + normalized tensor + compact embedding.
 */
export function captureAndPreprocessFrame(
  source: HTMLVideoElement | HTMLCanvasElement,
  quad: QuadCorners,
): { canvas224: HTMLCanvasElement; rgba224: Uint8ClampedArray; embedding: Float32Array } {
  const sw = source instanceof HTMLVideoElement ? source.videoWidth : source.width;
  const sh = source instanceof HTMLVideoElement ? source.videoHeight : source.height;
  const sampleW = Math.min(640, Math.max(224, sw));
  const sampleH = Math.min(480, Math.max(224, sh));

  const scratch = document.createElement('canvas');
  scratch.width = sampleW;
  scratch.height = sampleH;
  const sctx = scratch.getContext('2d', { willReadFrequently: true })!;
  sctx.drawImage(source, 0, 0, sampleW, sampleH);
  const srcRgba = sctx.getImageData(0, 0, sampleW, sampleH).data;

  const rgba224 = perspectiveWarpRgba(srcRgba, sampleW, sampleH, quad, 224, 224);
  const canvas224 = document.createElement('canvas');
  canvas224.width = 224;
  canvas224.height = 224;
  const cctx = canvas224.getContext('2d')!;
  cctx.putImageData(new ImageData(new Uint8ClampedArray(rgba224), 224, 224), 0, 0);

  const normalized = normalize224Rgb(rgba224);
  const embedding = extractCompactEmbedding(normalized);
  return { canvas224, rgba224, embedding };
}
