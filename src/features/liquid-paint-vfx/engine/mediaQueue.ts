import * as THREE from 'three';
import { DEFAULT_MEDIA_PLACEMENT, type GalleryText, type LayerEntrance, type MediaPlacement } from '../../../content/gallerySettings';
import { placeMedia } from '../../../content/mediaPlacement';
import type { MediaMode, PaletteSwatch, PhotoFrame, VideoClip } from '../types';
import { createLayerShaderMaterial, createLayerSmokeGeometry, createLayerSmokeMaterial, LAYER_PAD } from './shaders';
import { focusPointsOf, type FocusPoint } from './focusPoints';
import { findContentRect, mergeCrop, type CropRect } from './mediaBars';
import { orderedLayers, type LayerCounts, type LayerKind, type LayerRef } from '../../../content/layerOrder';

const DEMO_W = 512;
const DEMO_H = 288;
const Z_BACK = 0.35;
/** Where a layer reads best: large, in front, before it recedes. Audio and focus follow it. */
const HERO_PROGRESS = 0.3;
const ADVANCE_RATE = 0.095;
const MAX_WIDE = 1.9; // a very wide layer (panorama, long text) is fitted to this width/height ratio

export type { LayerKind, LayerRef } from '../../../content/layerOrder';

/**
 * Play order of the flying layers: the creator's dragged order, with any layer
 * not yet placed following in the default interleaved order. The on-frame main
 * video belongs to the target picture, not the flying queue.
 */
export function layerOrder(counts: LayerCounts, skipFirstVideo: boolean, saved: readonly string[] = []): LayerRef[] {
  return orderedLayers(counts, saved).filter((ref) => !(skipFirstVideo && ref.kind === 'video' && ref.index === 0));
}
/** Break text into lines of at most `max` characters, keeping the creator's own line breaks. */
export function wrapLayerText(text: string, max: number): string[] {
  const lines: string[] = [];
  for (const para of text.split(/\r?\n/)) {
    let line = '';
    for (const word of para.split(/\s+/).filter(Boolean)) {
      for (let w = word; w.length; w = w.slice(max)) {
        const piece = w.slice(0, max);
        if (!line) line = piece;
        else if (line.length + 1 + piece.length <= max) line += ` ${piece}`;
        else { lines.push(line); line = piece; }
      }
    }
    if (line) lines.push(line);
  }
  return lines.length ? lines.slice(0, 6) : [' '];
}

interface QueueItem {
  kind: LayerKind | 'demo';
  index: number;
  texture: THREE.Texture;
  aspect: number;
  hasAlpha: boolean;
  isVideo: boolean;
  color: THREE.Color;
  /** The real picture inside the texture (x0, y0, x1, y1 in UV): black bars are left out. */
  crop: THREE.Vector4;
  quad: THREE.Color[];
  /** Text only: top padding, line height (fractions of the height), line count, reveal (0 write, 1 type, 2 fade). w = -1: not text. */
  textLayout: THREE.Vector4;
}
const NO_TEXT = new THREE.Vector4(0, 0, 0, -1);
interface ClipResource { clip: VideoClip; video: HTMLVideoElement; texture: THREE.VideoTexture; color: THREE.Color; quad: THREE.Color[]; crop: THREE.Vector4; bars: CropRect | null; barChecks: number }
interface PictureResource { key: string; canvas: HTMLCanvasElement; texture: THREE.CanvasTexture; aspect: number; hasAlpha: boolean; color: THREE.Color; crop?: THREE.Vector4; quad?: THREE.Color[]; textLayout?: THREE.Vector4 }
/** Layer frame for the room particles: where it is, how big, how visible and its colour. */
export interface LayerFrame {
  position: THREE.Vector3; halfW: number; halfH: number;
  /** World-space half-width and half-height axes, following the layer's own tilt and turn. */
  axisX: THREE.Vector3; axisY: THREE.Vector3;
  /** 0..1: how much the particles gather on it now (it is flying and visible). */
  strength: number;
  progress: number; visibility: number;
  color: THREE.Color;
  /** Colours of its four parts: top-left, top-right, bottom-left, bottom-right. */
  quad: THREE.Color[];
}

const BAR_SIZE = 48;
let barCtx: CanvasRenderingContext2D | null = null;
/** Content rectangle of a frame (black bars left out), or null if it is too dark to tell. */
function detectBars(source: CanvasImageSource): CropRect | null {
  try {
    if (!barCtx) {
      const c = document.createElement('canvas');
      c.width = BAR_SIZE; c.height = BAR_SIZE;
      barCtx = c.getContext('2d', { willReadFrequently: true });
    }
    if (!barCtx) return null;
    barCtx.clearRect(0, 0, BAR_SIZE, BAR_SIZE);
    barCtx.drawImage(source, 0, 0, BAR_SIZE, BAR_SIZE);
    return findContentRect(barCtx.getImageData(0, 0, BAR_SIZE, BAR_SIZE).data, BAR_SIZE, BAR_SIZE);
  } catch { return null; }
}
const FULL = () => new THREE.Vector4(0, 0, 1, 1);
const SOUND_GESTURES = ['pointerup', 'touchend', 'click', 'keydown'] as const;
/** Film light-leak colours: each layer gets two of these (nudged towards its own colour). */
// Taken from real film burns: mostly warm (amber, orange, red), with magenta, violet and a cool teal.
const LEAK_PALETTE = [
  new THREE.Color(1.0, 0.45, 0.1), new THREE.Color(0.95, 0.16, 0.12), new THREE.Color(0.92, 0.2, 0.62),
  new THREE.Color(0.55, 0.22, 0.95), new THREE.Color(1.0, 0.62, 0.16), new THREE.Color(0.12, 0.72, 0.8),
  new THREE.Color(1.0, 0.74, 0.22), new THREE.Color(0.98, 0.3, 0.2),
];
const leakHsl = { h: 0, s: 0, l: 0 };
interface Slot {
  mesh: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;
  /** Volumetric edge smoke, a child of the layer so it travels with it. */
  smoke: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial>;
  /** See-through "spirit" copies just behind the layer, each focused on a different subject. */
  echoes: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>[];
  progress: number;
  segmentId: number;
  item: QueueItem | null;
}

