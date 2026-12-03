import * as THREE from 'three';
import { DEFAULT_MEDIA_PLACEMENT, type MediaPlacement } from '../../../content/gallerySettings';
import { placeMedia } from '../../../content/mediaPlacement';
import type { MediaMode, PaletteSwatch, PhotoFrame, VideoClip } from '../types';
import { createDepthMediaShaderMaterial } from './shaders';

const SLOT_COUNT = 4;
const CANVAS_W = 512;
const CANVAS_H = 288;
const Z_BACK = 0.35;
const Z_FRONT = 3.45;

interface DepthSlot {
  index: number;
  mesh: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  canvasTex: THREE.CanvasTexture;
  videoEl: HTMLVideoElement | null;
  videoTex: THREE.VideoTexture | null;
  progress: number;
  segmentId: number;
  panSign: number;
  targetRimColor: THREE.Color;
}

function sampleImageInfo(
  source: CanvasImageSource,
  sampleCtx: CanvasRenderingContext2D,
): { color: THREE.Color; hasAlpha: boolean } {
  sampleCtx.clearRect(0, 0, 16, 16);
  sampleCtx.drawImage(source, 0, 0, 16, 16);
  const data = sampleCtx.getImageData(0, 0, 16, 16).data;
  let bestScore = -1;
  let bestR = 180;
  let bestG = 120;
  let bestB = 80;
  let transparentPixels = 0;

  for (let i = 0; i < data.length; i += 4) {
    const r = data[i] ?? 0;
    const g = data[i + 1] ?? 0;
    const b = data[i + 2] ?? 0;
    const a = data[i + 3] ?? 0;
    if (a < 235) transparentPixels++;
    if (a < 128) continue;
    const maxC = Math.max(r, g, b);
    const minC = Math.min(r, g, b);
    const sat = maxC - minC;
    const lum = (r + g + b) / 3;
    // Prefer vivid, mid-bright colors from the image
    const lumWeight = lum > 25 && lum < 235 ? 1.0 : 0.25;
    const score = (sat * 1.6 + 20) * lumWeight;
    if (score > bestScore) {
      bestScore = score;
      bestR = r;
      bestG = g;
      bestB = b;
    }
  }
  return {
    color: new THREE.Color(bestR / 255, bestG / 255, bestB / 255),
    hasAlpha: transparentPixels > 8,
  };
}

export class MediaDepthQueue {
  readonly group = new THREE.Group();
  private slots: DepthSlot[] = [];
  private mode: MediaMode = 'demo';
  private targetOnFrame = false;
  private playing = true;
  private suspended = false;
  setPlaying(playing: boolean): void {
    this.playing = playing;
    this.syncPlayback();
  }
  setSuspended(suspended: boolean): void {
    this.suspended = suspended;
    this.syncPlayback();
  }
  private syncPlayback(): void {
    for (const slot of this.slots) {
      if (!slot.videoEl) continue;
      if (this.playing && !this.suspended && this.videoPlacements[slot.index]?.visible !== false) {
        if (slot.videoEl.paused) void slot.videoEl.play().catch(() => {});
      }
      else slot.videoEl.pause();
    }
  }
  getTargetVideoTexture(): THREE.VideoTexture | null {
    return this.mode === 'video' && this.videoPlacements[0]?.visible !== false ? this.slots[0]?.videoTex ?? null : null;
  }
  private photoFrames: PhotoFrame[] = [];
  private videoClips: VideoClip[] = [];
  private videoUrl: string | null = null;
  private nextSegmentId = SLOT_COUNT;
  private palette: PaletteSwatch[] = [];
  private unmuteVideo = false;
  private smokeBlend = 0.78;
  private videoPlacements: MediaPlacement[] = [];
  private photoPlacements: MediaPlacement[] = [];

