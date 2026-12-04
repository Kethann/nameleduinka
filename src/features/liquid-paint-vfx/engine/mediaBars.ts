/**
 * Black bars baked into a video or photo (letterbox, pillarbox, screen recordings with dark
 * margins) show as straight dark strips along a layer's edge. This finds them so the layer only
 * shows the real picture.
 *
 * Works on a small RGBA sample (top row first). Returns the content rectangle in texture UV
 * (x0, y0, x1, y1, y up), or null when the frame is too dark to judge (a fade to black).
 */
export type CropRect = [number, number, number, number];

export const FULL_CROP: CropRect = [0, 0, 1, 1];
/** Never cut more than this share from one side: a dark picture is not a bar. */
const MAX_SIDE = 0.22;
/** A bar is near black on every pixel of its row or column (0..255 luma). */
const BAR_LUMA = 26;

export function findContentRect(data: Uint8ClampedArray, width: number, height: number): CropRect | null {
  const luma = (x: number, y: number) => {
    const i = (y * width + x) * 4;
    return 0.2126 * data[i]! + 0.7152 * data[i + 1]! + 0.0722 * data[i + 2]!;
  };
  const colDark = (x: number) => { for (let y = 0; y < height; y++) if (luma(x, y) > BAR_LUMA) return false; return true; };
  const rowDark = (y: number) => { for (let x = 0; x < width; x++) if (luma(x, y) > BAR_LUMA) return false; return true; };

  let darkCols = 0;
  for (let x = 0; x < width; x++) if (colDark(x)) darkCols++;
  if (darkCols > width * 0.7) return null; // the whole frame is dark: judge another frame

  const maxX = Math.floor(width * MAX_SIDE), maxY = Math.floor(height * MAX_SIDE);
  let left = 0; while (left < maxX && colDark(left)) left++;
  let right = 0; while (right < maxX && colDark(width - 1 - right)) right++;
  let top = 0; while (top < maxY && rowDark(top)) top++;
  let bottom = 0; while (bottom < maxY && rowDark(height - 1 - bottom)) bottom++;
  // One dark pixel row is just a dark edge in the picture; cut a hair more than the bar so no dark line is left.
  const cut = (n: number, size: number) => (n >= 2 ? Math.min(MAX_SIDE, (n + 0.6) / size) : 0);
  return [cut(left, width), cut(bottom, height), 1 - cut(right, width), 1 - cut(top, height)];
}

/** For a playing video: keep the smallest cut seen, so a dark scene never crops real picture. */
export function mergeCrop(previous: CropRect | null, next: CropRect | null): CropRect | null {
  if (!next) return previous;
  if (!previous) return next;
  return [Math.min(previous[0], next[0]), Math.min(previous[1], next[1]), Math.max(previous[2], next[2]), Math.max(previous[3], next[3])];
}
