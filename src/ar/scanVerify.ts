import { pictureSignature, verifyPicture, VERIFY_SIZE, type PictureSignature } from './patchVerify';
import { perspectiveWarpRgba, type QuadCorners } from './visionScanner';

/**
 * A scan only opens an experience when at least this share of the picture's parts match the saved
 * picture, part by part and in place (owner's rule: 80%). Feature matching alone can be fooled by a
 * look-alike; this check compares what is actually printed in every part of the picture.
 */
export const MATCH_THRESHOLD = 0.8;

/**
 * Where the tracked picture's corners are in the camera frame (0..1), from MindAR's own pose and
 * projection, so the crop is exact (no guessed lens).
 * MindAR's world matrix maps picture pixels with y up: (0, h) is the top-left corner.
 */
export function poseQuad(world: readonly number[], dims: readonly [number, number], proj: readonly number[]): QuadCorners | null {
  if (world.length < 16 || proj.length < 16) return null;
  const [w, h] = dims;
  const corner = (x: number, y: number) => {
    const vx = world[0]! * x + world[4]! * y + world[12]!;
    const vy = world[1]! * x + world[5]! * y + world[13]!;
    const vz = world[2]! * x + world[6]! * y + world[14]!;
    const vw = world[3]! * x + world[7]! * y + world[15]!;
    const cx = proj[0]! * vx + proj[4]! * vy + proj[8]! * vz + proj[12]! * vw;
    const cy = proj[1]! * vx + proj[5]! * vy + proj[9]! * vz + proj[13]! * vw;
    const cw = proj[3]! * vx + proj[7]! * vy + proj[11]! * vz + proj[15]! * vw;
    if (!(cw > 1e-6)) return null;
    const p = { x: (cx / cw + 1) / 2, y: (1 - cy / cw) / 2 };
    return Number.isFinite(p.x) && Number.isFinite(p.y) ? p : null;
  };
  const tl = corner(0, h), tr = corner(w, h), br = corner(w, 0), bl = corner(0, 0);
  return tl && tr && br && bl ? { tl, tr, br, bl } : null;
}

/** RGBA pixels of any picture source, at most `max` on its long side. */
export function rgbaOf(source: CanvasImageSource, width: number, height: number, max = 720) {
  const k = Math.min(1, max / Math.max(width, height));
  const w = Math.max(1, Math.round(width * k)), h = Math.max(1, Math.round(height * k));
  const canvas = document.createElement('canvas');
  canvas.width = w; canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(source, 0, 0, w, h);
  return { data: ctx.getImageData(0, 0, w, h).data, width: w, height: h };
}

/** Signature of the whole saved picture, stretched to the check size like every straightened scan. */
export function signatureOfPicture(source: CanvasImageSource, width: number, height: number): PictureSignature {
  const { data, width: w, height: h } = rgbaOf(source, width, height, 480);
  const whole: QuadCorners = { tl: { x: 0, y: 0 }, tr: { x: 1, y: 0 }, br: { x: 1, y: 1 }, bl: { x: 0, y: 1 } };
  return pictureSignature(perspectiveWarpRgba(data, w, h, whole, VERIFY_SIZE, VERIFY_SIZE));
}

/** Straighten the picture's area out of a frame and compare it with the saved picture. Returns 0..1. */
export function matchRatio(saved: PictureSignature, frame: { data: Uint8ClampedArray; width: number; height: number }, quad: QuadCorners): number {
  const scan = pictureSignature(perspectiveWarpRgba(frame.data, frame.width, frame.height, quad, VERIFY_SIZE, VERIFY_SIZE));
  return verifyPicture(saved, scan, MATCH_THRESHOLD).ratio;
}

const savedCache = new Map<string, Promise<PictureSignature>>();
/** Saved picture signature by URL, decoded once per session. */
export function savedSignature(url: string): Promise<PictureSignature> {
  let entry = savedCache.get(url);
  if (!entry) {
    entry = (async () => {
      const image = new Image();
      image.crossOrigin = 'anonymous';
      image.src = url;
      await image.decode();
      return signatureOfPicture(image, image.naturalWidth, image.naturalHeight);
    })();
    entry.catch(() => savedCache.delete(url));
    savedCache.set(url, entry);
  }
  return entry;
}