function sampleImageInfo(source: CanvasImageSource, ctx: CanvasRenderingContext2D): { color: THREE.Color; hasAlpha: boolean; quad: THREE.Color[] } {
  ctx.clearRect(0, 0, 16, 16);
  ctx.drawImage(source, 0, 0, 16, 16);
  const data = ctx.getImageData(0, 0, 16, 16).data;
  let best = -1; let r = 180; let g = 120; let b = 80; let transparent = 0;
  // Each quarter's own colour (vivid pixels count more), for particles that take the colours around a layer.
  const sums = Array.from({ length: 4 }, () => [0, 0, 0, 0]);
  for (let i = 0; i < data.length; i += 4) {
    const pr = data[i] ?? 0; const pg = data[i + 1] ?? 0; const pb = data[i + 2] ?? 0; const pa = data[i + 3] ?? 0;
    if (pa < 235) transparent++;
    if (pa < 128) continue;
    const sat = Math.max(pr, pg, pb) - Math.min(pr, pg, pb);
    const lum = (pr + pg + pb) / 3;
    // Prefer vivid, mid-bright colours: they make a believable glow.
    const score = (sat * 1.6 + 20) * (lum > 25 && lum < 235 ? 1 : 0.25);
    if (score > best) { best = score; r = pr; g = pg; b = pb; }
    const px = (i / 4) % 16, py = Math.floor(i / 64);
    const q = sums[(py < 8 ? 0 : 2) + (px < 8 ? 0 : 1)]!;
    const w = score;
    q[0]! += pr * w; q[1]! += pg * w; q[2]! += pb * w; q[3]! += w;
  }
  const color = new THREE.Color(r / 255, g / 255, b / 255);
  // Lifted to a glowing brightness (same hue), so particles in a dark part still show.
  const lift = (c: THREE.Color) => { const m = Math.max(c.r, c.g, c.b); return m > 0.02 && m < 0.45 ? c.multiplyScalar(0.45 / m) : c; };
  const quad = sums.map(([sr, sg, sb, sw]) => lift(sw! > 0 ? new THREE.Color(sr! / sw! / 255, sg! / sw! / 255, sb! / sw! / 255) : color.clone()));
  return { color, hasAlpha: transparent > 8, quad };
}
const quadOf = (c: THREE.Color) => [c.clone(), c.clone(), c.clone(), c.clone()];

const hash = (n: number) => { const x = Math.sin(n * 12.9898 + 4.1) * 43758.5453; return x - Math.floor(x); };

/** See-through strength of each spirit echo, nearest first. */
const ENTRANCE_CODE: Record<LayerEntrance, number> = { smoke: 0, brush: 1, fade: 2, rise: 3 };
const ECHO_STRENGTH = [0.58, 0.46, 0.34, 0.24];
const echoInverse = new THREE.Matrix4();
const echoTarget = new THREE.Vector3();
const scratchScale = new THREE.Vector3();
const scratchQuat = new THREE.Quaternion();

export class MediaDepthQueue {
  /** The flying layers. */
  readonly group = new THREE.Group();
  /** Additive overlays, kept apart from the layers (empty: no light streak by design). */
  readonly overlay = new THREE.Group();
  private slots: Slot[] = [];
  private readonly slotCount: number;
  private readonly maxImageSide: number;
  private readonly lowTier: boolean;
  private items: QueueItem[] = [];
  private activeCount = 0;
  private nextSegmentId = 0;
  private targetOnFrame = false;
  private playing = true;
  private suspended = false;
  private unmuteVideo = false;
  private visibility = 0;
  private smokeBlend = 0.6;
  private echoes = true;
  private lightLeaks = true;
  private readonly leakTint = new THREE.Color();
  /** New every time the gallery opens, so the smoke never forms the same way twice. */
  private readonly sessionSeed = Math.random() * 997;
  /** Main subjects of each picture / video / demo, refreshed for moving media. */
  private focus = new WeakMap<THREE.Texture, [FocusPoint, FocusPoint]>();
  private frameScale = 1;
  private frameSpread = 1;
  /** Animation time for the echoes' slow drift (follows the paused clock). */
  private echoClock = 0;
  private frameDepth = 1;
  private nearLimit = Infinity;
  private palette: PaletteSwatch[];
  private videoPlacements: MediaPlacement[] = [];
  private photoPlacements: MediaPlacement[] = [];
  private textPlacements: MediaPlacement[] = [];
  private savedOrder: readonly string[] = [];
  private clips: ClipResource[] = [];
  private photos: PictureResource[] = [];
  private texts: PictureResource[] = [];
  private demos: PictureResource[] = [];
  private offscreen = new Set<number>();
  private sampleCtx: CanvasRenderingContext2D;
  private sampleTimer = 0;
  private pendingLoads = new Set<() => void>();
  private loadGeneration = 0;
  private videoUrl: string | null = null;
  private heroColor = new THREE.Color(1, 1, 1);
  private heroStrength = 0;

  constructor(initialPalette: PaletteSwatch[], options: { lowTier?: boolean } = {}) {
    // Sound may only start inside a real user gesture: on phones a touch counts when it ends (not when it
    // starts), so listen to the events browsers accept. Unmuting outside a gesture makes Safari pause the video.
    if (typeof window !== 'undefined') for (const type of SOUND_GESTURES) window.addEventListener(type, this.allowSound, true);
    this.palette = initialPalette;
    this.lowTier = !!options.lowTier;
    this.slotCount = this.lowTier ? 4 : 6;
    // Sharp on large screens (tablets, desktops), still light enough for phones' GPU memory.
    this.maxImageSide = this.lowTier ? 1280 : 2048;
    const sample = document.createElement('canvas');
    sample.width = 16; sample.height = 16;
    this.sampleCtx = sample.getContext('2d', { willReadFrequently: true }) as CanvasRenderingContext2D;

    for (let k = 0; k < 4; k++) {
      const canvas = document.createElement('canvas');
      canvas.width = DEMO_W; canvas.height = DEMO_H;
      this.demos.push({ key: `demo-${k}`, canvas, texture: this.canvasTexture(canvas), aspect: DEMO_W / DEMO_H, hasAlpha: false, color: this.getPaletteColor(k) });
    }

    const geom = new THREE.PlaneGeometry(1, 1, 1, 1);
    const smokeGeom = createLayerSmokeGeometry(this.lowTier ? 16 : 34);
    for (let i = 0; i < this.slotCount; i++) {
      const mat = createLayerShaderMaterial(this.demos[0]!.texture, this.lowTier);
      const mesh = new THREE.Mesh(geom, mat);
      mesh.visible = false;
      const smoke = new THREE.Mesh(smokeGeom, createLayerSmokeMaterial(this.demos[0]!.texture, this.lowTier));
      smoke.frustumCulled = false;
      mesh.add(smoke);
      // Echoes always use the cheaper noise: they are faint, and phones stay smooth.
      const echoes = Array.from({ length: this.lowTier ? 3 : 4 }, () => {
        const echo = new THREE.Mesh(geom, createLayerShaderMaterial(this.demos[0]!.texture, true));
        echo.visible = false;
        echo.frustumCulled = false;
        mesh.add(echo);
        return echo;
      });
      this.group.add(mesh);
      this.slots.push({ mesh, smoke, echoes, progress: 0, segmentId: i, item: null });
    }
    this.rebuildItems();
  }

