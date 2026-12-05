import * as THREE from 'three';
import type { RoomItem } from '../content/schema';
import { openBackCamera, pixelRatio, resetFeedStyle, stopStream, type CameraHandle } from '../lib/device';
import { createVideoElement, MediaPlane, parkInDom, releaseVideo } from '../scene/media';
import { evalMotion, type MotionState } from '../scene/motion';
import { applyYawOffset, deviceQuaternion, roomPosition, screenAngle, yawOf } from './orientation';
import { VirtualRoom } from './VirtualRoom';

/**
 * Create and start the room's videos. Call this synchronously inside the
 * "Enter" tap: phones only allow sound when play() starts from a tap.
 *
 * A room video using the same file as the poster's main video reuses the element
 * that is already playing, so it carries on with no restart and no gap in sound.
 */
export function prepareRoomVideos(
  items: RoomItem[],
  current?: { src: string; video: HTMLVideoElement },
): Map<string, HTMLVideoElement> {
  const videos = new Map<string, HTMLVideoElement>();
  let soundGiven = false;
  let reused = false;
  for (const item of items) {
    if (item.kind !== 'video') continue;
    const withSound = item.sound && !soundGiven;
    if (withSound) soundGiven = true;
    let v: HTMLVideoElement;
    if (current && !reused && item.src === current.src) {
      reused = true;
      v = current.video;
      v.dataset.shared = '1';
      v.loop = true;
      v.muted = !withSound;
    } else {
      v = createVideoElement(item.src, { loop: true, muted: !withSound });
      parkInDom(v);
    }
    const el = v;
    el.play().catch(() => {
      // Sound blocked: keep the picture moving without it.
      el.muted = true;
      el.play().catch(() => undefined);
    });
    videos.set(item.id, v);
  }
  return videos;
}

interface ItemView {
  item: RoomItem;
  plane: MediaPlane;
  base: THREE.Vector3;
  facing: THREE.Quaternion;
}

export type LookMode = 'sensor' | 'drag';
export type RoomViewMode = 'camera' | 'hand';

const DEG = 180 / Math.PI;
const TAP_SLOP = 10; // px a finger may move and still count as a tap

/**
 * Turn-around room: media placed around the viewer, held in place as the phone
 * turns (motion sensors), over the live camera feed. Turning only, no walking.
 *
 * Arrange mode: tap an item to pick it up; it then follows where you look.
 * Tap again (or call drop()) to place it there.
 */
export class RoomEngine {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(65, 1, 0.05, 100);
  private readonly cameraVideo: HTMLVideoElement;
  private stream: MediaStream | null;
  private readonly views: ItemView[] = [];
  private readonly clock = new THREE.Clock();
  private elapsed = 0;
  private disposed = false;
  private readonly resizeObserver: ResizeObserver | null;
  private readonly onWindowResize = () => this.resize();
  private readonly virtualRoom: VirtualRoom;
  private view: RoomViewMode = 'camera';

  // Orientation.
  private readonly rawQ = new THREE.Quaternion();
  private yawOffset = 0;
  private haveSensor = false;
  private needsInitialCentre = true;
  // Drag-to-look (computers, or motion access denied).
  private dragYaw = 0;
  private dragPitch = 0;
  private pointer: { x: number; y: number; startX: number; startY: number; id: number } | null = null;

  // Arrange mode.
  private arranging = false;
  private held: ItemView | null = null;
  private readonly highlight: THREE.LineSegments;
  private readonly raycaster = new THREE.Raycaster();

  private readonly motion: MotionState = { dx: 0, dy: 0, dz: 0, scale: 1, opacity: 1 };
  private readonly tmp = new THREE.Vector3();
  private readonly fwd = new THREE.Vector3();
  private readonly euler = new THREE.Euler(0, 0, 0, 'YXZ');

  onModeChange: ((mode: LookMode) => void) | null = null;
  onViewChange: ((mode: RoomViewMode) => void) | null = null;
  /** Called when an item is picked up (id) or put down (null). */
  onHeldChange: ((id: string | null) => void) | null = null;
  /** Called with the full, updated layout whenever an item is placed. */
  onLayoutChange: ((items: RoomItem[]) => void) | null = null;

