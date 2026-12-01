import * as THREE from 'three';
import type { Layer, Poster } from '../content/schema';
import { RecipePlayer } from '../effects/player';
import { perfTier } from '../lib/device';
import { MediaPlane, safePlay } from './media';
import { evalMotion, type MotionState } from './motion';
import { RevealEffect } from './reveal';

interface LayerView {
  layer: Layer;
  plane: MediaPlane;
}

/**
 * Everything that appears on and around one poster, in poster space
 * (1 poster width = 1 unit, origin at the poster centre, z towards the viewer).
 * Used by the AR scanner and by the editor's 3D preview, so both show the same thing.
 */
export class PosterContent {
  readonly group = new THREE.Group();
  readonly poster: Poster;
  readonly mainVideo: HTMLVideoElement;
  private readonly main: MediaPlane;
  private readonly layers: LayerView[] = [];
  private effects: RecipePlayer | null = null;
  private readonly motion: MotionState = { dx: 0, dy: 0, dz: 0, scale: 1, opacity: 1 };
  private playing = false;
  private readonly reveal: RevealEffect;
  private depthTexture: THREE.Texture | null = null;
  private disposed = false;
  private revealed = false;

  /**
   * @param mainVideo the element that plays this poster's main video. The scanner
   *   shares one element between posters (one decoder, unlocked once by a tap),
   *   so the plane only shows when the element is actually playing this poster.
   */
  constructor(poster: Poster, mainVideo: HTMLVideoElement, particleBudget: number) {
    this.poster = poster;
    this.mainVideo = mainVideo;

    // The video covers the whole print, or (gift cards) just the card's window.
    const rect = poster.video.rect;
    this.main = new MediaPlane({
      kind: 'video',
      video: mainVideo,
      transparent: false,
      fixedAspect: rect ? rect.height / rect.width : poster.aspect,
    });
    if (rect) {
      this.main.mesh.position.set(rect.x, rect.y, 0);
      this.main.mesh.scale.set(rect.width, rect.width, 1);
    }
    this.main.mesh.renderOrder = -1;
    this.group.add(this.main.mesh);

    for (const layer of poster.layers) {
      const plane = new MediaPlane({ kind: layer.kind, src: layer.src, alphaPacked: layer.alphaPacked });
      plane.mesh.visible = false;
      plane.mesh.userData.layerId = layer.id;
      this.group.add(plane.mesh);
      this.layers.push({ layer, plane });
    }

    if (poster.recipe && poster.recipe.effects.length > 0) {
      const quality = perfTier() === 'low' ? 'low' : 'high';
      this.effects = new RecipePlayer(poster.recipe, poster.aspect, particleBudget, this.main.map, quality, rect);
      this.group.add(this.effects.group);
    }

    // Depth maps describe the whole print; a card's video window has its own picture, so no relief there.
    if (poster.depth && poster.depth.amount > 0 && !poster.video.rect) {
      const amount = poster.depth.amount;
      new THREE.TextureLoader()
        .loadAsync(poster.depth.src)
        .then((tex) => {
          if (this.disposed) {
            tex.dispose();
            return;
          }
          tex.colorSpace = THREE.NoColorSpace;
          this.depthTexture = tex;
          const apply = () => {
            if (this.disposed) return;
            if (!this.main.map) {
              window.setTimeout(apply, 100);
              return;
            }
            this.main.enableRelief(tex, amount, perfTier() === 'low' ? 64 : 112);
            this.effects?.setRelief(tex, amount);
          };
          apply();
        })
        .catch(() => console.warn('Depth map could not load; showing the poster flat.'));
    }

    this.reveal = new RevealEffect(poster.aspect);
    this.group.add(this.reveal.mesh);
  }

  /**
   * The "experience detected" moment. The first time this poster is found, a
   * scan sweeps over it before the video starts; later finds start at once.
   * Resolves when playback should begin.
   */
  detect(): Promise<void> {
    if (this.revealed) return Promise.resolve();
    this.revealed = true;
    this.claimVideo(); // start loading during the sweep, so the video is ready
    this.reveal.play(performance.now() / 1000);
    return new Promise((resolve) => window.setTimeout(resolve, 850));
  }

  /** Main video src for this poster, as an absolute URL for comparison. */
  private get mainSrc() {
    return new URL(this.poster.video.src, location.href).href;
  }