  setPlacements(videos: MediaPlacement[], photos: MediaPlacement[]): void {
    this.videoPlacements = videos;
    this.photoPlacements = photos;
    this.syncPlayback();
  }
  private frameScale = 1.0;
  private frameSpread = 1.0;
  private frameDepth = 1.0;
  private visibility = 0;
  private sampleCanvas: HTMLCanvasElement;
  private sampleCtx: CanvasRenderingContext2D;
  private photoInfoCache = new Map<string, { color: THREE.Color; hasAlpha: boolean }>();
  private videoSampleTimer = 0;
  private pendingLoads = new Set<() => void>();
  private loadGeneration = 0;

  constructor(initialPalette: PaletteSwatch[]) {
    this.palette = initialPalette;
    this.sampleCanvas = document.createElement('canvas');
    this.sampleCanvas.width = 16;
    this.sampleCanvas.height = 16;
    this.sampleCtx = this.sampleCanvas.getContext('2d', { willReadFrequently: true })!;
    const geom = new THREE.PlaneGeometry(2.15, 1.21, 1, 1);

    for (let i = 0; i < SLOT_COUNT; i++) {
      const canvas = document.createElement('canvas');
      canvas.width = CANVAS_W;
      canvas.height = CANVAS_H;
      const ctx = canvas.getContext('2d')!;
      const canvasTex = new THREE.CanvasTexture(canvas);
      canvasTex.colorSpace = THREE.SRGBColorSpace;
      canvasTex.minFilter = THREE.LinearFilter;
      canvasTex.magFilter = THREE.LinearFilter;

      const rim = this.getPaletteColor(i);
      const mat = createDepthMediaShaderMaterial(canvasTex, rim);
      mat.uniforms.uSeed!.value = (i + 1) * 0.27;

      const mesh = new THREE.Mesh(geom, mat);
      mesh.visible = false;
      this.group.add(mesh);

      // Slot 0 starts near the front-hero focal zone (progress = 0.64), subsequent slots staggered behind
      const initialProgress = ((0.64 - i * 0.25) + 1.0) % 1.0;

      this.slots.push({
        index: i,
        mesh,
        canvas,
        ctx,
        canvasTex,
        videoEl: null,
        videoTex: null,
        progress: initialProgress,
        segmentId: i,
        panSign: i % 2 === 0 ? 1 : -1,
        targetRimColor: rim.clone(),
      });
    }
  }

  private getPaletteColor(idx: number): THREE.Color {
    if (this.palette.length === 0) return new THREE.Color(0xd99b52);
    const p = this.palette[idx % this.palette.length]!;
    return new THREE.Color(p.r / 255, p.g / 255, p.b / 255);
  }

  setPalette(palette: PaletteSwatch[]): void {
    this.palette = palette;
    for (const s of this.slots) {
      s.mesh.material.uniforms.uRimColor!.value.copy(this.getPaletteColor(s.index));
    }
  }

  setSmokeBlend(blend: number): void {
    this.smokeBlend = blend;
    for (const s of this.slots) {
      s.mesh.material.uniforms.uSmokeBlend!.value = blend;
    }
  }

  setFrameScale(scale: number): void {
    this.frameScale = scale;
  }

  setFrameSpread(spread: number): void {
    this.frameSpread = spread;
  }

  setFrameDepth(depth: number): void {
    this.frameDepth = depth;
  }

  setUnmuteVideo(unmute: boolean): void {
    this.unmuteVideo = unmute;
    if (this.mode === 'video') {
      this.updateVideoAudio();
    }
  }

  getMode(): MediaMode {
    return this.mode;
  }

  async warmUp(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera) {
    const visible = this.slots.map((slot) => slot.mesh.visible);
    this.slots.forEach((slot) => { slot.mesh.visible = true; });
    try { await renderer.compileAsync(scene, camera); }
    finally { this.slots.forEach((slot, i) => { slot.mesh.visible = visible[i]!; }); }
  }

  private clearVideoElements(): void {
    this.loadGeneration++;
    for (const cancel of [...this.pendingLoads]) cancel();
    for (const s of this.slots) {
      if (s.videoEl) {
        s.videoEl.pause();
        s.videoEl.removeAttribute('src');
        s.videoEl.load();
        s.videoEl = null;
      }
      if (s.videoTex) {
        s.videoTex.dispose();
        s.videoTex = null;
      }
      s.mesh.material.uniforms.uTex!.value = s.canvasTex;
    }
    if (this.videoUrl) {
      URL.revokeObjectURL(this.videoUrl);
      this.videoUrl = null;
    }
  }