  private canvasTexture(canvas: HTMLCanvasElement, crisp = false): THREE.CanvasTexture {
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.magFilter = THREE.LinearFilter;
    if (crisp) {
      // Photos and text stay sharp and free of shimmer when small, far away or seen at an angle.
      tex.minFilter = THREE.LinearMipmapLinearFilter;
      tex.generateMipmaps = true;
      tex.anisotropy = this.lowTier ? 2 : 8;
    } else {
      tex.minFilter = THREE.LinearFilter;
      tex.generateMipmaps = false;
    }
    return tex;
  }

  private getPaletteColor(idx: number): THREE.Color {
    if (this.palette.length === 0) return new THREE.Color(0xd99b52);
    const p = this.palette[idx % this.palette.length]!;
    return new THREE.Color(p.r / 255, p.g / 255, p.b / 255);
  }

  // ---- settings ---------------------------------------------------------------

  setPlacements(videos: MediaPlacement[], photos: MediaPlacement[], texts: MediaPlacement[] = this.textPlacements): void {
    this.videoPlacements = videos;
    this.photoPlacements = photos;
    this.textPlacements = texts;
    this.syncPlayback();
  }
  setPalette(palette: PaletteSwatch[]): void {
    this.palette = palette;
    this.demos.forEach((d, k) => d.color.copy(this.getPaletteColor(k)));
  }
  setSmokeBlend(blend: number): void { this.smokeBlend = blend; }
  setSpiritEchoes(on: boolean): void { this.echoes = on; }
  setLightLeaks(on: boolean): void { this.lightLeaks = on; }
  /** Apply the creator's dragged order. Unchanged orders do not restart the flight. */
  setLayerOrder(order: readonly string[]): void {
    if (order.join() === this.savedOrder.join()) return;
    this.savedOrder = [...order];
    this.rebuildItems();
  }
  setFrameScale(scale: number): void { this.frameScale = scale; }
  setFrameSpread(spread: number): void { this.frameSpread = spread; }
  setFrameDepth(depth: number): void { this.frameDepth = depth; }
  /** Nearest z a layer may start from: in Camera view the real phone can be close to the picture. */
  setNearLimit(z: number): void { this.nearLimit = z; }
  setUnmuteVideo(unmute: boolean): void { this.unmuteVideo = unmute; this.updateVideoAudio(); }
  setPlaying(playing: boolean): void { this.playing = playing; this.syncPlayback(); }
  /** Rewind every clip to its first frame (Replay). */
  restart(): void {
    this.clips.forEach((c, index) => { try { c.video.currentTime = this.trimOf(index, c.video)[0]; } catch { /* not seekable yet */ } });
    // Replay starts the flight itself from the beginning too, not only the videos.
    this.rebuildItems();
    this.syncPlayback();
  }
  setSuspended(suspended: boolean): void { this.suspended = suspended; this.syncPlayback(); }

  /** 'demo' only while nothing has been uploaded; any video, picture or text makes it 'media'. */
  getMode(): MediaMode {
    return this.clips.length + this.photos.length + this.texts.length > 0 ? 'media' : 'demo';
  }
  /** The first clip doubles as the target frame's video: same decoder, same texture. */
  getTargetVideoTexture(): THREE.VideoTexture | null {
    return this.videoPlacements[0]?.visible !== false ? this.clips[0]?.texture ?? null : null;
  }
  /** How many layers have started their flight so far (a new one means a new whoosh). */
  get flightsStarted(): number { return this.nextSegmentId; }
  /** Colour and strength of the layer flying past right now, for tinting the room smoke. */
  getHeroTint(): { color: THREE.Color; strength: number } {
    return { color: this.heroColor, strength: this.heroStrength };
  }

  async warmUp(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera) {
    const visible = this.slots.map((slot) => slot.mesh.visible);
    this.slots.forEach((slot) => { slot.mesh.visible = true; });
    try { await renderer.compileAsync(scene, camera); }
    finally { this.slots.forEach((slot, i) => { slot.mesh.visible = visible[i]!; }); }
  }

  // ---- media ------------------------------------------------------------------

  private clearVideoElements(): void {
    this.loadGeneration++;
    for (const cancel of [...this.pendingLoads]) cancel();
    for (const c of this.clips) {
      c.video.removeEventListener('pause', this.onClipPaused);
      c.video.pause();
      c.video.removeAttribute('src');
      c.video.load();
      c.texture.dispose();
    }
    this.clips = [];
    if (this.videoUrl) { URL.revokeObjectURL(this.videoUrl); this.videoUrl = null; }
  }

  async setVideoFile(file: File): Promise<void> {
    const url = URL.createObjectURL(file);
    await this.setVideoClips([{ id: 'single-video', name: file.name, url, duration: 12 }]);
    this.videoUrl = url;
  }

