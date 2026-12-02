import { decode, encode } from '@msgpack/msgpack';
import { loadMind } from '../ar/ImageTracker';

/**
 * Tracking files (MindAR .mind format, msgpack {v: 2, dataList: [...]}).
 *
 * Each poster is compiled once, on its own, when its image is uploaded. The
 * combined file the scanner loads is made by joining those per-poster entries,
 * so adding or changing one poster never requires recompiling the others.
 */

const MIND_VERSION = 2;

interface MindFile {
  v: number;
  dataList: MindEntry[];
}
interface MindEntry {
  targetImage: { width: number; height: number };
  matchingData: { maximaPoints?: unknown[]; minimaPoints?: unknown[] }[];
  trackingData: { points?: unknown[] }[];
}

function decodeMind(data: Uint8Array): MindFile {
  const file = decode(data) as MindFile;
  if (!file || file.v !== MIND_VERSION || !Array.isArray(file.dataList)) {
    throw new Error('Tracking data is from an unsupported MindAR version; rebuild it.');
  }
  return file;
}

/** Join single- or multi-target files in order. Target i of the result = i-th entry overall. */
export function mergeTargets(files: Uint8Array[]): Uint8Array {
  const dataList: MindEntry[] = [];
  for (const f of files) dataList.push(...decodeMind(f).dataList);
  return encode({ v: MIND_VERSION, dataList });
}

export function countTargets(data: Uint8Array): number {
  return decodeMind(data).dataList.length;
}

export interface DetailReport {
  /** Feature points found for detection (first scale). */
  matchPoints: number;
  /** Feature points used for frame-to-frame tracking (all scales). */
  trackPoints: number;
  /** A target-quality guide, based on features—not camera confidence. */
  score: number;
  level: 'good' | 'fair' | 'poor';
  message: string;
  advice: string;
}

/**
 * How trackable an image is, from the features MindAR found.
 * Calibrated on test images: a gradient with one word scores ~41/4, a few
 * outlined shapes ~129/10, dense detailed artwork ~480/88 (tracking points
 * level off around 90-100 at 1000 px).
 */
export function detailReport(data: Uint8Array): DetailReport {
  const entry = decodeMind(data).dataList[0];
  if (!entry) throw new Error('Empty tracking data');
  const first = entry.matchingData[0];
  const matchPoints = (first?.maximaPoints?.length ?? 0) + (first?.minimaPoints?.length ?? 0);
  const trackPoints = entry.trackingData.reduce((n, s) => n + (s.points?.length ?? 0), 0);
  // This guides image choice. MindAR makes its real match decision
  // geometrically, so this is intentionally not shown as match confidence.
  const score = Math.round(100 * (0.7 * Math.min(1, matchPoints / 400) + 0.3 * Math.min(1, trackPoints / 100)));
  if (matchPoints < 60 || trackPoints < 25) {
    return {
      matchPoints,
      trackPoints,
      score,
      level: 'poor',
      message:
        'This image has too little detail to be recognised reliably. Add texture, text or contrast, and avoid large plain areas.',
      advice: 'Replace it before printing. Fine detail, edges and varied tones scan much better.',
    };
  }
  if (matchPoints < 200 || trackPoints < 60) {
    return {
      matchPoints,
      trackPoints,
      score,
      level: 'fair',
      message: 'This image should work, but may be slow to recognise in low light or at an angle. Test it on a real print.',
      advice: 'Print at the final size, then test it in normal room light before sharing it.',
    };
  }
  return {
    matchPoints,
    trackPoints,
    score,
    level: 'good',
    message: 'Plenty of detail for tracking.',
    advice: 'Ready to print and scan. Keep the printed picture sharp and free of glare.',
  };
}

/** Longest side used for compiling. Larger images compile slowly and track no better. */
const COMPILE_MAX_SIDE = 1000;

/** Compile one poster image into single-target tracking data, in the browser. */
export async function compileTarget(
  image: Blob | string,
  onProgress?: (percent: number) => void,
): Promise<{ data: Uint8Array; width: number; height: number }> {
  const { Compiler } = await loadMind();
  const img = await loadImage(image);
  const scale = Math.min(1, COMPILE_MAX_SIDE / Math.max(img.naturalWidth, img.naturalHeight));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
  canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas is not available in this browser');
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  const compiler = new Compiler();
  await compiler.compileImageTargets([canvas], (p) => onProgress?.(Math.min(100, p)));
  const data = new Uint8Array(compiler.exportData());
  return { data, width: img.naturalWidth, height: img.naturalHeight };
}

export function loadImage(src: Blob | string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const url = typeof src === 'string' ? src : URL.createObjectURL(src);
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      if (typeof src !== 'string') URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      if (typeof src !== 'string') URL.revokeObjectURL(url);
      reject(new Error('That file could not be read as an image.'));
    };
    img.src = url;
  });
}

/** Take one target out of a multi-target file (to open a single poster or gift). */
export function pickTarget(data: Uint8Array, index: number): Uint8Array {
  const file = decodeMind(data);
  const entry = file.dataList[index];
  if (!entry) throw new Error(`The tracking file has no target ${index}.`);
  return encode({ v: MIND_VERSION, dataList: [entry] });
}