  async setVideoFile(file: File): Promise<void> {
    const url = URL.createObjectURL(file);
    await this.setVideoClips([{ id: 'single-video', name: file.name, url, duration: 12 }]);
    this.videoUrl = url;
  }

  async setVideoClips(clips: VideoClip[]): Promise<void> {
    this.clearVideoElements();
    const generation = this.loadGeneration;
    this.videoClips = clips;
    if (clips.length === 0) {
      this.mode = this.photoFrames.length > 0 ? 'photos' : 'demo';
      return;
    }

    this.mode = 'video';
    // One decoder per clip, including a single on-frame video. Never make four copies.
    const activeSlots = Math.min(SLOT_COUNT, clips.length);

    const loadPromises = this.slots.map(
      (slot, i) =>
        new Promise<void>((resolve, reject) => {
          if (i >= activeSlots) {
            slot.progress = ((0.64 - i * 0.25) + 1.0) % 1.0;
            resolve();
            return;
          }
          const clip = clips[i % clips.length]!;
          const video = document.createElement('video');
          video.src = clip.url;
          video.loop = true;
          video.muted = true;
          video.playsInline = true;
          video.crossOrigin = 'anonymous';
          video.preload = 'auto';

          const onLoaded = () => {
            const tex = new THREE.VideoTexture(video);
            tex.colorSpace = THREE.SRGBColorSpace;
            tex.minFilter = THREE.LinearFilter;
            tex.magFilter = THREE.LinearFilter;
            slot.videoEl = video;
            slot.videoTex = tex;
            slot.mesh.material.uniforms.uTex!.value = tex;
            slot.segmentId = i;
            slot.progress = ((0.64 - i * 0.25) + 1.0) % 1.0;
            this.syncPlayback();
            resolve();
          };

          const cleanup = () => {
            clearTimeout(timer);
            video.removeEventListener('canplay', ready);
            video.removeEventListener('error', failed);
            this.pendingLoads.delete(cancel);
          };
          const ready = () => { cleanup(); onLoaded(); };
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
        }),
    );

    try { await Promise.all(loadPromises); }
    catch (error) { if (generation === this.loadGeneration) this.clearVideoElements(); throw error; }
    this.nextSegmentId = activeSlots;
    this.updateVideoAudio();
  }

  setPhotoFrames(frames: PhotoFrame[]): void {
    this.photoFrames = frames;
    if (frames.length > 0) {
      this.clearVideoElements();
      this.mode = 'photos';
      for (let i = 0; i < this.slots.length; i++) {
        const s = this.slots[i]!;
        s.segmentId = i;
        s.progress = ((0.64 - i * 0.25) + 1.0) % 1.0;
      }
      this.nextSegmentId = Math.min(SLOT_COUNT, frames.length);
    } else if (this.mode === 'photos') {
      this.mode = 'demo';
    }
  }

  useDemoReel(): void {
    this.clearVideoElements();
    this.photoFrames = [];
    this.mode = 'demo';
    for (let i = 0; i < this.slots.length; i++) {
      const s = this.slots[i]!;
      s.segmentId = i;
      s.progress = ((0.64 - i * 0.25) + 1.0) % 1.0;
    }
    this.nextSegmentId = SLOT_COUNT;
  }

  private updateVideoAudio(): void {
    // Single-hero audio crossfade: unmute only the slot closest to the hero focal zone (progress ~0.55..0.75)
    let heroSlot: DepthSlot | null = null;
    let bestScore = -1;
    for (const s of this.slots) {
      if (!s.videoEl) continue;
      if (this.targetOnFrame && s.index !== 0) continue;
      if (this.videoPlacements[s.index % Math.max(1, this.videoClips.length)]?.visible === false) continue;
      const dist = Math.abs(s.progress - 0.65);
      const score = 1 - dist;
      if (score > bestScore) {
        bestScore = score;
        heroSlot = s;
      }
    }

    for (const s of this.slots) {
      if (!s.videoEl) continue;
      const shouldHear = this.unmuteVideo && this.visibility > 0.15 && s === heroSlot;
      s.videoEl.muted = !shouldHear;
      if (shouldHear) {
        const fade = this.targetOnFrame ? 1 : Math.max(0, Math.min(1, 1 - Math.abs(s.progress - 0.65) * 2.5));
        s.videoEl.volume = fade * this.visibility;
      }
    }
  }

