import * as THREE from 'three';
import { DEFAULT_MEDIA_PLACEMENT, type GalleryText, type LayerEntrance, type MediaPlacement } from '../../../content/gallerySettings';
import { placeMedia } from '../../../content/mediaPlacement';
import type { MediaMode, PaletteSwatch, PhotoFrame, VideoClip } from '../types';
import { createLayerShaderMaterial, createLayerSmokeGeometry, createLayerSmokeMaterial, LAYER_PAD } from './shaders';
import { focusPointsOf, type FocusPoint } from './focusPoints';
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
}
interface ClipResource { clip: VideoClip; video: HTMLVideoElement; texture: THREE.VideoTexture; color: THREE.Color }
interface PictureResource { key: string; canvas: HTMLCanvasElement; texture: THREE.CanvasTexture; aspect: number; hasAlpha: boolean; color: THREE.Color }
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

function sampleImageInfo(source: CanvasImageSource, ctx: CanvasRenderingContext2D): { color: THREE.Color; hasAlpha: boolean } {
  ctx.clearRect(0, 0, 16, 16);
  ctx.drawImage(source, 0, 0, 16, 16);
  const data = ctx.getImageData(0, 0, 16, 16).data;
  let best = -1; let r = 180; let g = 120; let b = 80; let transparent = 0;
  for (let i = 0; i < data.length; i += 4) {
    const pr = data[i] ?? 0; const pg = data[i + 1] ?? 0; const pb = data[i + 2] ?? 0; const pa = data[i + 3] ?? 0;
    if (pa < 235) transparent++;
    if (pa < 128) continue;
    const sat = Math.max(pr, pg, pb) - Math.min(pr, pg, pb);
    const lum = (pr + pg + pb) / 3;
    // Prefer vivid, mid-bright colours: they make a believable glow.
    const score = (sat * 1.6 + 20) * (lum > 25 && lum < 235 ? 1 : 0.25);
    if (score > best) { best = score; r = pr; g = pg; b = pb; }
  }
  return { color: new THREE.Color(r / 255, g / 255, b / 255), hasAlpha: transparent > 8 };
}

const hash = (n: number) => { const x = Math.sin(n * 12.9898 + 4.1) * 43758.5453; return x - Math.floor(x); };