  /** Whether the shared element is currently loaded with this poster's video. */
  ownsVideo(): boolean {
    return this.mainVideo.currentSrc === this.mainSrc || this.mainVideo.src === this.mainSrc;
  }

  /** Point the shared element at this poster's video, if it is not already. */
  claimVideo() {
    if (!this.ownsVideo()) {
      this.mainVideo.src = this.poster.video.src;
      this.mainVideo.loop = this.poster.video.loop;
      this.mainVideo.load();
      this.effects?.reset();
    }
  }

  /**
   * Start playback with sound. Resolves to false when the browser blocked sound;
   * the video then plays muted and the caller should offer a "tap for sound" button.
   */
  async play(): Promise<boolean> {
    this.claimVideo();
    this.playing = true;
    const v = this.mainVideo;
    v.muted = false;
    if (await safePlay(v)) {
      this.playLayers();
      return true;
    }
    if (!this.playing) return true; // paused again while we waited
    v.muted = true;
    await safePlay(v);
    this.playLayers();
    return false;
  }

  private playLayers() {
    if (!this.playing) return;
    for (const { plane } of this.layers) if (plane.video) void safePlay(plane.video);
  }

  pause() {
    this.playing = false;
    if (this.ownsVideo()) this.mainVideo.pause();
    for (const { plane } of this.layers) plane.video?.pause();
  }

  get isPlaying() {
    return this.playing;
  }

  /**
   * Call once per frame, before rendering. dt = real seconds since the last frame.
   * The renderer drives the paint simulation and reflections.
   */
  update(dt: number, renderer: THREE.WebGLRenderer | null = null) {
    this.reveal.update(performance.now() / 1000);
    const owns = this.ownsVideo();
    const t = owns ? this.mainVideo.currentTime : 0;
    const running = owns && !this.mainVideo.paused && !this.mainVideo.ended;

    // Main video: only once it has a frame of this poster, so the print shows through until then.
    const hasFrame = owns && this.main.hasFrame();
    this.main.mesh.visible = hasFrame;

    for (const { layer, plane } of this.layers) {
      const m = evalMotion(layer.motion, t, this.motion);
      const mesh = plane.mesh;
      mesh.position.set(layer.x + m.dx, layer.y + m.dy, layer.z + m.dz);
      mesh.rotation.z = (layer.rotation * Math.PI) / 180;
      const w = layer.width * m.scale;
      mesh.scale.set(w, w, 1);
      const o = layer.opacity * m.opacity;
      plane.setOpacity(o);
      mesh.visible = plane.hasFrame() && o > 0.001;
    }

    this.effects?.update(t, running ? dt : 0, renderer, hasFrame);
  }

  /**
   * Apply new positions, sizes and motion without reloading media (editor sliders).
   * Returns false when the layer list changed shape and the content must be rebuilt.
   */
  updateLayerProps(layers: Layer[]): boolean {
    if (layers.length !== this.layers.length) return false;
    for (let i = 0; i < layers.length; i++) {
      const a = layers[i]!;
      const b = this.layers[i]!.layer;
      if (a.id !== b.id || a.src !== b.src || a.kind !== b.kind || a.alphaPacked !== b.alphaPacked) return false;
    }
    layers.forEach((l, i) => (this.layers[i]!.layer = l));
    return true;
  }

  /** Meshes of the visible layers, for picking them with the pointer. */
  layerMeshes(): THREE.Object3D[] {
    return this.layers.filter((l) => l.plane.mesh.visible).map((l) => l.plane.mesh);
  }

  /** The mesh showing a layer (for highlighting the selection). */
  layerMesh(id: string): THREE.Mesh | null {
    return this.layers.find((l) => l.layer.id === id)?.plane.mesh ?? null;
  }

  /** Height / width of a layer's media. */
  layerAspect(id: string): number {
    return this.layers.find((l) => l.layer.id === id)?.plane.aspect ?? 1;
  }

  get particleCount() {
    return this.effects?.particleCount ?? 0;
  }

  /** @param keepMainPlaying leave the shared main video running (handing over to the room). */
  dispose(keepMainPlaying = false) {
    if (keepMainPlaying) {
      this.playing = false;
      for (const { plane } of this.layers) plane.video?.pause();
    } else {
      this.pause();
    }
    this.disposed = true;
    this.depthTexture?.dispose();
    for (const { plane } of this.layers) plane.dispose();
    this.layers.length = 0;
    this.effects?.dispose();
    this.reveal.dispose();
    this.main.dispose();
    this.group.removeFromParent();
  }
}