  private drawPhotoSlot(slot: DepthSlot, elapsed: number): void {
    const count = this.photoFrames.length;
    if (count === 0) return;
    const photo = this.photoFrames[slot.segmentId % count]!;
    const img = photo.image;
    const ctx = slot.ctx;

    let info = this.photoInfoCache.get(photo.id);
    if (!info) {
      info = sampleImageInfo(img, this.sampleCtx);
      this.photoInfoCache.set(photo.id, info);
    }

    ctx.clearRect(0, 0, CANVAS_W, CANVAS_H);

    // Preserve transparent PNG cutouts (contain-fit, no dark rectangle background!)
    const imgRatio = img.naturalWidth / Math.max(1, img.naturalHeight);
    const targetRatio = CANVAS_W / CANVAS_H;
    const zoom = info.hasAlpha ? 0.94 + 0.08 * (1 - slot.progress) : 1.06 + 0.14 * (1 - slot.progress);
    const panX = slot.panSign * (slot.progress - 0.5) * 18;
    const panY = Math.sin(elapsed * 0.35 + slot.index) * 6;

    let drawW = CANVAS_W * zoom;
    let drawH = CANVAS_H * zoom;
    if (info.hasAlpha) {
      if (imgRatio > targetRatio) {
        drawH = drawW / imgRatio;
      } else {
        drawW = drawH * imgRatio;
      }
    } else {
      if (imgRatio > targetRatio) {
        drawW = drawH * imgRatio;
      } else {
        drawH = drawW / imgRatio;
      }
    }

    const dx = (CANVAS_W - drawW) * 0.5 + panX;
    const dy = (CANVAS_H - drawH) * 0.5 + panY;
    ctx.drawImage(img, dx, dy, drawW, drawH);

    slot.mesh.material.uniforms.uIsPng!.value = info.hasAlpha ? 1.0 : 0.0;

    // Blend this photo's palette color with the adjacent frame's color for smooth front-back transitions
    const nextPhoto = this.photoFrames[(slot.segmentId + 1) % count]!;
    let nextInfo = this.photoInfoCache.get(nextPhoto.id);
    if (!nextInfo) {
      nextInfo = sampleImageInfo(nextPhoto.image, this.sampleCtx);
      this.photoInfoCache.set(nextPhoto.id, nextInfo);
    }
    const basePal = this.getPaletteColor(slot.segmentId);
    slot.targetRimColor.copy(info.color).lerp(nextInfo.color, 0.30).lerp(basePal, 0.14);

    if (!info.hasAlpha) {
      const leak = ctx.createRadialGradient(
        ((slot.progress * 1.4 - 0.2) % 1.4) * CANVAS_W,
        CANVAS_H * 0.25,
        10,
        ((slot.progress * 1.4 - 0.2) % 1.4) * CANVAS_W,
        CANVAS_H * 0.25,
        220,
      );
      leak.addColorStop(
        0,
        `rgba(${Math.round(slot.targetRimColor.r * 255)}, ${Math.round(slot.targetRimColor.g * 255)}, ${Math.round(slot.targetRimColor.b * 255)}, 0.26)`,
      );
      leak.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = leak;
      ctx.fillRect(0, 0, CANVAS_W, CANVAS_H);
    }

    slot.canvasTex.needsUpdate = true;
  }