  constructor(
    private readonly container: HTMLElement,
    items: RoomItem[],
    private readonly videos: Map<string, HTMLVideoElement>,
    /** The camera already open in the scanner, reused for a seamless switch. */
    camera: CameraHandle | null = null,
  ) {
    this.cameraVideo = camera?.video ?? document.createElement('video');
    this.stream = camera?.stream ?? null;
    this.cameraVideo.className = 'camera-feed room-feed';
    resetFeedStyle(this.cameraVideo);
    container.insertBefore(this.cameraVideo, container.firstChild);

    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    this.renderer.setPixelRatio(pixelRatio());
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.domElement.className = 'ar-canvas room-canvas';
    container.appendChild(this.renderer.domElement);
    this.renderer.domElement.dataset.viewMode = this.view;
    this.virtualRoom = new VirtualRoom(items);
    this.scene.add(this.virtualRoom.group);

    for (const original of items) {
      const item = { ...original };
      const plane = new MediaPlane({
        kind: item.kind,
        src: item.src,
        video: item.kind === 'video' ? videos.get(item.id) : undefined,
        alphaPacked: item.alphaPacked,
      });
      plane.mesh.userData.itemId = item.id;
      this.scene.add(plane.mesh);
      const view = { item, plane, base: new THREE.Vector3(), facing: new THREE.Quaternion() };
      this.placeView(view);
      this.views.push(view);
    }

    // Glowing frame around the item being moved.
    this.highlight = new THREE.LineSegments(
      new THREE.EdgesGeometry(new THREE.PlaneGeometry(1, 1)),
      new THREE.LineBasicMaterial({ color: 0x8fe9ff, transparent: true, depthTest: false }),
    );
    this.highlight.visible = false;
    this.highlight.renderOrder = 20;
    this.scene.add(this.highlight);

    this.resizeObserver = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => this.resize()) : null;
    this.resizeObserver?.observe(container);
    if (!this.resizeObserver) window.addEventListener('resize', this.onWindowResize);
    window.addEventListener('deviceorientation', this.onOrientation);
    const el = this.renderer.domElement;
    el.addEventListener('pointerdown', this.onPointerDown);
    el.addEventListener('pointermove', this.onPointerMove);
    el.addEventListener('pointerup', this.onPointerUp);
    el.addEventListener('pointercancel', this.onPointerCancel);
  }

  /** Starts rendering at once; the camera feed joins when it is ready (or never, which is fine). */
  async start(): Promise<{ camera: boolean }> {
    this.resize();
    this.renderer.setAnimationLoop(this.frame);
    if (this.stream?.active) {
      if (this.cameraVideo.paused) void this.cameraVideo.play().catch(() => undefined);
      return { camera: true };
    }
    try {
      this.stream = await openBackCamera(this.cameraVideo);
      if (this.disposed) stopStream(this.stream);
      return { camera: true };
    } catch {
      if (!this.disposed) this.setViewMode('hand');
      return { camera: false };
    }
  }

  get mode(): LookMode {
    return this.view === 'camera' && this.haveSensor ? 'sensor' : 'drag';
  }

  get viewMode(): RoomViewMode { return this.view; }

  /** Change only the backdrop/control method. No media reloads, room-item transforms or camera reopen. */
  setViewMode(mode: RoomViewMode) {
    if (this.disposed || mode === this.view) return;
    this.drop(); // Commit held placement before changing input methods.
    this.pointer = null;
    if (mode === 'hand') {
      this.euler.setFromQuaternion(this.camera.quaternion, 'YXZ');
      this.dragYaw = this.euler.y;
      this.dragPitch = clamp(this.euler.x, -1.4, 1.4);
    }
    this.view = mode;
    this.virtualRoom.group.visible = mode === 'hand';
    this.scene.background = mode === 'hand' ? new THREE.Color(0x14131c) : null;
    // Keep the existing stream warm for instant switching and scanner handoff; disclose this in the UI.
    this.cameraVideo.style.visibility = mode === 'hand' ? 'hidden' : '';
    this.renderer.domElement.dataset.viewMode = mode;
    this.onModeChange?.(this.mode);
    this.onViewChange?.(mode);
  }

  /** Make the current view direction "straight ahead" again (fixes gyro drift). */
  recentre() {
    if (this.mode === 'sensor') this.yawOffset = yawOf(this.rawQ);
    else {
      this.dragYaw = 0;
      this.dragPitch = 0;
    }
  }

  // ---- arrange ---------------------------------------------------------------

  setArrange(on: boolean) {
    this.arranging = on;
    if (!on) this.drop();
  }

  get heldId(): string | null {
    return this.held?.item.id ?? null;
  }

  /** Change the held item's distance and size (multipliers). */
  adjustHeld(change: { distance?: number; width?: number }) {
    const v = this.held;
    if (!v) return;
    if (change.distance) v.item.distance = clamp(v.item.distance * change.distance, 0.5, 20);
    if (change.width) v.item.width = clamp(v.item.width * change.width, 0.1, 20);
    this.placeView(v);
  }

  /** Put the held item down where it is. */
  drop() {
    if (!this.held) return;
    this.held = null;
    this.highlight.visible = false;
    this.onHeldChange?.(null);
    this.onLayoutChange?.(this.views.map((v) => ({ ...v.item })));
  }

  private pickUp(view: ItemView) {
    this.held = view;
    this.onHeldChange?.(view.item.id);
  }

  private tapAt(clientX: number, clientY: number) {
    if (!this.arranging) return;
    if (this.held) {
      this.drop();
      return;
    }
    const rect = this.renderer.domElement.getBoundingClientRect();
    const ndc = new THREE.Vector2(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
    this.raycaster.setFromCamera(ndc, this.camera);
    const hits = this.raycaster.intersectObjects(
      this.views.filter((v) => v.plane.mesh.visible).map((v) => v.plane.mesh),
      false,
    );
    const id = hits[0]?.object.userData.itemId as string | undefined;
    const view = id ? this.views.find((v) => v.item.id === id) : undefined;
    if (view) this.pickUp(view);
  }

  private placeView(v: ItemView) {
    roomPosition(v.item.azimuth, v.item.elevation, v.item.distance, v.base);
    v.plane.mesh.position.copy(v.base);
    v.plane.mesh.lookAt(0, 0, 0); // face the viewer
    v.facing.copy(v.plane.mesh.quaternion);
  }

  // ---- input -------------------------------------------------------------------

  private onOrientation = (e: DeviceOrientationEvent) => {
    if (e.alpha === null || e.beta === null || e.gamma === null) return;
    deviceQuaternion(e.alpha, e.beta, e.gamma, screenAngle(), this.rawQ);
    if (!this.haveSensor) {
      this.haveSensor = true;
      this.onModeChange?.(this.mode);
    }
    if (this.needsInitialCentre) {
      this.needsInitialCentre = false;
      this.yawOffset = yawOf(this.rawQ);
    }
  };

  private onPointerDown = (e: PointerEvent) => {
    this.pointer = { x: e.clientX, y: e.clientY, startX: e.clientX, startY: e.clientY, id: e.pointerId };
    (e.target as Element).setPointerCapture?.(e.pointerId);
  };

  private onPointerMove = (e: PointerEvent) => {
    const p = this.pointer;
    if (!p || e.pointerId !== p.id || this.mode === 'sensor') return;
    const perPx = (this.camera.fov * Math.PI) / 180 / Math.max(1, this.container.clientHeight);
    this.dragYaw += (e.clientX - p.x) * perPx;
    this.dragPitch = clamp(this.dragPitch + (e.clientY - p.y) * perPx, -1.4, 1.4);
    p.x = e.clientX;
    p.y = e.clientY;
  };

  private onPointerUp = (e: PointerEvent) => {
    const p = this.pointer;
    if (!p || e.pointerId !== p.id) return;
    this.pointer = null;
    if (Math.hypot(e.clientX - p.startX, e.clientY - p.startY) <= TAP_SLOP) this.tapAt(e.clientX, e.clientY);
  };

  private onPointerCancel = (e: PointerEvent) => {
    if (this.pointer?.id === e.pointerId) this.pointer = null;
  };

  // ---- frame ---------------------------------------------------------------------

  private frame = () => {
    const dt = Math.min(this.clock.getDelta(), 0.1);
    this.elapsed += dt;

    if (this.mode === 'sensor') applyYawOffset(this.rawQ, this.yawOffset, this.camera.quaternion);
    else this.camera.quaternion.setFromEuler(this.euler.set(this.dragPitch, this.dragYaw, 0, 'YXZ'));

    // A held item glides to where the viewer is looking.
    if (this.held) {
      const it = this.held.item;
      this.fwd.set(0, 0, -1).applyQuaternion(this.camera.quaternion);
      const targetAz = Math.atan2(this.fwd.x, -this.fwd.z) * DEG;
      const targetEl = clamp(Math.asin(clamp(this.fwd.y, -1, 1)) * DEG, -80, 80);
      const k = 1 - Math.exp(-dt * 12);
      it.azimuth = wrapDeg(it.azimuth + wrapDeg(targetAz - it.azimuth) * k);
      it.elevation = it.elevation + (targetEl - it.elevation) * k;
      this.placeView(this.held);
    }

    for (const v of this.views) {
      const m = evalMotion(v.item.motion, this.elapsed, this.motion);
      const mesh = v.plane.mesh;
      // Motion offsets in the item's own frame: x right, y up, z towards the viewer.
      this.tmp.set(m.dx, m.dy, m.dz).applyQuaternion(v.facing);
      mesh.position.copy(v.base).add(this.tmp);
      const w = v.item.width * m.scale;
      mesh.scale.set(w, w, 1);
      const o = v.item.opacity * m.opacity;
      v.plane.setOpacity(o);
      mesh.visible = v.plane.hasFrame() && o > 0.001;
    }

    if (this.held) {
      const mesh = this.held.plane.mesh;
      this.highlight.visible = true;
      this.highlight.position.copy(mesh.position);
      this.highlight.quaternion.copy(mesh.quaternion);
      const pulse = 1.04 + Math.sin(this.elapsed * 6) * 0.015;
      this.highlight.scale.set(mesh.scale.x * pulse, mesh.scale.x * this.held.plane.aspect * pulse, 1);
    }
    this.renderer.render(this.scene, this.camera);
  };

  private resize() {
    const cw = this.container.clientWidth;
    const ch = this.container.clientHeight;
    if (!cw || !ch) return;
    this.renderer.setSize(cw, ch, false);
    this.renderer.domElement.style.width = cw + 'px';
    this.renderer.domElement.style.height = ch + 'px';
    this.camera.aspect = cw / ch;
    this.camera.updateProjectionMatrix();
  }

  /** Close the room but keep the camera open, for a seamless return to scanning. */
  handOff(): CameraHandle | null {
    const camera = this.stream?.active ? { video: this.cameraVideo, stream: this.stream } : null;
    this.dispose(true);
    return camera;
  }

  dispose(keepCamera = false) {
    if (this.disposed) return;
    this.disposed = true;
    this.renderer.setAnimationLoop(null);
    window.removeEventListener('deviceorientation', this.onOrientation);
    this.resizeObserver?.disconnect();
    window.removeEventListener('resize', this.onWindowResize);
    this.cameraVideo.style.visibility = '';
    if (!keepCamera) {
      stopStream(this.stream);
      this.cameraVideo.srcObject = null;
      this.cameraVideo.remove();
    }
    for (const v of this.views) v.plane.dispose();
    this.views.length = 0;
    this.virtualRoom.dispose();
    this.highlight.geometry.dispose();
    (this.highlight.material as THREE.Material).dispose();
    for (const v of this.videos.values()) {
      // The poster's main video belongs to the scanner: pause it, never release it.
      if (v.dataset.shared) {
        delete v.dataset.shared;
        v.pause();
      } else releaseVideo(v);
    }
    this.videos.clear();
    this.renderer.dispose();
    this.renderer.forceContextLoss();
    this.renderer.domElement.remove();
  }
}

function clamp(v: number, lo: number, hi: number) {
  return v < lo ? lo : v > hi ? hi : v;
}

/** Wrap degrees into -180..180. */
function wrapDeg(d: number) {
  return ((((d + 180) % 360) + 360) % 360) - 180;
}