/** See-through strength of each spirit echo, nearest first. */
const ENTRANCE_CODE: Record<LayerEntrance, number> = { smoke: 0, brush: 1, fade: 2, rise: 3 };
const ECHO_STRENGTH = [0.58, 0.46, 0.34, 0.24];
const echoInverse = new THREE.Matrix4();
const echoTarget = new THREE.Vector3();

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
  /** New every time the gallery opens, so the smoke never forms the same way twice. */
  private readonly sessionSeed = Math.random() * 997;
  /** Main subjects of each picture / video / demo, refreshed for moving media. */
  private focus = new WeakMap<THREE.Texture, [FocusPoint, FocusPoint]>();
  private frameScale = 1;
  private frameSpread = 1;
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
    for (const c of this.clips) { try { c.video.currentTime = 0; } catch { /* not seekable yet */ } }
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
        resolve({ clip, video, texture, color: new THREE.Color(0xd99b52) });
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
    for (const c of loaded) c.color.copy(sampleImageInfo(c.video, this.sampleCtx).color);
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
    return { key, canvas, texture: this.canvasTexture(canvas, true), aspect: w0 / h0, hasAlpha: info.hasAlpha, color: info.color };
  }

  private pictureFromText(key: string, layer: GalleryText): PictureResource {
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d') as CanvasRenderingContext2D;
    const typewriter = layer.style === 'typewriter';
    const cinema = layer.style === 'cinema';
    const size = typewriter ? 64 : cinema ? 84 : 92;
    const font = typewriter ? `600 ${size}px "Courier New", ui-monospace, monospace`
      : cinema ? `400 ${size}px Georgia, "Times New Roman", serif`
      : `800 ${size}px "Segoe UI", system-ui, -apple-system, sans-serif`;
    const lines = wrapLayerText(typewriter || cinema ? layer.text : layer.text.toUpperCase(), typewriter ? 26 : cinema ? 22 : 16);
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
    } else {
      draw(size * 0.45, layer.color); // soft coloured glow
      draw(0, typewriter ? layer.color : '#ffffff'); // crisp letters
    }
    return { key, canvas, texture: this.canvasTexture(canvas, true), aspect: canvas.width / canvas.height, hasAlpha: true, color };
  }

  // ---- queue ------------------------------------------------------------------

  private rebuildItems(): void {
    const order = layerOrder({ video: this.clips.length, photo: this.photos.length, text: this.texts.length },
      this.targetOnFrame && this.clips.length > 0, this.savedOrder);
    const asItem = (kind: QueueItem['kind'], index: number, r: { texture: THREE.Texture; color: THREE.Color }, aspect: number, hasAlpha: boolean): QueueItem =>
      ({ kind, index, texture: r.texture, aspect, hasAlpha, isVideo: kind === 'video', color: r.color });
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

  private clipWanted(index: number): boolean {
    return this.playing && !this.suspended && this.videoPlacements[index]?.visible !== false && !this.offscreen.has(index);
  }

  private syncPlayback(): void {
    this.clips.forEach((c, index) => {
      if (this.clipWanted(index)) { if (c.video.paused) void c.video.play().catch(() => {}); }
      else if (!c.video.paused) c.video.pause();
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
      const hear = this.unmuteVideo && this.visibility > 0.15 && c === hero;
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
    this.visibility = visibility;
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
      if (visibility > 0.05) {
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
      const radius = (0.22 + 0.78 * (1 - depthT)) * this.frameSpread;
      const x = THREE.MathUtils.clamp(Math.cos(lane) * radius * 1.2 + Math.sin(elapsed * 0.27 + i * 1.9) * 0.07, -3.2, 3.2);
      const y = THREE.MathUtils.clamp(0.24 + Math.sin(lane) * radius * 0.5 + Math.cos(elapsed * 0.23 + i * 1.5) * 0.05, -0.85, 1.45);
      const z = THREE.MathUtils.lerp(zFront, Z_BACK, depthT);
      const wideFit = Math.min(1, MAX_WIDE / item.aspect);
      const height = THREE.MathUtils.lerp(1.5, 0.72, Math.pow(depthT, 0.85)) * this.frameScale * wideFit;
      const placed = placeMedia({ x, y, z, scale: height }, placement);
      const span = 1 + 2 * LAYER_PAD;
      const width = placed.width * item.aspect;
      mesh.position.set(placed.x, placed.y, placed.z);
      mesh.rotation.set(0, -placed.x * 0.14 * (1 - depthT), placed.rotation + (hash(slot.segmentId) - 0.5) * 0.1 * (1 - depthT));
      mesh.scale.set(width * span, placed.height * span, 1);
      mesh.renderOrder = 10 + Math.round((1 - depthT) * 100);
      mesh.visible = true;

      if (item.kind === 'demo') this.drawDemo(this.demos[item.index]!, item.index, elapsed);
      else if (item.kind === 'video' && sampleNow) {
        const c = this.clips[item.index];
        if (c && c.video.readyState >= 2) c.color.lerp(sampleImageInfo(c.video, this.sampleCtx).color, 0.6);
      }

      const u = mesh.material.uniforms;
      u.uTex!.value = item.texture;
      u.uIsVideo!.value = item.isVideo ? 1 : 0;
      u.uHasAlpha!.value = item.hasAlpha ? 1 : 0;
      u.uAspect!.value = width / Math.max(0.001, placed.height);
      u.uTime!.value = elapsed;
      u.uProgress!.value = p;
      u.uVisibility!.value = visibility;
      u.uSmokeBlend!.value = this.smokeBlend;
      u.uSeed!.value = hash(slot.segmentId + this.sessionSeed + 7) * 3;
      u.uEntrance!.value = ENTRANCE_CODE[placement.entrance ?? 'brush'];

      // 3D smoke puffs share the layer's texture, so their colour is the media's own at each edge.
      const su = slot.smoke.material.uniforms;
      su.uTex!.value = item.texture;
      su.uIsVideo!.value = item.isVideo ? 1 : 0;
      su.uHasAlpha!.value = item.hasAlpha ? 1 : 0;
      su.uColor!.value.copy(item.color);
      su.uSize!.value = placed.height * 0.42;
      su.uTime!.value = elapsed;
      su.uProgress!.value = p;
      su.uVisibility!.value = visibility;
      su.uAmount!.value = this.smokeBlend;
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
      this.updateEchoes(slot, slot.item, slot.progress, visibility, elapsed, sampleNow);
    }
    // The smoke keeps the colour of the media all the way through, easing between layers without dropping out.
    const heroTarget = this.activeCount ? visibility : 0;
    this.heroStrength += (heroTarget - this.heroStrength) * Math.min(1, dt * 2.5);

    // Clips waiting their turn in a long mixed stack do not need a decoder running.
    const offscreen = new Set(this.clips.map((_, k) => k).filter((k) => !shownClips.has(k) && !(this.targetOnFrame && k === 0)));
    if (this.activeCount && [...offscreen].join() !== [...this.offscreen].join()) { this.offscreen = offscreen; this.syncPlayback(); }

    this.updateVideoAudio();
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
  private updateEchoes(slot: Slot, item: QueueItem, p: number, visibility: number, elapsed: number, sampleNow: boolean): void {
    // Each layer sets its own echo strength (0 turns its echoes off).
    const amount = (this.placementFor(item).echo ?? 0.6) / 0.6;
    const wanted = this.echoes && item.kind !== 'text' && amount > 0.01;
    if (!wanted) { for (const e of slot.echoes) e.visible = false; return; }
    const mesh = slot.mesh;
    const behind = this.layerBehind(slot);
    mesh.updateMatrix();
    echoInverse.copy(mesh.matrix).invert();
    // Where the next layer sits, in this layer's own units (x, y as fractions of the layer; z real depth).
    if (behind) echoTarget.copy(behind.mesh.position).applyMatrix4(echoInverse);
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
      const sway = Math.sin(elapsed * 0.6 + n * 1.7 + slot.segmentId) * 0.01;
      echo.position.set(echoTarget.x * t + sway, echoTarget.y * t + sway * 0.5, echoTarget.z * t - 0.004 * n);
      echo.scale.set(THREE.MathUtils.lerp(1, sx, t), THREE.MathUtils.lerp(1, sy, t), 1);
      // Drawn in true depth order between the two layers, so the see-through blending stays right.
      echo.renderOrder = THREE.MathUtils.lerp(mesh.renderOrder, orderBehind, t) - 0.01 * n;
      echo.visible = emerge > 0.01;
      const e = echo.material.uniforms;
      for (const key of ['uTex', 'uIsVideo', 'uHasAlpha', 'uAspect', 'uTime', 'uProgress', 'uSmokeBlend', 'uEntrance'] as const) e[key]!.value = u[key]!.value;
      e.uSeed!.value = (u.uSeed!.value as number) + n * 1.31;
      e.uVisibility!.value = visibility * emerge;
      // Strong near the layer, fading as it nears the next one, so the trail hands over smoothly.
      e.uGhost!.value = Math.min(0.59, (ECHO_STRENGTH[k] ?? ECHO_STRENGTH[ECHO_STRENGTH.length - 1]! * 0.8) * amount);
      const subject = subjects[k % 2]!;
      (e.uFocus!.value as THREE.Vector3).set(subject.x, 1 - subject.y, 0.34);
    });
  }

  dispose(): void {
    this.clearVideoElements();
    for (const r of [...this.photos, ...this.texts, ...this.demos]) r.texture.dispose();
    this.photos = []; this.texts = []; this.demos = [];
    this.slots[0]?.mesh.geometry.dispose();
    this.slots[0]?.smoke.geometry.dispose();
    for (const s of this.slots) { s.mesh.material.dispose(); s.smoke.material.dispose(); for (const e of s.echoes) e.material.dispose(); }
    this.slots = [];
  }
}