  private drawDemoSlot(slot: DepthSlot, elapsed: number): void {
    const ctx = slot.ctx;
    const ch = slot.segmentId % 4;
    const c1 = this.getPaletteColor(ch);
    const c2 = this.getPaletteColor(ch + 1);
    const c3 = this.getPaletteColor(ch + 2);
    slot.mesh.material.uniforms.uIsPng!.value = 0.0;
    slot.targetRimColor.copy(c1).lerp(c2, 0.35).lerp(c3, 0.15);
    const rgb1 = `${Math.round(c1.r * 255)}, ${Math.round(c1.g * 255)}, ${Math.round(c1.b * 255)}`;
    const rgb2 = `${Math.round(c2.r * 255)}, ${Math.round(c2.g * 255)}, ${Math.round(c2.b * 255)}`;

    const bg = ctx.createLinearGradient(0, 0, CANVAS_W, CANVAS_H);
    bg.addColorStop(0, '#0f0c16');
    bg.addColorStop(0.5, `rgba(${rgb1}, 0.55)`);
    bg.addColorStop(1, '#120e1b');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, CANVAS_W, CANVAS_H);

    // Palette-matched geometric / cinematic light rays & motion graphics
    ctx.save();
    ctx.translate(CANVAS_W * 0.5, CANVAS_H * 0.5);
    ctx.rotate(elapsed * 0.18 * (ch % 2 === 0 ? 1 : -1) + ch * 0.8);
    for (let r = 0; r < 6; r++) {
      ctx.rotate(Math.PI / 3);
      const ray = ctx.createLinearGradient(0, 0, 260, 0);
      ray.addColorStop(0, `rgba(${rgb2}, 0.42)`);
      ray.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = ray;
      ctx.beginPath();
      ctx.moveTo(0, -14);
      ctx.lineTo(260, -48);
      ctx.lineTo(260, 48);
      ctx.lineTo(0, 14);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();

    // Floating concentric rings / prism arcs
    ctx.strokeStyle = `rgba(${rgb2}, 0.68)`;
    ctx.lineWidth = 3;
    const rad = 46 + Math.sin(elapsed * 1.4 + ch) * 18;
    ctx.beginPath();
    ctx.arc(CANVAS_W * 0.5, CANVAS_H * 0.5, rad, 0, Math.PI * 2);
    ctx.stroke();

    ctx.strokeStyle = 'rgba(255,244,225,0.55)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(CANVAS_W * 0.5, CANVAS_H * 0.5, rad * 1.55, elapsed * 0.5, elapsed * 0.5 + Math.PI * 1.3);
    ctx.stroke();

    // Subtle chapter caption
    ctx.fillStyle = 'rgba(255,248,238,0.82)';
    ctx.font = '600 13px system-ui, sans-serif';
    ctx.letterSpacing = '2px';
    const labels = ['CHAPTER I · PIGMENT DRIFT', 'CHAPTER II · STUDIO LIGHT', 'CHAPTER III · CHROMATIC FLOW', 'CHAPTER IV · REFORMATION'];
    ctx.fillText(labels[ch] ?? '', 24, CANVAS_H - 22);

    slot.canvasTex.needsUpdate = true;
  }

