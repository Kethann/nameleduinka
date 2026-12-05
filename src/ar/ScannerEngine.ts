import * as THREE from 'three';
import { hasMainVideo, type Manifest, type Poster } from '../content/schema';
import {
  openBackCamera,
  PARTICLE_BUDGET,
  perfTier,
  pixelRatio,
  resetFeedStyle,
  stopStream,
  type CameraHandle,
} from '../lib/device';
import { PosterContent } from '../scene/PosterContent';
import { ImageTracker, type TrackerOptions } from './ImageTracker';

export interface ScannerEvents {
  /** A poster image was verified; the reveal is playing and the video starts shortly. */
  onDetected?(poster: Poster): void;
  /** A poster came into view. `soundBlocked` = playing muted, offer a tap for sound. */
  onFound(poster: Poster, soundBlocked: boolean): void;
  onLost(poster: Poster): void;
}

/**
 * The scanner: camera feed, verified poster-image tracking and the poster
 * content drawn on top. One shared main-video element plays whichever poster
 * is in view. ImageTracker only calls this after its multi-frame match gate.
 */
export class ScannerEngine {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(45, 1, 10, 100000);
  private readonly cameraVideo: HTMLVideoElement;
  private stream: MediaStream | null = null;
  private tracker: ImageTracker | null = null;
  private readonly anchors: THREE.Group[] = [];
  /** Converts MindAR's pixel-sized target frame into poster space (width 1, centred). */
  private postMatrices: THREE.Matrix4[] = [];
  private readonly contents = new Map<number, PosterContent>();
  private active = -1;
  private readonly clock = new THREE.Clock();
  private disposed = false;
  private readonly budget = PARTICLE_BUDGET[perfTier()];
  private readonly resizeObserver: ResizeObserver | null;
  private readonly onWindowResize = () => this.resize();
  private restarting = false;
  /** Set while handing over to the room: the video must keep playing. */
  private keepPlaying = false;

