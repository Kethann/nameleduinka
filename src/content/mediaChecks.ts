/** Upload rules from the plan, plus checks that catch files that would fail on some phones. */

export const LIMITS = {
  videoMaxBytes: 15 * 1024 * 1024,
  videoMinSeconds: 5,
  videoMaxSeconds: 15,
  layerMaxBytes: 10 * 1024 * 1024,
  posterImageMaxBytes: 10 * 1024 * 1024,
  /** Total media per poster. */
  posterTotalBytes: 60 * 1024 * 1024,
  /** Allowed difference between video shape and poster shape. */
  aspectTolerance: 0.03,
} as const;

/** Gifts carry personal messages, which run longer. Still under Cloudflare's free 25 MiB file limit. */
export const GIFT_LIMITS = { videoMaxBytes: 24 * 1024 * 1024, videoMinSeconds: 2, videoMaxSeconds: 60 } as const;

export interface VideoRules {
  videoMaxBytes: number;
  videoMinSeconds: number;
  videoMaxSeconds: number;
}

export interface Check {
  errors: string[];
  warnings: string[];
}

export const mb = (bytes: number) => `${(bytes / 1024 / 1024).toFixed(1)} MB`;

/**
 * Read the codec of each track from an MP4's sample descriptions ("stsd" boxes).
 * Returns four-character codes such as "avc1" (H.264), "hvc1" (HEVC), "mp4a" (AAC).
 */
export function mp4Codecs(bytes: Uint8Array): string[] {
  const found: string[] = [];
  // 's' 't' 's' 'd'
  for (let p = 4; p + 20 <= bytes.length; p++) {
    if (bytes[p] !== 0x73 || bytes[p + 1] !== 0x74 || bytes[p + 2] !== 0x73 || bytes[p + 3] !== 0x64) continue;
    // [size 4]['stsd' 4][version+flags 4][entry count 4][entry size 4][format 4]
    const f = p + 16;
    const code = String.fromCharCode(bytes[f]!, bytes[f + 1]!, bytes[f + 2]!, bytes[f + 3]!);
    if (/^[a-zA-Z0-9.]{4}$/.test(code)) found.push(code);
  }
  return [...new Set(found)];
}

export function checkCodecs(codecs: string[]): Check {
  const errors: string[] = [];
  const warnings: string[] = [];
  const video = codecs.filter((c) => /^(avc1|avc3|hvc1|hev1|vp09|av01|mp4v)$/.test(c));
  if (video.length === 0) {
    errors.push('No video track found. Export the video as MP4 with H.264.');
  } else if (!video.some((c) => c === 'avc1' || c === 'avc3')) {
    errors.push(
      `The video uses ${video.join(', ')} encoding, which some phones cannot play. Re-export it as H.264 (often called "Most compatible").`,
    );
  }
  if (!codecs.includes('mp4a')) {
    warnings.push('No AAC sound track found. The poster will play silently.');
  }
  return { errors, warnings };
}

export interface VideoMeta {
  duration: number;
  width: number;
  height: number;
}

/** Read duration and size by letting the browser decode the header. */
export function readVideoMeta(file: Blob): Promise<VideoMeta> {
  return new Promise((resolve, reject) => {
    const v = document.createElement('video');
    const url = URL.createObjectURL(file);
    const done = () => {
      window.clearTimeout(timer);
      URL.revokeObjectURL(url);
      v.removeAttribute('src');
      v.load();
    };
    const timer = window.setTimeout(() => {
      done();
      reject(new Error('This browser could not read the video in time.'));
    }, 20000);
    v.preload = 'metadata';
    v.muted = true;
    v.onloadedmetadata = () => {
      const meta = { duration: v.duration, width: v.videoWidth, height: v.videoHeight };
      done();
      resolve(meta);
    };
    v.onerror = () => {
      done();
      reject(new Error('This browser cannot play that video file.'));
    };
    v.src = url;
  });
}

/** Full check for the main poster video. */
export async function checkMainVideo(
  file: File,
  posterAspect: number | null,
  rules: VideoRules = LIMITS,
): Promise<Check & { meta?: VideoMeta }> {
  const errors: string[] = [];
  const warnings: string[] = [];
  const isMp4 = file.type === 'video/mp4' || /\.mp4$/i.test(file.name);
  if (!isMp4) errors.push('Use an MP4 file (H.264 video, AAC sound).');
  if (file.size > rules.videoMaxBytes) {
    errors.push(`The video is ${mb(file.size)}; the limit is ${mb(rules.videoMaxBytes)}. Shorten it or lower the bitrate.`);
  }
  if (errors.length) return { errors, warnings };

  const codecCheck = checkCodecs(mp4Codecs(new Uint8Array(await file.arrayBuffer())));
  errors.push(...codecCheck.errors);
  warnings.push(...codecCheck.warnings);

  let meta: VideoMeta | undefined;
  try {
    meta = await readVideoMeta(file);
  } catch (e) {
    errors.push(e instanceof Error ? e.message : String(e));
    return { errors, warnings };
  }
  if (!Number.isFinite(meta.duration) || meta.duration < rules.videoMinSeconds - 0.05 || meta.duration > rules.videoMaxSeconds + 0.05) {
    errors.push(
      `The video is ${Number.isFinite(meta.duration) ? meta.duration.toFixed(1) + ' s' : 'of unknown length'}; it must be ${rules.videoMinSeconds}–${rules.videoMaxSeconds} seconds.`,
    );
  }
  if (meta.width === 0 || meta.height === 0) {
    errors.push('The file has no picture.');
  } else if (posterAspect) {
    const va = meta.height / meta.width;
    const diff = Math.abs(va - posterAspect) / posterAspect;
    if (diff > LIMITS.aspectTolerance) {
      warnings.push(
        `The video's shape (${meta.width}×${meta.height}) differs from the poster's by ${(diff * 100).toFixed(0)}%. It will be stretched to fit the poster.`,
      );
    }
  }
  return { errors, warnings, meta };
}

export function checkLayerFile(file: File, kind: 'image' | 'video'): Check {
  const errors: string[] = [];
  const warnings: string[] = [];
  if (kind === 'image' && !/^image\/(png|jpeg|webp)$/.test(file.type)) errors.push('Use a PNG, JPEG or WebP image.');
  if (kind === 'video' && !(file.type === 'video/mp4' || file.type === 'video/webm')) errors.push('Use an MP4 or WebM video.');
  if (file.size > LIMITS.layerMaxBytes) errors.push(`The file is ${mb(file.size)}; the limit is ${mb(LIMITS.layerMaxBytes)}.`);
  if (kind === 'image' && file.type === 'image/jpeg') warnings.push('JPEG has no transparency. Use PNG or WebP for cut-outs.');
  if (kind === 'video' && file.type === 'video/webm') {
    warnings.push('WebM transparency does not play on iPhone. For see-through video on all phones, use a packed-alpha MP4.');
  }
  return { errors, warnings };
}

export function totalBytes(files: Record<string, Blob>): number {
  return Object.values(files).reduce((n, f) => n + f.size, 0);
}

export function fileExtension(file: File): string {
  const fromName = /\.([a-z0-9]{2,5})$/i.exec(file.name)?.[1]?.toLowerCase();
  if (fromName) return fromName === 'jpeg' ? 'jpg' : fromName;
  const map: Record<string, string> = {
    'image/png': 'png',
    'image/jpeg': 'jpg',
    'image/webp': 'webp',
    'video/mp4': 'mp4',
    'video/webm': 'webm',
  };
  return map[file.type] ?? 'bin';
}
