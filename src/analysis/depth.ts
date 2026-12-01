/**
 * Free, private depth estimation in the browser (Depth Anything V2 Small,
 * Apache-2.0, via transformers.js). The model (~25 MB) downloads once from
 * Hugging Face and is cached by the browser; images never leave the device.
 */

const MODEL = 'onnx-community/depth-anything-v2-small';

type DepthPipe = (input: string) => Promise<{ depth: { width: number; height: number; data: Uint8Array | Uint8ClampedArray; channels: number } }>;

let pipePromise: Promise<DepthPipe> | null = null;

async function loadPipe(onProgress?: (pct: number, label: string) => void): Promise<DepthPipe> {
  if (!pipePromise) {
    pipePromise = (async () => {
      const { pipeline } = await import('@huggingface/transformers');
      const hasWebGPU = typeof navigator !== 'undefined' && 'gpu' in navigator;
      const make = (device: 'webgpu' | 'wasm') =>
        pipeline('depth-estimation', MODEL, {
          device,
          dtype: device === 'webgpu' ? 'fp16' : 'q8',
          progress_callback: (p: { status?: string; progress?: number; file?: string }) => {
            if (p.status === 'progress' && typeof p.progress === 'number') {
              onProgress?.(Math.min(95, p.progress * 0.9), 'Downloading the free depth model (once)…');
            }
          },
        }) as unknown as Promise<DepthPipe>;
      try {
        return hasWebGPU ? await make('webgpu') : await make('wasm');
      } catch {
        return await make('wasm'); // WebGPU unavailable or failed: the CPU path always works
      }
    })();
    pipePromise.catch(() => {
      pipePromise = null; // allow a retry after a network failure
    });
  }
  return pipePromise;
}

export interface DepthResult {
  /** Greyscale depth image as PNG: white = near, black = far. */
  png: Blob;
  width: number;
  height: number;
  /** Near = 1, far = 0, row-major from the top. */
  values: Float32Array;
}

/** Estimate depth for an image. */
export async function estimateDepth(image: Blob, onProgress?: (pct: number, label: string) => void): Promise<DepthResult> {
  onProgress?.(1, 'Loading the depth model…');
  const pipe = await loadPipe(onProgress);
  onProgress?.(96, 'Measuring depth…');
  const url = URL.createObjectURL(image);
  try {
    const out = await pipe(url);
    const d = out.depth;
    const n = d.width * d.height;
    const values = new Float32Array(n);
    let min = Infinity;
    let max = -Infinity;
    for (let i = 0; i < n; i++) {
      const v = d.data[i * d.channels]!;
      values[i] = v;
      if (v < min) min = v;
      if (v > max) max = v;
    }
    const span = max - min || 1;
    for (let i = 0; i < n; i++) values[i] = (values[i]! - min) / span;
    // Light blur so the relief has no steps or spikes.
    const smooth = blur(values, d.width, d.height, 2);
    const png = await toPng(d.width, d.height, (i) => {
      const g = Math.round(smooth[i]! * 255);
      return [g, g, g, 255];
    });
    onProgress?.(100, 'Done');
    return { png, width: d.width, height: d.height, values: smooth };
  } finally {
    URL.revokeObjectURL(url);
  }
}

/**
 * Cut out the nearest subject (person, object, figure in a painting) as a
 * transparent PNG, using the depth to separate it from the background.
 */
export async function cutOutSubject(image: Blob, depth: DepthResult): Promise<{ png: Blob; coverage: number }> {
  const bmp = await createImageBitmap(image);
  const w = depth.width;
  const h = depth.height;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('Canvas unavailable');
  ctx.drawImage(bmp, 0, 0, w, h);
  bmp.close();
  const px = ctx.getImageData(0, 0, w, h);

  const threshold = otsu(depth.values);
  // Soft edge: fade over a small depth band around the threshold.
  const band = 0.06;
  let covered = 0;
  for (let i = 0; i < w * h; i++) {
    const v = depth.values[i]!;
    const a = Math.max(0, Math.min(1, (v - (threshold - band / 2)) / band));
    px.data[i * 4 + 3] = Math.round(a * 255);
    if (a > 0.5) covered++;
  }
  ctx.putImageData(px, 0, 0);
  const png = await new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('PNG encode failed'))), 'image/png'),
  );
  return { png, coverage: covered / (w * h) };
}

/** Otsu's threshold on 0..1 values: the split that best separates near from far. */
export function otsu(values: Float32Array): number {
  const bins = 64;
  const hist = new Float64Array(bins);
  for (const v of values) hist[Math.min(bins - 1, Math.floor(v * bins))]!++;
  const total = values.length;
  let sumAll = 0;
  for (let i = 0; i < bins; i++) sumAll += i * hist[i]!;
  let sumB = 0;
  let wB = 0;
  let best = 0;
  let bestT = bins / 2;
  for (let i = 0; i < bins; i++) {
    wB += hist[i]!;
    if (wB === 0) continue;
    const wF = total - wB;
    if (wF === 0) break;
    sumB += i * hist[i]!;
    const mB = sumB / wB;
    const mF = (sumAll - sumB) / wF;
    const between = wB * wF * (mB - mF) ** 2;
    if (between > best) {
      best = between;
      bestT = i;
    }
  }
  return (bestT + 1) / bins;
}

function blur(src: Float32Array, w: number, h: number, r: number): Float32Array {
  const tmp = new Float32Array(src.length);
  const out = new Float32Array(src.length);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let s = 0;
      let c = 0;
      for (let k = -r; k <= r; k++) {
        const xx = Math.min(w - 1, Math.max(0, x + k));
        s += src[y * w + xx]!;
        c++;
      }
      tmp[y * w + x] = s / c;
    }
  }
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let s = 0;
      let c = 0;
      for (let k = -r; k <= r; k++) {
        const yy = Math.min(h - 1, Math.max(0, y + k));
        s += tmp[yy * w + x]!;
        c++;
      }
      out[y * w + x] = s / c;
    }
  }
  return out;
}

function toPng(w: number, h: number, pixel: (i: number) => [number, number, number, number]): Promise<Blob> {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return Promise.reject(new Error('Canvas unavailable'));
  const img = ctx.createImageData(w, h);
  for (let i = 0; i < w * h; i++) img.data.set(pixel(i), i * 4);
  ctx.putImageData(img, 0, 0);
  return new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('PNG encode failed'))), 'image/png'));
}

/** Rebuild depth values from a stored depth PNG (after a reload). */
export async function depthFromPng(png: Blob): Promise<DepthResult> {
  const bmp = await createImageBitmap(png);
  const canvas = document.createElement('canvas');
  canvas.width = bmp.width;
  canvas.height = bmp.height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('Canvas unavailable');
  ctx.drawImage(bmp, 0, 0);
  bmp.close();
  const px = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
  const values = new Float32Array(canvas.width * canvas.height);
  for (let i = 0; i < values.length; i++) values[i] = px[i * 4]! / 255;
  return { png, width: canvas.width, height: canvas.height, values };
}
