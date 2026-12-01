import { pickOnsets, pickPeaks, type FrameStat, type VideoAnalysis } from './recipeFromAnalysis';

/**
 * Analyse a video in the browser: soundtrack beats and loud moments, and per
 * frame brightness, warmth, motion, scene cuts and the hottest spot. Free and
 * private: nothing leaves the device.
 */

const FRAME_STEP = 0.2; // seconds between sampled frames
const W = 48;
const H = 72;

export async function analyzeVideo(file: Blob, onProgress?: (pct: number, label: string) => void): Promise<VideoAnalysis> {
  onProgress?.(2, 'Listening to the sound…');
  const audio = await analyzeAudio(file).catch(() => ({ beats: [] as number[], peaks: [] as number[] }));
  onProgress?.(25, 'Watching the video…');
  const visual = await analyzeFrames(file, (p) => onProgress?.(25 + p * 0.7, 'Watching the video…'));
  onProgress?.(100, 'Done');
  return { ...visual, beats: audio.beats, peaks: audio.peaks };
}

async function analyzeAudio(file: Blob): Promise<{ beats: number[]; peaks: number[] }> {
  const buf = await file.arrayBuffer();
  const Ctx = window.OfflineAudioContext ?? (window as unknown as { webkitOfflineAudioContext: typeof OfflineAudioContext }).webkitOfflineAudioContext;
  const ctx = new Ctx(1, 22050, 22050);
  const audio = await ctx.decodeAudioData(buf);
  // Mix to mono energy in short windows.
  const rate = audio.sampleRate;
  const hopSamples = Math.round(rate * 0.02); // 20 ms
  const chans = Array.from({ length: audio.numberOfChannels }, (_, c) => audio.getChannelData(c));
  const frames = Math.floor(audio.length / hopSamples);
  const env = new Float32Array(frames);
  for (let f = 0; f < frames; f++) {
    let sum = 0;
    const s0 = f * hopSamples;
    for (let i = 0; i < hopSamples; i++) {
      let v = 0;
      for (const ch of chans) v += ch[s0 + i] ?? 0;
      v /= chans.length;
      sum += v * v;
    }
    env[f] = Math.sqrt(sum / hopSamples);
  }
  const hop = hopSamples / rate;
  return { beats: pickOnsets(env, hop), peaks: pickPeaks(env, hop) };
}

function analyzeFrames(file: Blob, onProgress: (pct: number) => void): Promise<Omit<VideoAnalysis, 'beats' | 'peaks'>> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const v = document.createElement('video');
    v.muted = true;
    v.playsInline = true;
    v.preload = 'auto';
    const canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) {
      reject(new Error('Canvas unavailable'));
      return;
    }
    const frames: FrameStat[] = [];
    const cuts: number[] = [];
    const colourCounts = new Map<number, number>();
    let prev: Uint8ClampedArray | null = null;
    let t = 0;
    const cleanup = () => {
      URL.revokeObjectURL(url);
      v.removeAttribute('src');
      v.load();
    };
    const timer = window.setTimeout(() => {
      cleanup();
      reject(new Error('Video analysis took too long'));
    }, 120000);

    const sample = () => {
      ctx.drawImage(v, 0, 0, W, H);
      const px = ctx.getImageData(0, 0, W, H).data;
      let bright = 0;
      let warm = 0;
      let diff = 0;
      let hotScore = -1;
      let hu = 0.5;
      let hv = 0.5;
      // Hot spot: weighted centre of the brightest, warmest pixels.
      let wx = 0;
      let wy = 0;
      let wsum = 0;
      for (let y = 0; y < H; y++) {
        for (let x = 0; x < W; x++) {
          const i = (y * W + x) * 4;
          const r = px[i]! / 255;
          const g = px[i + 1]! / 255;
          const b = px[i + 2]! / 255;
          const l = 0.2126 * r + 0.7152 * g + 0.0722 * b;
          bright += l;
          warm += r - b;
          if (prev) diff += Math.abs(px[i]! - prev[i]!) + Math.abs(px[i + 1]! - prev[i + 1]!) + Math.abs(px[i + 2]! - prev[i + 2]!);
          const score = l * 0.7 + Math.max(0, r - b) * 0.6;
          if (score > 0.55) {
            const w = score * score;
            wx += x * w;
            wy += y * w;
            wsum += w;
          }
          if (score > hotScore) {
            hotScore = score;
            hu = x / (W - 1);
            hv = y / (H - 1);
          }
          // Coarse colour histogram (4 bits per channel) for the palette.
          const key = ((px[i]! >> 4) << 8) | ((px[i + 1]! >> 4) << 4) | (px[i + 2]! >> 4);
          colourCounts.set(key, (colourCounts.get(key) ?? 0) + 1);
        }
      }
      const n = W * H;
      if (wsum > 0) {
        hu = wx / wsum / (W - 1);
        hv = wy / wsum / (H - 1);
      }
      const motion = prev ? diff / (n * 3 * 255) : 0;
      const last = frames[frames.length - 1];
      if (last && motion > 0.18 && motion > last.motion * 2.5) cuts.push(Math.round(t * 100) / 100);
      frames.push({ t: Math.round(t * 100) / 100, brightness: bright / n, warmth: warm / n, motion, hotU: hu, hotV: hv });
      prev = new Uint8ClampedArray(px);
    };

    const next = () => {
      t += FRAME_STEP;
      if (t >= v.duration - 0.01) {
        window.clearTimeout(timer);
        const duration = v.duration;
        cleanup();
        resolve({ duration, frames, cuts, palette: topColours(colourCounts) });
        return;
      }
      onProgress((t / v.duration) * 100);
      v.currentTime = t;
    };

    v.onseeked = () => {
      try {
        sample();
      } catch (e) {
        window.clearTimeout(timer);
        cleanup();
        reject(e instanceof Error ? e : new Error(String(e)));
        return;
      }
      next();
    };
    v.onerror = () => {
      window.clearTimeout(timer);
      cleanup();
      reject(new Error('This browser cannot read that video'));
    };
    v.onloadeddata = () => {
      v.onloadeddata = null;
      if (!Number.isFinite(v.duration) || v.duration <= 0) {
        window.clearTimeout(timer);
        cleanup();
        reject(new Error('The video has no length'));
        return;
      }
      t = 0;
      v.currentTime = 0.001; // triggers the first "seeked"
    };
    v.src = url;
  });
}

/** Most common colours, skipping near-duplicates and near-black/white. */
function topColours(counts: Map<number, number>): string[] {
  const sorted = [...counts.entries()].sort((a, b) => b[1] - a[1]);
  const out: [number, number, number][] = [];
  for (const [key] of sorted) {
    const r = ((key >> 8) & 15) * 17;
    const g = ((key >> 4) & 15) * 17;
    const b = (key & 15) * 17;
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    if (max < 40 || min > 235) continue;
    if (out.some(([R, G, B]) => Math.abs(R - r) + Math.abs(G - g) + Math.abs(B - b) < 90)) continue;
    out.push([r, g, b]);
    if (out.length >= 6) break;
  }
  return out.map(([r, g, b]) => '#' + [r, g, b].map((c) => c.toString(16).padStart(2, '0')).join(''));
}