  constructor(
    private readonly container: HTMLElement,
    private readonly manifest: Manifest,
    private readonly targets: ArrayBuffer,
    private readonly mainVideo: HTMLVideoElement,
    private readonly events: ScannerEvents,
    private readonly trackerOptions: TrackerOptions = {},
    /** Reuse a camera that is already open (coming back from the room). */
    camera: CameraHandle | null = null,
  ) {
    this.cameraVideo = camera?.video ?? document.createElement('video');
    this.stream = camera?.stream ?? null;
    this.cameraVideo.className = 'camera-feed';
    resetFeedStyle(this.cameraVideo);
    container.insertBefore(this.cameraVideo, container.firstChild);

    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(pixelRatio());
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.domElement.className = 'ar-canvas';
    container.appendChild(this.renderer.domElement);

    for (let i = 0; i < manifest.posters.length; i++) {
      const g = new THREE.Group();
      g.matrixAutoUpdate = false;
      g.visible = false;
      this.scene.add(g);
      this.anchors.push(g);
    }
    this.resizeObserver = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => this.resize()) : null;
    this.resizeObserver?.observe(container);
    if (!this.resizeObserver) window.addEventListener('resize', this.onWindowResize);
    // Rotating the phone swaps the camera's width and height; tracking must restart for it.
    this.cameraVideo.addEventListener('resize', this.onCameraResize);
  }

  async start() {
    if (!this.stream?.active) this.stream = await openBackCamera(this.cameraVideo);
    else if (this.cameraVideo.paused) await this.cameraVideo.play().catch(() => undefined);
    this.resize();
    if (this.disposed) {
      stopStream(this.stream);
      return;
    }
    await this.startTracker();
    this.renderer.setAnimationLoop(this.frame);
  }

  private async startTracker() {
    const tracker = new ImageTracker(this.targets, this.onTrackerUpdate, this.trackerOptions);
    this.tracker = tracker;
    await tracker.start(this.cameraVideo);
    if (this.disposed || this.tracker !== tracker) return;
    if (tracker.dimensions.length !== this.manifest.posters.length) {
      console.warn(
        `Tracking file has ${tracker.dimensions.length} targets but the manifest lists ${this.manifest.posters.length} posters.`,
      );
    }
    this.postMatrices = tracker.dimensions.map(([w, h]) => {
      const m = new THREE.Matrix4();
      m.compose(new THREE.Vector3(w / 2, h / 2, 0), new THREE.Quaternion(), new THREE.Vector3(w, w, w));
      return m;
    });
    this.resize();
  }

  private onCameraResize = async () => {
    const size = this.tracker?.inputSize;
    const v = this.cameraVideo;
    if (!size || this.restarting || this.disposed) return;
    if (size[0] === v.videoWidth && size[1] === v.videoHeight) return;
    this.restarting = true;
    try {
      this.tracker?.stop();
      this.tracker = null;
      await this.startTracker();
    } catch (e) {
      console.error('Tracker restart failed', e);
    } finally {
      this.restarting = false;
    }
  };

  private readonly matrix = new THREE.Matrix4();

  private onTrackerUpdate = (index: number, world: number[] | null) => {
    const anchor = this.anchors[index];
    const poster = this.manifest.posters[index];
    const post = this.postMatrices[index];
    if (!anchor || !poster || !post) return;

    if (world) {
      this.matrix.fromArray(world).multiply(post);
      anchor.matrix.copy(this.matrix);
      anchor.matrixWorldNeedsUpdate = true;
      if (!anchor.visible) {
        anchor.visible = true;
        this.found(index, poster, anchor);
      }
    } else if (anchor.visible) {
      anchor.visible = false;
      this.lost(index, poster);
    }
  };

  private found(index: number, poster: Poster, anchor: THREE.Group) {
    // Picture/text-only galleries have no main video to play in live AR; they open in the gallery viewer.
    if (!hasMainVideo(poster)) return;
    // Only one poster plays at a time.
    if (this.active !== -1 && this.active !== index) this.contents.get(this.active)?.pause();
    this.active = index;
    let content = this.contents.get(index);
    if (!content) {
      content = new PosterContent(poster, this.mainVideo, this.budget);
      this.contents.set(index, content);
      anchor.add(content.group);
    }
    const c = content;
    this.events.onDetected?.(poster);
    void c
      .detect()
      .then(() => {
        // Still the poster in view after the reveal?
        if (this.disposed || this.active !== index) return false;
        return c.play().then((withSound) => {
          if (!this.disposed && this.active === index && c.isPlaying) this.events.onFound(poster, !withSound);
          return true;
        });
      })
      .catch((e) => console.error('Playback failed', e));
  }

  private lost(index: number, poster: Poster) {
    if (!this.keepPlaying) this.contents.get(index)?.pause();
    if (this.active === index) this.active = -1;
    if (!this.disposed) this.events.onLost(poster);
  }

  /** After a "tap for sound": unmute and keep playing. */
  enableSound() {
    this.mainVideo.muted = false;
    void this.mainVideo.play().catch(() => undefined);
  }

  private frame = () => {
    const dt = this.clock.getDelta();
    for (const [i, c] of this.contents) {
      if (this.anchors[i]?.visible) c.update(dt, this.renderer);
    }
    this.renderer.render(this.scene, this.camera);
  };

  /** Fit camera feed and 3D camera to the container (cover), matching MindAR's projection. */
  private resize() {
    const { container, cameraVideo: video, renderer, camera } = this;
    const cw = container.clientWidth;
    const ch = container.clientHeight;
    if (cw === 0 || ch === 0) return;
    renderer.setSize(cw, ch, false);
    renderer.domElement.style.width = cw + 'px';
    renderer.domElement.style.height = ch + 'px';

    const vw0 = video.videoWidth;
    const vh0 = video.videoHeight;
    if (!vw0 || !vh0) return;
    const videoRatio = vw0 / vh0;
    let vw: number;
    let vh: number;
    if (videoRatio > cw / ch) {
      vh = ch;
      vw = vh * videoRatio;
    } else {
      vw = cw;
      vh = vw / videoRatio;
    }
    video.style.width = vw + 'px';
    video.style.height = vh + 'px';
    video.style.left = -(vw - cw) / 2 + 'px';
    video.style.top = -(vh - ch) / 2 + 'px';

    const proj = this.tracker?.projectionMatrix;
    if (proj) {
      // The feed is cropped to cover the screen, so narrow the field of view to match.
      const fovAdjust = ch / vh;
      camera.fov = (2 * Math.atan((1 / proj[5]!) * fovAdjust) * 180) / Math.PI;
      camera.near = proj[14]! / (proj[10]! - 1);
      camera.far = proj[14]! / (proj[10]! + 1);
    }
    camera.aspect = cw / ch;
    camera.updateProjectionMatrix();
  }

  /** Debug info for the on-screen stats line. */
  stats() {
    let particles = 0;
    for (const c of this.contents.values()) particles += c.particleCount;
    return { particles, budget: this.budget, active: this.active };
  }

  /**
   * Stop scanning but keep the camera open and the current video playing, for a
   * seamless switch into the room. Returns the open camera, if there is one.
   */
  handOff(): CameraHandle | null {
    const camera = this.stream?.active ? { video: this.cameraVideo, stream: this.stream } : null;
    this.dispose(true);
    return camera;
  }

  dispose(keepCameraAndVideo = false) {
    if (this.disposed) return;
    this.keepPlaying = keepCameraAndVideo;
    this.disposed = true;
    this.renderer.setAnimationLoop(null);
    this.tracker?.stop(); // reports "lost" for the poster in view
    this.tracker = null;
    this.resizeObserver?.disconnect();
    window.removeEventListener('resize', this.onWindowResize);
    this.cameraVideo.removeEventListener('resize', this.onCameraResize);
    if (!keepCameraAndVideo) {
      stopStream(this.stream);
      this.cameraVideo.srcObject = null;
      this.cameraVideo.remove();
    }
    for (const c of this.contents.values()) c.dispose(keepCameraAndVideo);
    this.contents.clear();
    if (!keepCameraAndVideo) this.mainVideo.pause();
    this.renderer.dispose();
    this.renderer.forceContextLoss();
    this.renderer.domElement.remove();
  }
}