  /** Replace the video layers. Pictures and text are untouched: every kind plays together. */
  async setVideoClips(clips: VideoClip[]): Promise<void> {
    this.clearVideoElements();
    this.rebuildItems();
    const generation = this.loadGeneration;
    // One decoder per clip, never one per slot.
    const loads = clips.map((clip) => new Promise<ClipResource>((resolve, reject) => {
      const video = document.createElement('video');
      video.src = clip.url;
      video.loop = true;
      video.muted = true;
      video.playsInline = true;
      video.crossOrigin = 'anonymous';
      video.preload = 'auto';
      const cleanup = () => {
        clearTimeout(timer);
        video.removeEventListener('canplay', ready);
        video.removeEventListener('error', failed);
        this.pendingLoads.delete(cancel);
      };
      const ready = () => {
        cleanup();
        const texture = new THREE.VideoTexture(video);
        texture.colorSpace = THREE.SRGBColorSpace;
        texture.magFilter = THREE.LinearFilter;
        // Capable devices filter video like photos (no shimmer on a small or tilted layer); phones keep it cheap.
        texture.minFilter = this.lowTier ? THREE.LinearFilter : THREE.LinearMipmapLinearFilter;
        texture.generateMipmaps = !this.lowTier;
        texture.anisotropy = this.lowTier ? 1 : 4;
        resolve({ clip, video, texture, color: new THREE.Color(0xd99b52), quad: quadOf(new THREE.Color(0xd99b52)), crop: FULL(), bars: null, barChecks: 0 });
      };
      const cancel = () => {
        cleanup(); video.pause(); video.removeAttribute('src'); video.load();
        reject(new DOMException('Video loading cancelled', 'AbortError'));
      };
      const failed = () => {
        cleanup(); video.pause(); video.removeAttribute('src'); video.load();
        reject(new Error(`Could not decode video: ${clip.name}`));
      };
      const timer = setTimeout(failed, 30000);
      this.pendingLoads.add(cancel);
      video.addEventListener('canplay', ready, { once: true });
      video.addEventListener('error', failed, { once: true });
      video.load();
    }));
    const settled = await Promise.allSettled(loads);
    const loaded = settled.flatMap((r) => (r.status === 'fulfilled' ? [r.value] : []));
    if (generation !== this.loadGeneration) {
      // A newer call replaced these clips while they loaded.
      for (const c of loaded) { c.video.pause(); c.video.removeAttribute('src'); c.video.load(); c.texture.dispose(); }
      const cancelled = settled.find((r) => r.status === 'rejected');
      throw cancelled?.status === 'rejected' ? cancelled.reason : new DOMException('Video loading cancelled', 'AbortError');
    }
    const failure = settled.find((r) => r.status === 'rejected');
    if (failure?.status === 'rejected') {
      for (const c of loaded) { c.video.pause(); c.video.removeAttribute('src'); c.video.load(); c.texture.dispose(); }
      this.rebuildItems();
      throw failure.reason;
    }
    this.clips = loaded;
    for (const c of loaded) c.video.addEventListener('pause', this.onClipPaused);
    for (const c of loaded) { const info = sampleImageInfo(c.video, this.sampleCtx); c.color.copy(info.color); info.quad.forEach((q, k) => c.quad[k]!.copy(q)); this.checkVideoBars(c); }
    this.rebuildItems();
    this.syncPlayback();
    this.updateVideoAudio();
  }

  /** Replace the picture layers. Videos and text keep playing. */
  setPhotoFrames(frames: PhotoFrame[]): void {
    const previous = new Map(this.photos.map((p) => [p.key, p]));
    this.photos = frames.map((frame) => {
      const kept = previous.get(frame.id);
      if (kept) { previous.delete(frame.id); return kept; }
      return this.pictureFromImage(frame.id, frame.image);
    });
    for (const unused of previous.values()) unused.texture.dispose();
    this.rebuildItems();
  }

  /** Replace the text layers. */
  setTexts(texts: GalleryText[]): void {
    const previous = new Map(this.texts.map((t) => [t.key, t]));
    this.texts = texts.map((layer) => {
      const key = JSON.stringify([layer.text, layer.style, layer.color]);
      const kept = previous.get(key);
      if (kept) { previous.delete(key); return kept; }
      return this.pictureFromText(key, layer);
    });
    for (const unused of previous.values()) unused.texture.dispose();
    this.rebuildItems();
  }

  /** Remove every uploaded layer and show the placeholder reel. */
  useDemoReel(): void {
    this.clearVideoElements();
    this.setPhotoFrames([]);
    this.setTexts([]);
  }