  update(dt: number, elapsed: number, visibility: number, targetOnFrame = false, playing = true): void {
    if (this.playing !== playing) this.setPlaying(playing);
    this.visibility = visibility;
    this.targetOnFrame = targetOnFrame;

    // ZERO DUPLICATE GUARANTEE for Multi-Photo & Multi-Video Stacks:
    const activeCount =
      this.mode === 'photos'
        ? Math.min(SLOT_COUNT, Math.max(1, this.photoFrames.length))
        : this.mode === 'video'
          ? Math.min(SLOT_COUNT, this.videoClips.length)
          : SLOT_COUNT;

    const advanceRate = 0.095; // smooth back-to-front conveyor pace

    for (let i = 0; i < this.slots.length; i++) {
      const slot = this.slots[i]!;
      if (targetOnFrame && this.mode === 'video' && i % Math.max(1, this.videoClips.length) === 0) {
        // The main clip belongs to the target, not the moving queue. Never seek it as a queue slot wraps.
        slot.mesh.visible = false;
        continue;
      }
      if (i >= activeCount || visibility <= 0.01) {
        slot.mesh.visible = false;
        continue;
      }

      slot.mesh.visible = true;

      if (visibility > 0.05) {
        slot.progress += dt * advanceRate;
        if (slot.progress >= 1.0) {
          slot.progress -= 1.0;
          slot.segmentId = this.nextSegmentId++;
          // Let video playback loop naturally; repositioning a frame must not seek its decoder.
        }
      }

      // REVERSED Marvel-intro conveyor: emerge in front camera smoke (Z_FRONT) and glide BACKWARD (Z_BACK)
      const zFront = THREE.MathUtils.lerp(1.5, Z_FRONT, this.frameDepth);
      const z = THREE.MathUtils.lerp(zFront, Z_BACK, slot.progress);
      const side = slot.segmentId % 2 === 0 ? -1 : 1;
      const centerDist = (0.22 + 1.02 * Math.pow(1 - slot.progress, 1.2)) * this.frameSpread;
      const swayX = THREE.MathUtils.clamp(
        side * centerDist + Math.sin(elapsed * 0.28 + slot.index * 1.9) * 0.14,
        -3.2,
        3.2,
      );
      const swayY = THREE.MathUtils.clamp(
        0.18 + ((slot.segmentId % 3) - 1) * 0.22 * this.frameSpread + Math.cos(elapsed * 0.24 + slot.index * 1.5) * 0.08,
        -0.85,
        1.45,
      );

      // Front-most emerging frame is hero-sized (2.35), shrinking smoothly as it moves backward into the frame (0.70)
      const scale = THREE.MathUtils.lerp(2.35, 0.70, Math.pow(slot.progress, 0.85)) * this.frameScale;

      const placement = (this.mode === 'photos'
        ? this.photoPlacements[slot.segmentId % Math.max(1, this.photoFrames.length)]
        : this.mode === 'video' ? this.videoPlacements[slot.index % Math.max(1, this.videoClips.length)] : undefined)
        ?? DEFAULT_MEDIA_PLACEMENT;
      const placed = placeMedia({ x: swayX, y: swayY, z, scale }, placement);
      if (!placement.visible) { slot.mesh.visible = false; continue; }
      slot.mesh.position.set(placed.x, placed.y, placed.z);
      slot.mesh.rotation.set(0, -side * 0.08 * (1 - slot.progress), placed.rotation);
      slot.mesh.scale.set(placed.width, placed.height, placed.size);
      slot.mesh.renderOrder = 10 + Math.round((1 - slot.progress) * 100);

      const u = slot.mesh.material.uniforms;
      u.uTime!.value = elapsed;
      u.uProgress!.value = slot.progress;
      u.uVisibility!.value = placement.visible ? visibility : 0;
      u.uSmokeBlend!.value = this.smokeBlend;

      if (this.mode === 'photos') {
        this.drawPhotoSlot(slot, elapsed);
      } else if (this.mode === 'demo') {
        this.drawDemoSlot(slot, elapsed);
      } else if (this.mode === 'video' && slot.videoEl && slot.videoEl.readyState >= 2) {
        slot.mesh.material.uniforms.uIsPng!.value = 0.0;
        if (this.videoSampleTimer >= 0.25) {
          const info = sampleImageInfo(slot.videoEl, this.sampleCtx);
          const pal = this.getPaletteColor(slot.segmentId);
          slot.targetRimColor.copy(info.color).lerp(pal, 0.25);
        }
      }

      // Smoothly transition this frame's smoke aura color to match its image/video
      u.uRimColor!.value.lerp(slot.targetRimColor, Math.min(1, dt * 6.0));
    }

    if (this.mode === 'video') {
      this.videoSampleTimer = this.videoSampleTimer >= 0.25 ? 0 : this.videoSampleTimer + dt;
      this.updateVideoAudio();
    }
  }

  dispose(): void {
    this.clearVideoElements();
    for (let i = 0; i < this.slots.length; i++) {
      const s = this.slots[i]!;
      if (i === 0) s.mesh.geometry.dispose();
      s.mesh.material.dispose();
      s.canvasTex.dispose();
    }
    this.slots = [];
  }
}
