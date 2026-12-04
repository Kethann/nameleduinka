/**
 * Finds the two main subjects of a picture or video frame (for example two
 * people), so each "spirit" echo behind a layer can bring a different one into
 * focus. There is no person detector here (too heavy for phones): a coarse
 * saliency map scores how much each spot stands out from the picture's overall
 * colour, plus its local detail, and the two strongest well-separated peaks win.
 * Coordinates are 0..1 with y going down, like the image.
 */
export interface FocusPoint { x: number; y: number }
export const GRID = 24;

/** @param rgba GRID×GRID RGBA pixels (a downscaled copy of the frame) */
export function focusPointsFromPixels(rgba: Uint8ClampedArray, grid = GRID): [FocusPoint, FocusPoint] {
  const n = grid * grid;
  const lum = new Float32Array(n);
  let mr = 0, mg = 0, mb = 0;
  for (let i = 0; i < n; i++) {
    const r = rgba[i * 4]!, g = rgba[i * 4 + 1]!, b = rgba[i * 4 + 2]!;
    mr += r; mg += g; mb += b;
    lum[i] = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  }
  mr /= n; mg /= n; mb /= n;
  const score = new Float32Array(n);
  for (let y = 0; y < grid; y++) {
    for (let x = 0; x < grid; x++) {
      const i = y * grid + x;
      const r = rgba[i * 4]!, g = rgba[i * 4 + 1]!, b = rgba[i * 4 + 2]!;
      const contrast = Math.hypot(r - mr, g - mg, b - mb);
      const right = x + 1 < grid ? lum[i + 1]! : lum[i]!;
      const down = y + 1 < grid ? lum[i + grid]! : lum[i]!;
      const detail = Math.abs(lum[i]! - right) + Math.abs(lum[i]! - down);
      // Subjects rarely sit on the very border: a gentle centre bias.
      const cx = (x + 0.5) / grid - 0.5, cy = (y + 0.5) / grid - 0.5;
      score[i] = (contrast + detail * 0.6) * (1 - 0.9 * (cx * cx + cy * cy));
    }
  }
  // Blur so a peak means a region, not a single noisy pixel.
  const blur = new Float32Array(n);
  for (let y = 0; y < grid; y++) for (let x = 0; x < grid; x++) {
    let s = 0, w = 0;
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
      const xx = x + dx, yy = y + dy;
      if (xx < 0 || yy < 0 || xx >= grid || yy >= grid) continue;
      const k = 3 - Math.max(Math.abs(dx), Math.abs(dy));
      s += score[yy * grid + xx]! * k; w += k;
    }
    blur[y * grid + x] = s / w;
  }
  const at = (i: number): FocusPoint => ({ x: (i % grid + 0.5) / grid, y: (Math.floor(i / grid) + 0.5) / grid });
  let best = 0;
  for (let i = 1; i < n; i++) if (blur[i]! > blur[best]!) best = i;
  const a = at(best);
  // The second subject must be clearly elsewhere in the picture.
  let second = -1;
  for (let i = 0; i < n; i++) {
    const p = at(i);
    if (Math.hypot(p.x - a.x, p.y - a.y) < 0.3) continue;
    if (second < 0 || blur[i]! > blur[second]!) second = i;
  }
  // Nothing stands out (a flat picture): split the frame left/right so both echoes still differ.
  const flat = blur[best]! < 1e-3;
  const b = second < 0 || flat ? { x: a.x < 0.5 ? 0.7 : 0.3, y: a.y } : at(second);
  return flat ? [{ x: 0.3, y: 0.5 }, { x: 0.7, y: 0.5 }] : [a, b];
}

let canvas: HTMLCanvasElement | OffscreenCanvas | null = null;
let ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null = null;
/** Focus points of an image, canvas or playing video frame; null if it cannot be read yet. */
export function focusPointsOf(source: CanvasImageSource): [FocusPoint, FocusPoint] | null {
  try {
    if (!ctx) {
      canvas = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(GRID, GRID) : Object.assign(document.createElement('canvas'), { width: GRID, height: GRID });
      ctx = canvas.getContext('2d', { willReadFrequently: true }) as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null;
      if (!ctx) return null;
    }
    ctx.clearRect(0, 0, GRID, GRID);
    ctx.drawImage(source, 0, 0, GRID, GRID);
    return focusPointsFromPixels(ctx.getImageData(0, 0, GRID, GRID).data);
  } catch {
    return null; // not decoded yet, or a cross-origin frame
  }
}