  /** Downscale once at upload so phones never hold full-size camera photos on the GPU. */
  private pictureFromImage(key: string, image: HTMLImageElement): PictureResource {
    const w0 = Math.max(1, image.naturalWidth || image.width || 1);
    const h0 = Math.max(1, image.naturalHeight || image.height || 1);
    const scale = Math.min(1, this.maxImageSide / Math.max(w0, h0));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(w0 * scale));
    canvas.height = Math.max(1, Math.round(h0 * scale));
    canvas.getContext('2d')?.drawImage(image, 0, 0, canvas.width, canvas.height);
    const info = sampleImageInfo(image, this.sampleCtx);
    const bars = info.hasAlpha ? null : detectBars(canvas);
    const crop = bars ? new THREE.Vector4(...bars) : FULL();
    return { key, canvas, texture: this.canvasTexture(canvas, true), aspect: w0 / h0, hasAlpha: info.hasAlpha, color: info.color, crop, quad: info.quad };
  }

  private pictureFromText(key: string, layer: GalleryText): PictureResource {
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d') as CanvasRenderingContext2D;
    const typewriter = layer.style === 'typewriter';
    const cinema = layer.style === 'cinema';
    const hand = layer.style === 'handwritten';
    const neon = layer.style === 'neon';
    const size = typewriter ? 64 : cinema ? 84 : hand ? 96 : neon ? 88 : 92;
    // Fonts every phone, tablet and computer already has (no downloads): script faces fall back in order.
    const font = typewriter ? `600 ${size}px "Courier New", ui-monospace, monospace`
      : cinema ? `400 ${size}px Georgia, "Times New Roman", serif`
      : hand ? `400 ${size}px "Segoe Script", "Snell Roundhand", "Bradley Hand", "Brush Script MT", "Apple Chancery", cursive`
      : neon ? `300 ${size}px "Avenir Next", "Segoe UI Light", "Segoe UI", system-ui, -apple-system, sans-serif`
      : `800 ${size}px "Segoe UI", system-ui, -apple-system, sans-serif`;
    const lines = wrapLayerText(layer.style === 'title' ? layer.text.toUpperCase() : layer.text, typewriter ? 26 : cinema || hand ? 22 : 16);
    const lineHeight = size * 1.22;
    const pad = size * 0.7;
    ctx.font = font;
    const widest = Math.max(...lines.map((l) => ctx.measureText?.(l).width ?? l.length * size * 0.6));
    canvas.width = Math.min(2048, Math.ceil(widest + pad * 2));
    canvas.height = Math.ceil(lines.length * lineHeight + pad * 2);
    // Resizing resets the context, so set the font again.
    ctx.font = font;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const color = new THREE.Color(layer.color);
    const draw = (blur: number, fill: string, alpha = 1) => {
      ctx.globalAlpha = alpha;
      ctx.shadowColor = layer.color;
      ctx.shadowBlur = blur;
      ctx.fillStyle = fill;
      lines.forEach((line, i) => ctx.fillText(line, canvas.width / 2, pad + lineHeight * (i + 0.5)));
    };
    if (cinema) {
      // Film-title overlay: a wide soft glow and semi-transparent serif letters.
      draw(size * 0.8, layer.color, 0.35);
      draw(size * 0.25, '#ffffff', 0.62);
      ctx.globalAlpha = 1;
    } else if (neon) {
      // Neon tube: two wide glows in its colour, then a thin white-hot core.
      draw(size * 0.9, layer.color, 0.55);
      draw(size * 0.35, layer.color, 0.9);
      draw(size * 0.06, '#ffffff');
      ctx.globalAlpha = 1;
    } else if (hand) {
      draw(size * 0.2, layer.color, 0.5); // ink bleed
      draw(0, layer.color);
      ctx.globalAlpha = 1;
    } else {
      draw(size * 0.45, layer.color); // soft coloured glow
      draw(0, typewriter ? layer.color : '#ffffff'); // crisp letters
    }
    // Where the lines are, so the shader can write them in line by line (top first, left to right).
    const textLayout = new THREE.Vector4(pad / canvas.height, lineHeight / canvas.height, lines.length,
      layer.reveal === 'fade' ? 2 : layer.reveal === 'type' ? 1 : 0);
    return { key, canvas, texture: this.canvasTexture(canvas, true), aspect: canvas.width / canvas.height, hasAlpha: true, color, textLayout };
  }

  // ---- queue ------------------------------------------------------------------

  private rebuildItems(): void {
    const order = layerOrder({ video: this.clips.length, photo: this.photos.length, text: this.texts.length },
      this.targetOnFrame && this.clips.length > 0, this.savedOrder);
    const asItem = (kind: QueueItem['kind'], index: number, r: { texture: THREE.Texture; color: THREE.Color; crop?: THREE.Vector4; quad?: THREE.Color[]; textLayout?: THREE.Vector4 }, aspect: number, hasAlpha: boolean): QueueItem =>
      ({ kind, index, texture: r.texture, aspect, hasAlpha, isVideo: kind === 'video', color: r.color, crop: r.crop ?? FULL(),
        quad: r.quad ?? [r.color, r.color, r.color, r.color], textLayout: r.textLayout ?? NO_TEXT });
    this.items = order.map(({ kind, index }) => {
      if (kind === 'video') {
        const c = this.clips[index]!;
        return asItem('video', index, c, c.video.videoWidth && c.video.videoHeight ? c.video.videoWidth / c.video.videoHeight : 16 / 9, false);
      }
      const r = (kind === 'photo' ? this.photos : this.texts)[index]!;
      return asItem(kind, index, r, r.aspect, r.hasAlpha);
    });
    if (this.getMode() === 'demo') this.items = this.demos.map((d, k) => asItem('demo', k, d, d.aspect, false));
    // A few layers are repeated (sharing one texture and decoder) so the air is always layered.
    this.activeCount = this.getMode() === 'demo' ? this.items.length : Math.min(this.slotCount, this.items.length * 3);
    // Spread the active layers evenly along the flight so they overlap like a collage.
    this.slots.forEach((slot, i) => {
      slot.progress = ((0.42 - i / Math.max(1, this.activeCount)) % 1 + 1) % 1;
      slot.segmentId = i;
      slot.item = null;
      if (i >= this.activeCount) slot.mesh.visible = false;
    });
    this.nextSegmentId = this.activeCount;
    this.offscreen.clear();
    this.syncPlayback();
  }

  private placementFor(item: QueueItem): MediaPlacement {
    const list = item.kind === 'video' ? this.videoPlacements : item.kind === 'photo' ? this.photoPlacements
      : item.kind === 'text' ? this.textPlacements : [];
    return list[item.index] ?? DEFAULT_MEDIA_PLACEMENT;
  }

  /** The part of a clip that plays (seconds): the creator's choice, kept inside the real length. */
  private trimOf(index: number, video: HTMLVideoElement): [number, number] {
    const p = this.videoPlacements[index];
    const length = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : Infinity;
    const start = Math.min(p?.start ?? 0, Number.isFinite(length) ? Math.max(0, length - 0.1) : Infinity);
    const end = p?.end && p.end > start + 0.1 ? Math.min(p.end, length) : length;
    return [start, end];
  }

  /** Keep each video inside its chosen part: past the end it jumps back to the start (a seamless loop). */
  private keepInTrim(): void {
    this.clips.forEach((c, index) => {
      const v = c.video;
      const [start, end] = this.trimOf(index, v);
      if (start <= 0 && !Number.isFinite(end)) return;
      if (v.readyState < 1 || v.seeking) return;
      if (v.currentTime < start - 0.25 || v.currentTime >= end - 0.03) {
        try { v.currentTime = start; } catch { /* not seekable yet */ }
      }
    });
  }

  private clipWanted(index: number): boolean {
    return this.playing && !this.suspended && this.videoPlacements[index]?.visible !== false && !this.offscreen.has(index);
  }

  /** The phone refused sound: clips stay silent until the next tap allows it (no mute/unmute loop). */
  private soundBlocked = false;
  private readonly allowSound = () => {
    if (!this.unmuteVideo || !this.clips.length) return;
    this.soundBlocked = false;
    // Inside the gesture: give every playing clip the right to sound (unmute, play, and put back muted in
    // the same moment, so nothing is heard), then let the layer in front speak. Later changes of the
    // speaking layer then never make the phone pause a video.
    this.clips.forEach((c, index) => {
      if (!this.clipWanted(index)) return;
      const v = c.video;
      const wasMuted = v.muted;
      v.muted = false;
      Promise.resolve(v.play()).catch(() => undefined);
      v.muted = wasMuted;
    });
    this.updateVideoAudio();
  };
  /** The browser paused a clip that should play (for example sound refused): start it again at once. */
  private readonly onClipPaused = () => { if (this.clips.length) queueMicrotask(() => this.syncPlayback()); };
  private reconcileTimer = 0;

  /**
   * Make every clip match the timeline: playing when the experience plays, paused when it is paused.
   * A phone can refuse play() (sound not yet allowed, data not ready); then it is tried again muted,
   * and the regular check in update() keeps retrying, so a clip never stays frozen while Play shows.
   */
  private syncPlayback(): void {
    this.clips.forEach((c, index) => {
      const v = c.video;
      if (this.clipWanted(index)) {
        if (!v.paused) return;
        Promise.resolve(v.play()).catch((error: unknown) => {
          // Sound not allowed yet: play silently rather than not at all.
          if ((error as { name?: string })?.name === 'NotAllowedError' && !v.muted) {
            this.soundBlocked = true;
            v.muted = true;
            return v.play().catch(() => undefined);
          }
          return undefined;
        }).finally(() => {
          // The answer can arrive after a Pause: honour the latest choice.
          if (!this.clipWanted(index) && !v.paused) v.pause();
        });
      } else if (!v.paused) v.pause();
    });
  }

  private updateVideoAudio(): void {
    let hero: ClipResource | null = null;
    let fade = 0;
    if (this.targetOnFrame && this.clips[0] && this.videoPlacements[0]?.visible !== false) {
      hero = this.clips[0]; fade = 1;
    } else {
      let best = Infinity;
      for (const slot of this.slots) {
        if (!slot.mesh.visible || slot.item?.kind !== 'video') continue;
        const d = Math.abs(slot.progress - HERO_PROGRESS);
        if (d < best) { best = d; hero = this.clips[slot.item.index] ?? null; fade = Math.max(0, 1 - d * 2.2); }
      }
    }
    for (const c of this.clips) {
      const hear = this.unmuteVideo && !this.soundBlocked && this.visibility > 0.15 && c === hero;
      c.video.muted = !hear;
      if (hear) c.video.volume = Math.min(1, fade * this.visibility);
    }
  }

  private drawDemo(d: PictureResource, k: number, elapsed: number): void {
    const ctx = d.canvas.getContext('2d') as CanvasRenderingContext2D;
    const c1 = this.getPaletteColor(k); const c2 = this.getPaletteColor(k + 1);
    d.color.copy(c1).lerp(c2, 0.35);
    const rgb = (c: THREE.Color) => `${Math.round(c.r * 255)}, ${Math.round(c.g * 255)}, ${Math.round(c.b * 255)}`;
    const bg = ctx.createLinearGradient(0, 0, DEMO_W, DEMO_H);
    bg.addColorStop(0, '#0f0c16'); bg.addColorStop(0.5, `rgba(${rgb(c1)}, 0.55)`); bg.addColorStop(1, '#120e1b');
    ctx.fillStyle = bg; ctx.fillRect(0, 0, DEMO_W, DEMO_H);
    ctx.save();
    ctx.translate(DEMO_W / 2, DEMO_H / 2);
    ctx.rotate(elapsed * 0.18 * (k % 2 ? -1 : 1) + k * 0.8);
    for (let r = 0; r < 6; r++) {
      ctx.rotate(Math.PI / 3);
      const ray = ctx.createLinearGradient(0, 0, 260, 0);
      ray.addColorStop(0, `rgba(${rgb(c2)}, 0.42)`); ray.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = ray;
      ctx.beginPath(); ctx.moveTo(0, -14); ctx.lineTo(260, -48); ctx.lineTo(260, 48); ctx.lineTo(0, 14); ctx.closePath(); ctx.fill();
    }
    ctx.restore();
    ctx.strokeStyle = `rgba(${rgb(c2)}, 0.68)`; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.arc(DEMO_W / 2, DEMO_H / 2, 46 + Math.sin(elapsed * 1.4 + k) * 18, 0, Math.PI * 2); ctx.stroke();
    ctx.fillStyle = 'rgba(255,248,238,0.82)';
    ctx.font = '600 13px system-ui, sans-serif';
    ctx.fillText(['PREVIEW · ADD A VIDEO', 'PREVIEW · ADD A PICTURE', 'PREVIEW · ADD TEXT', 'PREVIEW · YOUR LAYERS'][k] ?? '', 24, DEMO_H - 22);
    d.texture.needsUpdate = true;
  }

  update(dt: number, elapsed: number, visibility: number, targetOnFrame = false, playing = true): void {
    if (this.playing !== playing) this.setPlaying(playing);
    // Twice a second, check the clips really follow Play/Pause (and retry any refused start).
    this.keepInTrim();
    this.reconcileTimer += dt;
    if (this.reconcileTimer >= 0.5) { this.reconcileTimer = 0; this.syncPlayback(); }
    this.visibility = visibility;
    this.echoClock = elapsed;
    if (targetOnFrame !== this.targetOnFrame) { this.targetOnFrame = targetOnFrame; this.rebuildItems(); }

    this.sampleTimer += dt;
    const sampleNow = this.sampleTimer >= 0.25;
    if (sampleNow) this.sampleTimer = 0;
    let heroDist = Infinity;
    const shownClips = new Set<number>();

    for (let i = 0; i < this.slots.length; i++) {
      const slot = this.slots[i]!;
      const mesh = slot.mesh;
      if (i >= this.activeCount) { mesh.visible = false; continue; }
      // Paused: every layer stays exactly where it is (the viewer can still look around it).
      if (visibility > 0.05 && playing) {
        slot.progress += dt * ADVANCE_RATE;
        while (slot.progress >= 1) {
          slot.progress -= 1;
          slot.segmentId = this.nextSegmentId++;
          // A wrapping layer never seeks its video: playback loops on its own.
        }
      }
      const item = this.items[slot.segmentId % this.items.length]!;
      slot.item = item;
      if (item.kind === 'video') shownClips.add(item.index);
      const placement = this.placementFor(item);
      if (visibility <= 0.01 || !placement.visible) { mesh.visible = false; continue; }

      // Flight: emerge large beside the camera, then glide back into the frame on its own lane.
      const p = slot.progress;
      const depthT = 1 - Math.pow(1 - p, 1.6);
      // A compact cluster: layers overlap at different real depths, so orbiting shows true parallax.
      const zFront = Math.max(Z_BACK + 0.45, Math.min(THREE.MathUtils.lerp(1.4, 2.9, this.frameDepth), this.nearLimit));
      const lane = slot.segmentId * 2.39996 + 0.6; // golden-angle lanes never stack two layers
      // Close together like a film collage: layers overlap and melt into each other, no empty gaps between them.
      const radius = (0.12 + 0.46 * (1 - depthT)) * this.frameSpread;
      const x = THREE.MathUtils.clamp(Math.cos(lane) * radius * 1.15 + Math.sin(elapsed * 0.27 + i * 1.9) * 0.05, -3.2, 3.2);
      const y = THREE.MathUtils.clamp(0.24 + Math.sin(lane) * radius * 0.42 + Math.cos(elapsed * 0.23 + i * 1.5) * 0.04, -0.85, 1.45);
      const z = THREE.MathUtils.lerp(zFront, Z_BACK, depthT);
      // Black bars cut away: the layer takes the shape of the real picture.
      const cw = Math.max(0.3, item.crop.z - item.crop.x), ch = Math.max(0.3, item.crop.w - item.crop.y);
      const aspect = item.aspect * (cw / ch);
      const wideFit = Math.min(1, MAX_WIDE / aspect);
      const height = THREE.MathUtils.lerp(1.62, 0.88, Math.pow(depthT, 0.85)) * this.frameScale * wideFit;
      const placed = placeMedia({ x, y, z, scale: height }, placement);
      const span = 1 + 2 * LAYER_PAD;
      const width = placed.width * aspect;
      mesh.position.set(placed.x, placed.y, placed.z);
      mesh.rotation.set(0, -placed.x * 0.14 * (1 - depthT), placed.rotation + (hash(slot.segmentId) - 0.5) * 0.1 * (1 - depthT));
      mesh.scale.set(width * span, placed.height * span, 1);
      mesh.renderOrder = 10 + Math.round((1 - depthT) * 100);
      mesh.visible = true;

      if (item.kind === 'demo') this.drawDemo(this.demos[item.index]!, item.index, elapsed);
      else if (item.kind === 'video' && sampleNow) {
        const c = this.clips[item.index];
        if (c && c.video.readyState >= 2) {
          const info = sampleImageInfo(c.video, this.sampleCtx);
          c.color.lerp(info.color, 0.6);
          // The colours around the layer follow the video as it plays.
          info.quad.forEach((q, k) => c.quad[k]!.lerp(q, 0.5));
          // Bars are looked for over the first seconds of play (every second sample), then left alone.
          if (c.barChecks < 24 && (c.barChecks++ & 1) === 0) this.checkVideoBars(c);
        }
      }

      const u = mesh.material.uniforms;
      u.uTex!.value = item.texture;
      (u.uCrop!.value as THREE.Vector4).copy(item.crop);
      (u.uText!.value as THREE.Vector4).copy(item.textLayout);
      u.uIsVideo!.value = item.isVideo ? 1 : 0;
      u.uHasAlpha!.value = item.hasAlpha ? 1 : 0;
      u.uAspect!.value = width / Math.max(0.001, placed.height);
      u.uTime!.value = elapsed;
      u.uProgress!.value = p;
      u.uVisibility!.value = visibility;
      u.uSmokeBlend!.value = this.smokeBlend;
      u.uSeed!.value = hash(slot.segmentId + this.sessionSeed + 7) * 3;
      u.uEntrance!.value = ENTRANCE_CODE[placement.entrance ?? 'brush'];
      // Light leak: two film colours of this layer's own (different for every layer), leaning a little
      // towards the layer's main colour so they belong to it.
      u.uLeak!.value = this.lightLeaks ? 1 : 0;
      if (this.lightLeaks) {
        const la = Math.floor(hash(slot.segmentId + this.sessionSeed + 11) * LEAK_PALETTE.length) % LEAK_PALETTE.length;
        const lb = (la + 2 + Math.floor(hash(slot.segmentId + this.sessionSeed + 13) * 3)) % LEAK_PALETTE.length;
        item.color.getHSL(leakHsl);
        this.leakTint.setHSL(leakHsl.h, Math.min(1, leakHsl.s * 1.4 + 0.25), 0.55);
        const leakA = u.uLeakA!.value as THREE.Color, leakB = u.uLeakB!.value as THREE.Color;
        leakA.copy(LEAK_PALETTE[la]!).lerp(this.leakTint, 0.3);
        leakB.copy(LEAK_PALETTE[lb]!).lerp(this.leakTint, 0.3);
      }

      // 3D smoke puffs share the layer's texture, so their colour is the media's own at each edge.
      const su = slot.smoke.material.uniforms;
      su.uTex!.value = item.texture;
      (su.uCrop!.value as THREE.Vector4).copy(item.crop);
      su.uIsVideo!.value = item.isVideo ? 1 : 0;
      su.uHasAlpha!.value = item.hasAlpha ? 1 : 0;
      su.uColor!.value.copy(item.color);
      su.uSize!.value = placed.height * 0.42;
      su.uTime!.value = elapsed;
      su.uProgress!.value = p;
      su.uVisibility!.value = visibility;
      // Lighter puffs than before: the room particles now carry much of the smoky edge.
      // Light smoke: the moving particles carry the edge now; the smoke only softens it.
      su.uAmount!.value = this.smokeBlend * 0.24;
      su.uSeed!.value = hash(slot.segmentId + this.sessionSeed + 3);
      slot.smoke.visible = this.smokeBlend > 0.02;
      slot.smoke.renderOrder = mesh.renderOrder;

      const d = Math.abs(p - HERO_PROGRESS);
      if (d < heroDist) { heroDist = d; this.heroColor.lerp(item.color, Math.min(1, dt * 3)); }
    }
    // Echoes need every layer's final place, so they reach the real layer behind them.
    for (let i = 0; i < this.activeCount && i < this.slots.length; i++) {
      const slot = this.slots[i]!;
      if (!slot.mesh.visible || !slot.item) { for (const e of slot.echoes) e.visible = false; continue; }
      this.updateEchoes(slot, slot.item, slot.progress, visibility, sampleNow);
    }
    // The smoke keeps the colour of the media all the way through, easing between layers without dropping out.
    const heroTarget = this.activeCount ? visibility : 0;
    this.heroStrength += (heroTarget - this.heroStrength) * Math.min(1, dt * 2.5);

    // Clips waiting their turn in a long mixed stack do not need a decoder running.
    const offscreen = new Set(this.clips.map((_, k) => k).filter((k) => !shownClips.has(k) && !(this.targetOnFrame && k === 0)));
    if (this.activeCount && [...offscreen].join() !== [...this.offscreen].join()) { this.offscreen = offscreen; this.syncPlayback(); }

    this.updateVideoAudio();
  }

  private checkVideoBars(c: ClipResource): void {
    if (c.video.readyState < 2) return;
    c.bars = mergeCrop(c.bars, detectBars(c.video));
    if (c.bars) c.crop.set(...c.bars);
  }

  /** Every flying layer slot this frame (fixed order, so particles stay with their layer), for the room particles. */
  layerFrames(out: LayerFrame[] = []): LayerFrame[] {
    const span = 1 + 2 * LAYER_PAD;
    const n = Math.min(this.activeCount, this.slots.length);
    out.length = n;
    for (let i = 0; i < n; i++) {
      const slot = this.slots[i]!;
      const f = out[i] ?? (out[i] = { position: new THREE.Vector3(), halfW: 0.5, halfH: 0.5, axisX: new THREE.Vector3(), axisY: new THREE.Vector3(), strength: 0, progress: 0, visibility: 0, color: new THREE.Color(), quad: [] });
      const p = slot.progress;
      const shown = slot.mesh.visible && !!slot.item;
      if (shown) {
        slot.mesh.getWorldPosition(f.position);
        slot.mesh.getWorldScale(scratchScale);
        f.halfW = scratchScale.x / span / 2;
        f.halfH = scratchScale.y / span / 2;
        slot.mesh.getWorldQuaternion(scratchQuat);
        f.axisX.set(f.halfW, 0, 0).applyQuaternion(scratchQuat);
        f.axisY.set(0, f.halfH, 0).applyQuaternion(scratchQuat);
        f.color = slot.item!.color;
        f.quad = slot.item!.quad;
      }
      f.progress = p;
      f.visibility = shown ? this.visibility : 0;
      f.strength = shown ? this.visibility * THREE.MathUtils.smoothstep(p, 0.03, 0.22) * (1 - THREE.MathUtils.smoothstep(p, 0.74, 0.95)) : 0;
    }
    return out;
  }

  /** The nearest visible layer behind this one (further from the viewer), or null for the deepest. */
  private layerBehind(slot: Slot): Slot | null {
    let best: Slot | null = null;
    for (let i = 0; i < this.activeCount && i < this.slots.length; i++) {
      const s = this.slots[i]!;
      if (s === slot || !s.mesh.visible || s.mesh.position.z >= slot.mesh.position.z) continue;
      if (!best || s.mesh.position.z > best.mesh.position.z) best = s;
    }
    return best;
  }

  /**
   * Spirit echoes fill the space between this layer and the one behind it:
   * copies spaced evenly along the way, each sliding, shrinking and fading
   * towards the next layer, so the layers read as one continuous trail
   * instead of separate cards with empty gaps.
   */
  private updateEchoes(slot: Slot, item: QueueItem, p: number, visibility: number, sampleNow: boolean): void {
    // Each layer sets its own echo strength (0 turns its echoes off).
    const amount = (this.placementFor(item).echo ?? 0.6) / 0.6;
    const wanted = this.echoes && item.kind !== 'text' && amount > 0.01;
    if (!wanted) { for (const e of slot.echoes) e.visible = false; return; }
    const mesh = slot.mesh;
    const behind = this.layerBehind(slot);
    mesh.updateMatrix();
    echoInverse.copy(mesh.matrix).invert();
    // Echoes stay directly behind their source. Letting them chase a layer's
    // x/y offset made the trail look like sideways duplicate cards instead of depth.
    if (behind) {
      echoTarget.copy(behind.mesh.position).applyMatrix4(echoInverse);
      echoTarget.x = 0;
      echoTarget.y = 0;
    }
    else echoTarget.set(0, 0, Z_BACK - 0.25 - mesh.position.z); // deepest layer: trail back into the picture
    const sx = behind ? behind.mesh.scale.x / mesh.scale.x : 0.8;
    const sy = behind ? behind.mesh.scale.y / mesh.scale.y : 0.8;
    const orderBehind = behind ? behind.mesh.renderOrder : mesh.renderOrder - 4;
    let focus = this.focus.get(item.texture);
    // Pictures are read once; videos and the animated demo a few times a second as their subjects move.
    if (!focus || (sampleNow && item.kind !== 'photo')) {
      const video = item.kind === 'video' ? this.clips[item.index]?.video : undefined;
      const source = video ?? (item.texture.image as CanvasImageSource | undefined);
      const found = source && (!video || video.readyState >= 2) ? focusPointsOf(source) : null;
      if (found) { focus = found; this.focus.set(item.texture, found); }
    }
    const subjects = focus ?? [{ x: 0.35, y: 0.5 }, { x: 0.68, y: 0.5 }];
    const emerge = THREE.MathUtils.smoothstep(p, 0.04, 0.24);
    const u = mesh.material.uniforms;
    const count = slot.echoes.length;
    slot.echoes.forEach((echo, k) => {
      const n = k + 1;
      // Evenly spaced through the gap; the last copy stops just short of the next layer.
      const t = (n / (count + 1)) * emerge;
      // Spread like a film-title collage: each copy drifts a little to alternating sides as it goes back
      // (in the layer's own units, so it scales with the layer), breathing slowly, never a hard duplicate card.
      const side = (n % 2 ? 1 : -1) * (0.02 + 0.014 * n) * emerge;
      const drift = Math.sin(this.echoClock * 0.5 + n * 1.7 + slot.segmentId) * 0.008;
      echo.position.set(side + drift, (n % 2 ? -0.5 : 0.5) * 0.012 * n * emerge, echoTarget.z * t - 0.004 * n);
      // Each copy further back is a little larger, so the ghosts show around the layer in depth (a 3D
      // echo trail you can see from the front), not hidden exactly behind it.
      // Kept modest: every echo is a full see-through layer, so its size is what the phone pays for.
      const grow = 1 + 0.09 * n * emerge;
      echo.scale.set(THREE.MathUtils.lerp(1, sx, t) * grow, THREE.MathUtils.lerp(1, sy, t) * grow, 1);
      // Drawn in true depth order between the two layers, so the see-through blending stays right.
      echo.renderOrder = THREE.MathUtils.lerp(mesh.renderOrder, orderBehind, t) - 0.01 * n;
      echo.visible = emerge > 0.01;
      const e = echo.material.uniforms;
      for (const key of ['uTex', 'uIsVideo', 'uHasAlpha', 'uAspect', 'uTime', 'uProgress', 'uSmokeBlend', 'uEntrance'] as const) e[key]!.value = u[key]!.value;
      (e.uCrop!.value as THREE.Vector4).copy(u.uCrop!.value as THREE.Vector4);
      e.uSeed!.value = (u.uSeed!.value as number) + n * 1.31;
      e.uVisibility!.value = visibility * emerge;
      // Strong near the layer, fading as it nears the next one, so the trail hands over smoothly.
      e.uGhost!.value = Math.min(0.59, (ECHO_STRENGTH[k] ?? ECHO_STRENGTH[ECHO_STRENGTH.length - 1]! * 0.8) * amount);
      const subject = subjects[k % 2]!;
      (e.uFocus!.value as THREE.Vector3).set(subject.x, 1 - subject.y, 0.34);
    });
  }

  dispose(): void {
    if (typeof window !== 'undefined') for (const type of SOUND_GESTURES) window.removeEventListener(type, this.allowSound, true);
    this.clearVideoElements();
    for (const r of [...this.photos, ...this.texts, ...this.demos]) r.texture.dispose();
    this.photos = []; this.texts = []; this.demos = [];
    this.slots[0]?.mesh.geometry.dispose();
    this.slots[0]?.smoke.geometry.dispose();
    for (const s of this.slots) { s.mesh.material.dispose(); s.smoke.material.dispose(); for (const e of s.echoes) e.material.dispose(); }
    this.slots = [];
  }
}
