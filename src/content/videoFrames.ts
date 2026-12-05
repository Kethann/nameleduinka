/**
 * Picking the part of a video to use, and splitting it into still frames that become picture layers.
 * The timing maths is plain and tested; the frame grab needs a browser (video + canvas).
 */

/** Seconds as m:ss.t (0:03.2). */
export function formatTime(seconds: number): string {
  const s = Math.max(0, seconds);
  const m = Math.floor(s / 60);
  const rest = s - m * 60;
  return `${m}:${rest < 10 ? '0' : ''}${rest.toFixed(1)}`;
}

/** A sensible number of frame layers for a part of this length: about one per 1.5 s, 2 to 8. */
export function autoFrameCount(length: number): number {
  return Math.max(2, Math.min(8, Math.round(length / 1.5)));
}

/**
 * Evenly spread moments inside [start, end]: the middle of each equal slice, so the first and last
 * frames are never a black lead-in or a cut-off end.
 */
export function frameTimes(start: number, end: number, count: number): number[] {
  const n = Math.max(1, Math.floor(count));
  const a = Math.max(0, Math.min(start, end));
  const b = Math.max(start, end);
  const step = (b - a) / n;
  return Array.from({ length: n }, (_, i) => +(a + step * (i + 0.5)).toFixed(3));
}

/** Clamp a chosen part to the real clip: at least 0.3 s long, inside 0..duration. */
export function clampTrim(start: number, end: number, duration: number): [number, number] {
  const d = Math.max(0.3, duration);
  const s = Math.max(0, Math.min(start, d - 0.3));
  const e = Math.max(s + 0.3, Math.min(end || d, d));
  return [+s.toFixed(2), +e.toFixed(2)];
}

function seek(video: HTMLVideoElement, time: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = window.setTimeout(() => { cleanup(); reject(new Error('The video could not be read at that moment.')); }, 8000);
    const done = () => { cleanup(); resolve(); };
    const fail = () => { cleanup(); reject(new Error('This video could not be read.')); };
    const cleanup = () => { window.clearTimeout(timer); video.removeEventListener('seeked', done); video.removeEventListener('error', fail); };
    video.addEventListener('seeked', done);
    video.addEventListener('error', fail);
    video.currentTime = time;
  });
}

/**
 * Grab still frames from a video as JPEG files (full quality, longest side capped), named after the
 * video and the moment. Runs on a separate, muted video element: the playing layers are untouched.
 */
export async function extractFrames(url: string, name: string, times: readonly number[], maxSide = 2048): Promise<File[]> {
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.preload = 'auto';
  video.crossOrigin = 'anonymous';
  video.src = url;
  try {
    await new Promise<void>((resolve, reject) => {
      if (video.readyState >= 1) { resolve(); return; }
      const timer = window.setTimeout(() => reject(new Error('The video took too long to open.')), 15000);
      video.addEventListener('loadedmetadata', () => { window.clearTimeout(timer); resolve(); }, { once: true });
      video.addEventListener('error', () => { window.clearTimeout(timer); reject(new Error('This video could not be read.')); }, { once: true });
    });
    const k = Math.min(1, maxSide / Math.max(video.videoWidth, video.videoHeight, 1));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(video.videoWidth * k));
    canvas.height = Math.max(1, Math.round(video.videoHeight * k));
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('This browser cannot read video frames.');
    const base = name.replace(/\.[^.]+$/, '') || 'video';
    const files: File[] = [];
    for (const t of times) {
      await seek(video, Math.min(t, Math.max(0, video.duration - 0.05)));
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.92));
      if (!blob) throw new Error('A frame could not be saved.');
      files.push(new File([blob], `${base} ${formatTime(t).replace(':', 'm')}s.jpg`, { type: 'image/jpeg' }));
    }
    return files;
  } finally {
    video.removeAttribute('src');
    video.load();
  }
}
