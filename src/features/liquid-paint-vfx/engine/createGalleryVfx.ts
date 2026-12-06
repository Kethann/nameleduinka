import * as THREE from 'three';
import { perfTier, pixelRatio } from '../../../lib/device';
import type { GalleryText, GalleryViewMode, RoomDecor } from '../../../content/gallerySettings';
import { decorFromPoint } from '../../../content/roomDecor';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import type {
  CameraPreset,
  PaintFinish,
  PhotoFrame,
  VideoClip,
  VfxHudState,
  VfxSettings,
  WallStyle,
} from '../types';
import {
  analyzeArtworkCanvas,
  applyPaletteRichness,
  ART_HEIGHT,
  ART_WIDTH,
  drawImageCoverFit,
  drawProceduralArtwork,
  type AnalyzedArtwork,
} from './artworkAnalyzer';
import { MediaDepthQueue, type LayerFrame } from './mediaQueue';
import { RoomParticles } from './roomParticles';
import { AmbientSound, Soundtrack } from './ambientSound';
import { deviceQuaternion, screenAngle } from '../../../room/orientation';
import { cameraNearLimit, levelMap, OneEuroVec3, poseMap, tiltDegrees } from './sensorFusion';
import { WallMessage } from './wallMessage';
import { RoomDecorLayer } from './roomDecor';
import { cameraFromPoster, liveFeedFov } from './posterPose';
import {
  createCanvasShaderMaterial,
  createScreenLeakMaterial,
  createSmokeShaderMaterial,
  createSplashShaderMaterial,
  createSplatterPointsMaterial,
} from './shaders';

const ROOM = {
  width: 9.2,
  height: 5.4,
  depth: 8.6,
  floorY: -2.15,
  backZ: -0.14,
  ceilingY: -2.15 + 5.4,
};

const CANVAS_W = 2.6;
const CANVAS_H = 3.25;
const CANVAS_CENTER_Y = 0.25;
/** Hand-view backdrop for objects: a plain dark studio, no room. */
const OBJECT_STUDIO_BG = new THREE.Color(0x0e0d12);
const CYCLE_DURATION = 24;
// The ending, as parts of the timeline: the particles build the picture (start → full), then the real
// picture resolves through them (resolve start → end). Kept tight so the ending never waits on itself.
const FORM_START = 0.56;
const FORM_FULL = 0.74;
const FORM_RESOLVE_START = 0.77;
const FORM_RESOLVE_END = 0.86;

// Preserve horizontal breathing room on phones instead of cropping the picture to the viewport.
const viewFov = (aspect: number) => THREE.MathUtils.radToDeg(2 * Math.atan(Math.tan(THREE.MathUtils.degToRad(44 / 2)) / Math.min(1, aspect)));

/** Ink splashes and splatter on the room's walls and floor. Off until the owner describes a new version. */
const ROOM_INK = false;

// Android/low-memory phones get lighter smoke and splatter so the reveal stays smooth.
const LOW_TIER = typeof navigator !== 'undefined' && perfTier() === 'low';
const SMOKE_COUNT = LOW_TIER ? 160 : 320;
const WALL_SPLASH_COUNT = 24;
const FLOOR_SPLASH_COUNT = 18;
const SPLASH_COUNT = WALL_SPLASH_COUNT + FLOOR_SPLASH_COUNT; // 42
const SPLATTER_COUNT = LOW_TIER ? 2400 : 6000;

const WALL_PRESETS: Record<WallStyle, { color: number; roughness: number; ambient: number; bg: number; texture?: 'brick' | 'wood' | 'grid' }> = {
  plaster: { color: 0xe6e1d8, roughness: 0.88, ambient: 0.72, bg: 0xded9d0 },
  concrete: { color: 0x8d9196, roughness: 0.92, ambient: 0.64, bg: 0x7b8086 },
  'dark-museum': { color: 0x22262e, roughness: 0.86, ambient: 0.52, bg: 0x161920 },
  brick: { color: 0xffffff, roughness: 0.93, ambient: 0.6, bg: 0x3a2722, texture: 'brick' },
  wood: { color: 0xffffff, roughness: 0.7, ambient: 0.6, bg: 0x2e2118, texture: 'wood' },
  grid: { color: 0xffffff, roughness: 0.85, ambient: 0.7, bg: 0xd9d8d4, texture: 'grid' },
};

/** Wall textures drawn once on a small canvas (no downloads): brick, wood panels, or a wire display grid. */
function createWallTexture(kind: 'brick' | 'wood' | 'grid'): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 512; c.height = 512;
  const ctx = c.getContext('2d')!;
  // A fixed pseudo-random sequence, so every viewer sees the same wall.
  let seed = 7;
  const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  if (kind === 'brick') {
    ctx.fillStyle = '#8f8478'; ctx.fillRect(0, 0, 512, 512); // mortar
    const bw = 64; const bh = 32;
    for (let row = 0; row < 16; row++) {
      const off = row % 2 ? bw / 2 : 0;
      for (let col = -1; col < 9; col++) {
        const x = col * bw + off; const y = row * bh;
        const r = 128 + rnd() * 40; const g = 58 + rnd() * 22; const b = 44 + rnd() * 16;
        ctx.fillStyle = `rgb(${r | 0},${g | 0},${b | 0})`;
        ctx.fillRect(x + 2, y + 2, bw - 4, bh - 4);
        for (let k = 0; k < 14; k++) { // a little grit on each brick
          ctx.fillStyle = `rgba(${rnd() < 0.5 ? '0,0,0' : '255,230,210'},${0.05 + rnd() * 0.07})`;
          ctx.fillRect(x + 2 + rnd() * (bw - 8), y + 2 + rnd() * (bh - 8), 2 + rnd() * 5, 1 + rnd() * 3);
        }
      }
    }
  } else if (kind === 'wood') {
    const pw = 64;
    for (let i = 0; i < 8; i++) {
      const shade = rnd() * 26 - 13;
      ctx.fillStyle = `rgb(${(96 + shade) | 0},${(64 + shade * 0.7) | 0},${(42 + shade * 0.5) | 0})`;
      ctx.fillRect(i * pw, 0, pw, 512);
      ctx.strokeStyle = 'rgba(30,16,8,0.16)'; ctx.lineWidth = 1;
      for (let g = 0; g < 9; g++) {
        const gx = i * pw + 4 + rnd() * (pw - 8);
        ctx.beginPath(); ctx.moveTo(gx, 0);
        for (let y = 0; y <= 512; y += 32) ctx.lineTo(gx + Math.sin(y * 0.02 + g) * 2.5, y);
        ctx.stroke();
      }
      ctx.fillStyle = 'rgba(20,10,5,0.55)'; ctx.fillRect(i * pw, 0, 2, 512); // the gap between panels
    }
  } else {
    ctx.fillStyle = '#ecebe7'; ctx.fillRect(0, 0, 512, 512);
    // Black wire grid like a shop display wall, with a faint shadow so it stands off the wall.
    for (const [colour, shift] of [['rgba(0,0,0,0.12)', 2], ['#26262a', 0]] as const) {
      ctx.strokeStyle = colour; ctx.lineWidth = 2;
      for (let i = 0; i <= 512; i += 32) {
        ctx.beginPath(); ctx.moveTo(i + shift, 0); ctx.lineTo(i + shift, 512); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(0, i + shift); ctx.lineTo(512, i + shift); ctx.stroke();
      }
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(5, 3);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

const FINISH_GLOSS: Record<PaintFinish, number> = {
  'wet-acrylic': 1.0,
  'oil-impasto': 0.65,
  gouache: 0.14,
};

const CAMERA_PRESETS: Record<CameraPreset, { pos: [number, number, number]; target: [number, number, number] }> = {
  hero: { pos: [1.55, 0.45, 5.15], target: [0, 0.25, 0.35] },
  'side-depth': { pos: [3.45, 0.35, 2.85], target: [0, 0.25, 1.35] },
  'wall-splashes': { pos: [-2.65, 0.55, 4.15], target: [-0.8, 0.1, 0.1] },
  'front-canvas': { pos: [0, 0.25, 4.65], target: [0, 0.25, 0] },
};

function createStudioEnvironment(renderer: THREE.WebGLRenderer): THREE.Texture {
  const pmrem = new THREE.PMREMGenerator(renderer);
  const envScene = new THREE.Scene();
  envScene.background = new THREE.Color(0x1e1a18);

  const makePanel = (color: number, intensity: number, pos: [number, number, number], size: [number, number]) => {
    const geo = new THREE.PlaneGeometry(size[0], size[1]);
    const mat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(color).multiplyScalar(intensity),
      side: THREE.DoubleSide,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(pos[0], pos[1], pos[2]);
    mesh.lookAt(0, 0, 0);
    envScene.add(mesh);
    return { geo, mat };
  };

  const p1 = makePanel(0xfff1dc, 2.2, [0, 5.5, 1.5], [7, 4]); // warm overhead softbox
  const p2 = makePanel(0xffe6c2, 1.8, [4.5, 2.5, 4], [4, 5]); // warm key panel
  const p3 = makePanel(0xd2e4ff, 1.1, [-5, 2.0, 3], [5, 4]); // cool fill panel

  const rt = pmrem.fromScene(envScene, 0.04);
  p1.geo.dispose();
  p1.mat.dispose();
  p2.geo.dispose();
  p2.mat.dispose();
  p3.geo.dispose();
  p3.mat.dispose();
  pmrem.dispose();
  return rt.texture;
}

function createPlasterTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 512;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#f4f2ee';
  ctx.fillRect(0, 0, 512, 512);
  for (let i = 0; i < 4200; i++) {
    const x = (i * 73) % 512;
    const y = (i * 137) % 512;
    const a = 0.03 + (i % 5) * 0.012;
    ctx.fillStyle = i % 2 === 0 ? `rgba(0,0,0,${a})` : `rgba(255,255,255,${a})`;
    ctx.fillRect(x, y, 2 + (i % 4), 2 + (i % 3));
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(3, 2);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createOakFloorTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 512;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#755338';
  ctx.fillRect(0, 0, 512, 512);

  const plankH = 64;
  for (let row = 0; row < 8; row++) {
    const y = row * plankH;
    const shade = ((row * 19) % 24) - 12;
    ctx.fillStyle = `rgb(${118 + shade}, ${82 + Math.round(shade * 0.7)}, ${54 + Math.round(shade * 0.5)})`;
    ctx.fillRect(0, y, 512, plankH - 2);

    // Wood grain lines
    ctx.strokeStyle = 'rgba(42, 24, 12, 0.14)';
    ctx.lineWidth = 1;
    for (let g = 0; g < 10; g++) {
      const gy = y + 5 + g * 5.5;
      ctx.beginPath();
      ctx.moveTo(0, gy);
      ctx.bezierCurveTo(170, gy + ((g % 3) - 1) * 3, 340, gy - ((g % 3) - 1) * 3, 512, gy);
      ctx.stroke();
    }

    // Plank seam
    ctx.fillStyle = '#3b2616';
    ctx.fillRect(0, y + plankH - 2, 512, 2);
    const jointX = ((row * 173 + 80) % 440) + 32;
    ctx.fillRect(jointX, y, 2, plankH);
  }

  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(4, 4);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createLinenTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#e7dfd0';
  ctx.fillRect(0, 0, 256, 256);
  ctx.strokeStyle = 'rgba(120, 102, 82, 0.14)';
  ctx.lineWidth = 1;
  for (let i = 0; i < 256; i += 4) {
    ctx.beginPath();
    ctx.moveTo(i, 0);
    ctx.lineTo(i, 256);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(0, i);
    ctx.lineTo(256, i);
    ctx.stroke();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export interface DecorEditHandlers {
  /** A gesture finished: save the item's new wall, spot, size or turn. */
  onChange: (index: number, patch: Partial<RoomDecor>) => void;
  /** The item under the finger was picked up. */
  onSelect: (index: number) => void;
}

export interface GalleryVfxController {
  setViewMode: (mode: GalleryViewMode) => void;
  /** Camera view: the live <video> shown behind the scene, used to match its field of view. */
  setLiveFeed: (video: HTMLVideoElement | null) => void;
  /** Camera view: the scanned picture's pose from the image tracker (null when it leaves the view). */
  setPosterPose: (world: number[] | null, dims: [number, number] | null, proj5?: number) => void;
  exportArtwork: () => Promise<Blob>;
  getMediaMode: () => VfxHudState['mediaMode'];
  /** Compile every shader and upload media; with measure, also find the sharpness this phone can hold smoothly (about 1–2 s, hidden). */
  warmUp: (options?: { measure?: boolean }) => Promise<void>;
  focusWallMessage: () => void;
  updateSettings: (next: Partial<VfxSettings>) => void;
  loadArtworkImage: (file: File) => Promise<void>;
  loadArtworkFromUrl: (url: string) => Promise<void>;
  loadVideoFile: (file: File) => Promise<void>;
  setVideoClips: (clips: VideoClip[]) => Promise<void>;
  setPhotoFrames: (frames: PhotoFrame[]) => void;
  setTexts: (texts: GalleryText[]) => void;
  /** Pictures used by the room decoration (frames and borderless cut-outs), by index. */
  setDecorImages: (frames: PhotoFrame[]) => void;
  /** The creator's own sound track (a blob or file URL), or null for none. */
  setSoundtrack: (url: string | null) => void;
  /** The picture's saved depth map (white = near), or null to guess depth from brightness. */
  setPictureDepth: (url: string | null) => void;
  /** Creator only: lets decoration be dragged, pinched and turned in the 3D view. Null turns it off. */
  setDecorEditing: (handlers: DecorEditHandlers | null) => void;
  /** Creator only: outline the decoration being edited (with its resize handle). */
  /** Viewer: switch the room lights on (no dimming) or back to the creator's lighting. */
  setLightsOn: (on: boolean) => void;
  setDecorSelected: (index: number | null) => void;
  useDemoReel: () => void;
  setPlaying: (playing: boolean) => void;
  /** True while the timeline runs (not paused, not holding). */
  isPlaying: () => boolean;
  /** Start the experience again from the beginning, playing, with videos rewound. */
  replay: () => void;
  seek: (progress: number) => void;
  triggerReturnPaint: () => void;
  triggerExtractPaint: () => void;
  setCameraPreset: (preset: CameraPreset) => void;
  dispose: () => void;
}

export function createGalleryVfx(
  container: HTMLElement,
  initialSettings: VfxSettings,
  onHudUpdate: (hud: VfxHudState) => void,
): GalleryVfxController {
  const settings: VfxSettings = { ...initialSettings };

  // 1. Renderer
  const renderer = new THREE.WebGLRenderer({ alpha: true, antialias: !LOW_TIER, powerPreference: 'high-performance' });
  // Start crisp, then adapt on a real device if its GPU cannot sustain the scene.
  // A stable frame rate is more valuable than pixels the phone cannot draw in time.
  const maxPixelRatio = pixelRatio();
  let renderPixelRatio = maxPixelRatio;
  let renderWidth = container.clientWidth || window.innerWidth;
  let renderHeight = container.clientHeight || window.innerHeight;
  renderer.setPixelRatio(renderPixelRatio);
  renderer.setSize(renderWidth, renderHeight);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping =
    (THREE as unknown as { NeutralToneMapping?: THREE.ToneMapping }).NeutralToneMapping ??
    THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.04;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  container.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  const envTex = createStudioEnvironment(renderer);
  scene.environment = envTex;

  const wallPreset = WALL_PRESETS[settings.wallStyle];
  let viewMode: GalleryViewMode = 'hand';
  let objectShown = false;
  let pictureHide = 1; // the final picture starts hidden: it is the ending
  const background = new THREE.Color(wallPreset.bg);
  const roomFog = new THREE.Fog(wallPreset.bg, 7.0, 16.5);
  scene.background = background;
  scene.fog = roomFog;

  const camera = new THREE.PerspectiveCamera(
    44,
    (container.clientWidth || window.innerWidth) / Math.max(1, container.clientHeight || window.innerHeight),
    0.1,
    35,
  );
  camera.fov = viewFov(camera.aspect);
  camera.updateProjectionMatrix();
  const initCam = CAMERA_PRESETS[settings.cameraPreset];
  camera.position.set(...initCam.pos);

  const controls = new OrbitControls(camera, renderer.domElement);
  controls.target.set(...initCam.target);
  controls.enableDamping = true;
  controls.rotateSpeed = 0.7;
  controls.zoomSpeed = 0.8;
  controls.dampingFactor = 0.06;
  controls.minDistance = 0.8; // close enough to step right up to a layer
  controls.maxDistance = 7.4;
  controls.maxPolarAngle = Math.PI * 0.56;
  controls.minPolarAngle = Math.PI * 0.22;

  let userDragging = false;
  /** Viewer: room lights switched on with the bulb button (overrides the dim while layers play). */
  let lightsOn = false;
  let lightsSwitchedAt = 0;
  /** Camera view lost the picture with no gyroscope: hold the last real pose until the user drags. */
  let heldPose = false;
  let messageFocused = false;
  /** Hand view: when the viewer let go of a drag (0 = not since), and how far the soft return has come. */
  let dragEndAt = 0;
  const orbitPos = new THREE.Vector3();
  const orbitLook = new THREE.Vector3();
  let returnBlend = 1;
  const onControlsStart = () => {
    userDragging = true;
    dragEndAt = 0;
    returnBlend = 0;
    heldPose = false;
    messageFocused = false;
  };
  const onControlsEnd = () => { dragEndAt = performance.now(); };
  controls.addEventListener('start', onControlsStart);
  controls.addEventListener('end', onControlsEnd);

  // Lights
  const HEMI_BASE = new THREE.Color(0xfff6ea);
  const SPOT_BASE = new THREE.Color(0xffe9cc);
  const hemiLight = new THREE.HemisphereLight(0xfff6ea, 0x5c4b3c, 0.72);
  scene.add(hemiLight);

  const keyLight = new THREE.DirectionalLight(0xfff4e2, 2.05);
  keyLight.position.set(2.35, 3.35, 3.85);
  keyLight.castShadow = true;
  keyLight.shadow.mapSize.set(LOW_TIER ? 1024 : 2048, LOW_TIER ? 1024 : 2048);
  keyLight.shadow.camera.near = 0.5;
  keyLight.shadow.camera.far = 14;
  keyLight.shadow.camera.left = -4.5;
  keyLight.shadow.camera.right = 4.5;
  keyLight.shadow.camera.top = 3.5;
  keyLight.shadow.camera.bottom = -3.5;
  keyLight.shadow.bias = -0.0005;
  scene.add(keyLight);

  const fillLight = new THREE.DirectionalLight(0xd9e8ff, 0.72);
  fillLight.position.set(-3.4, 1.8, 2.9);
  scene.add(fillLight);

  const spotLight = new THREE.SpotLight(0xffe9cc, 2.4, 12, Math.PI * 0.24, 0.45, 1.2);
  spotLight.position.set(0, ROOM.ceilingY - 0.35, 1.85);
  spotLight.target.position.set(0, CANVAS_CENTER_Y, 0);
  scene.add(spotLight);
  scene.add(spotLight.target);

  // 2. Architectural Gallery Room
  const roomGroup = new THREE.Group();
  scene.add(roomGroup);

  const plasterTex = createPlasterTexture();
  // Made only when chosen, then kept for switching back and forth.
  const wallTextures = new Map<'brick' | 'wood' | 'grid', THREE.CanvasTexture>();
  const wallTexture = (kind: 'brick' | 'wood' | 'grid') => {
    let tex = wallTextures.get(kind);
    if (!tex) { tex = createWallTexture(kind); wallTextures.set(kind, tex); }
    return tex;
  };
  const oakTex = createOakFloorTexture();
  const linenTex = createLinenTexture();

  const wallMat = new THREE.MeshStandardMaterial({
    color: wallPreset.color,
    map: wallPreset.texture ? wallTexture(wallPreset.texture) : plasterTex,
    roughness: wallPreset.roughness,
    metalness: 0.02,
  });

  const backWall = new THREE.Mesh(new THREE.PlaneGeometry(ROOM.width, ROOM.height), wallMat);
  backWall.position.set(0, ROOM.floorY + ROOM.height * 0.5, ROOM.backZ);
  backWall.receiveShadow = true;
  roomGroup.add(backWall);
  const wallMessage = new WallMessage(settings);
  scene.add(wallMessage.mesh);
  // The creator's decoration lives in the scene (not the room group), so it stays around the picture in Camera view too.
  // Sharper on strong devices, lighter on phones and older tablets.
  const roomDecor = new RoomDecorLayer(LOW_TIER ? 2 : Math.min(8, renderer.capabilities.getMaxAnisotropy()),
    Math.min(LOW_TIER ? 1024 : 2048, renderer.capabilities.maxTextureSize), LOW_TIER);
  scene.add(roomDecor.group);
  roomDecor.setDecor(settings.roomDecor ?? []);
  const syncDecorCount = () => { container.dataset.decorCount = String(roomDecor.count); };
  syncDecorCount();

  // ---- Creator: drag, pinch-resize and twist-rotate decoration right in the 3D view ----
  let decorEdit: DecorEditHandlers | null = null;
  const decorRay = new THREE.Raycaster();
  const decorPointers = new Map<number, { x: number; y: number }>();
  const WALL_PLANES: Record<RoomDecor['wall'], THREE.Plane> = {
    back: new THREE.Plane(new THREE.Vector3(0, 0, 1), -ROOM.backZ),
    left: new THREE.Plane(new THREE.Vector3(1, 0, 0), ROOM.width / 2),
    right: new THREE.Plane(new THREE.Vector3(-1, 0, 0), ROOM.width / 2),
  };
  type DecorDrag = {
    index: number; start: RoomDecor; item: RoomDecor; startHit: { wall: RoomDecor['wall']; x: number; y: number } | null;
    pinch: { dist: number; angle: number; size: number; rotation: number } | null;
    /** Dragging the corner handle: the size follows the pointer's distance from the item's centre on screen. */
    resize: { cx: number; cy: number; dist: number; size: number } | null;
  };
  let decorDrag: DecorDrag | null = null;
  const aimAt = (clientX: number, clientY: number) => {
    const r = renderer.domElement.getBoundingClientRect();
    decorRay.setFromCamera(new THREE.Vector2(((clientX - r.left) / r.width) * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1), camera);
  };
  /** Where the pointer meets a wall. In the room any wall can be reached; in Camera view the item stays on its wall. */
  const wallUnder = (clientX: number, clientY: number, current: RoomDecor['wall']) => {
    aimAt(clientX, clientY);
    const point = new THREE.Vector3();
    let best: { wall: RoomDecor['wall']; point: THREE.Vector3; dist: number } | null = null;
    const walls = roomGroup.visible ? (['back', 'left', 'right'] as const) : [current];
    for (const wall of walls) {
      if (!decorRay.ray.intersectPlane(WALL_PLANES[wall], point)) continue;
      const inside = point.y >= ROOM.floorY && point.y <= ROOM.ceilingY && (wall === 'back'
        ? Math.abs(point.x) <= ROOM.width / 2 : point.z >= ROOM.backZ && point.z <= ROOM.backZ + ROOM.depth);
      if (roomGroup.visible && !inside) continue;
      const dist = point.distanceTo(decorRay.ray.origin);
      if (!best || dist < best.dist) best = { wall, point: point.clone(), dist };
    }
    return best ? { wall: best.wall, ...decorFromPoint(best.wall, best.point) } : null;
  };
  const pinchOf = () => {
    const [a, b] = [...decorPointers.values()];
    return a && b ? { dist: Math.hypot(b.x - a.x, b.y - a.y), angle: Math.atan2(b.y - a.y, b.x - a.x) } : null;
  };
  const wrapDeg = (deg: number) => ((((deg + 180) % 360) + 360) % 360) - 180;
  // ---- No overlaps: an item that is added, copied, moved to another wall or dropped slides to the nearest
  // free spot on its wall, clear of the other items and of the main picture (measured from what is really built).
  const DECOR_GAP = 0.06;
  type Rect = { x0: number; x1: number; y0: number; y1: number };
  const rectOn = (wall: RoomDecor['wall'], box: THREE.Box3): Rect => (wall === 'back'
    ? { x0: box.min.x, x1: box.max.x, y0: box.min.y, y1: box.max.y }
    : { x0: box.min.z, x1: box.max.z, y0: box.min.y, y1: box.max.y });
  const hits = (a: Rect, b: Rect) => a.x0 < b.x1 + DECOR_GAP && b.x0 < a.x1 + DECOR_GAP && a.y0 < b.y1 + DECOR_GAP && b.y0 < a.y1 + DECOR_GAP;
  /** Where an item at `item` would be free of overlaps (only x/y change), or null when it already is. */
  const freeSpotFor = (index: number, item: RoomDecor): { x: number; y: number } | null => {
    if (!item.visible) return null;
    const box = roomDecor.bounds(index);
    if (!box) return null;
    const me = rectOn(item.wall, box);
    const others: Rect[] = [];
    settings.roomDecor.forEach((d, i) => {
      if (i === index || !d.visible || d.wall !== item.wall) return;
      const b = roomDecor.bounds(i);
      if (b) others.push(rectOn(d.wall, b));
    });
    if (item.wall === 'back' && roomGroup.visible && frameGroup.visible) {
      const art = new THREE.Box3().setFromObject(frameGroup);
      if (!art.isEmpty()) others.push(rectOn('back', art));
    }
    if (!others.some((o) => hits(me, o))) return null;
    // World units per step of the item's wall coordinates (see decorPose).
    const ux = item.wall === 'back' ? ROOM.width / 2 - 0.45 : ROOM.depth / 2 - 0.6;
    const uy = ROOM.height / 2 - 0.35;
    const sign = item.wall === 'left' ? -1 : 1; // on the left wall, "across" runs against world z
    const floorOnly = item.kind === 'plant';
    let best: { x: number; y: number; d: number } | null = null;
    const step = 0.08;
    for (let ring = 1; ring <= 60 && !best; ring++) {
      for (let gx = -ring; gx <= ring; gx++) for (let gy = -ring; gy <= ring; gy++) {
        if (Math.max(Math.abs(gx), Math.abs(gy)) !== ring || (floorOnly && gy !== 0)) continue;
        const dx = gx * step; const dy = gy * step;
        const x = item.x + (sign * dx) / ux; const y = floorOnly ? item.y : item.y + dy / uy;
        if (x < -1 || x > 1 || y < -1 || y > 1) continue;
        const moved = { x0: me.x0 + dx, x1: me.x1 + dx, y0: me.y0 + dy, y1: me.y1 + dy };
        if (others.some((o) => hits(moved, o))) continue;
        const d = dx * dx + dy * dy;
        if (!best || d < best.d) best = { x, y, d };
      }
    }
    return best ? { x: Math.round(best.x * 1000) / 1000, y: Math.round(best.y * 1000) / 1000 } : null;
  };
  /** Creator only: move the given items clear of the others, and save the new spots. */
  const settleDecor = (indices: number[]) => {
    if (!decorEdit) return;
    for (const index of indices) {
      const item = settings.roomDecor[index];
      if (!item) continue;
      const spot = freeSpotFor(index, item);
      if (!spot) continue;
      const next = { ...item, ...spot };
      settings.roomDecor = settings.roomDecor.map((d, i) => (i === index ? next : d));
      roomDecor.place(index, next);
      roomDecor.setDecor(settings.roomDecor);
      decorEdit.onChange(index, spot);
    }
  };

  const endDecorDrag = () => {
    if (!decorDrag) return;
    const { index, start, item } = decorDrag;
    decorDrag = null;
    // Dropped on top of something: slide to the nearest free spot.
    roomDecor.place(index, item);
    const spot = freeSpotFor(index, item);
    if (spot) { item.x = spot.x; item.y = spot.y; roomDecor.place(index, item); }
    controls.enabled = true;
    renderer.domElement.style.cursor = '';
    const patch: Partial<RoomDecor> = {};
    for (const key of ['wall', 'x', 'y', 'size', 'rotation'] as const) if (item[key] !== start[key]) Object.assign(patch, { [key]: item[key] });
    if (Object.keys(patch).length) decorEdit?.onChange(index, patch);
  };
  const onDecorPointerDown = (event: PointerEvent) => {
    if (!decorEdit) return;
    decorPointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (decorDrag) {
      // A second finger on the item: pinch to resize, twist to turn.
      const p = pinchOf();
      if (p) { decorDrag.pinch = { ...p, size: decorDrag.item.size, rotation: decorDrag.item.rotation }; decorDrag.resize = null; }
      event.stopImmediatePropagation();
      return;
    }
    if (decorPointers.size > 1) return;
    aimAt(event.clientX, event.clientY);
    const onHandle = roomDecor.pickHandle(decorRay);
    const index = roomDecor.pick(decorRay);
    const start = index === null ? undefined : settings.roomDecor[index];
    if (index === null || !start) return;
    let resize: DecorDrag['resize'] = null;
    if (onHandle) {
      const centre = roomDecor.centreOf(index);
      if (centre) {
        const r = renderer.domElement.getBoundingClientRect();
        centre.project(camera);
        const cx = r.left + (centre.x * 0.5 + 0.5) * r.width;
        const cy = r.top + (-centre.y * 0.5 + 0.5) * r.height;
        resize = { cx, cy, dist: Math.max(8, Math.hypot(event.clientX - cx, event.clientY - cy)), size: start.size };
      }
    }
    // The item takes the gesture; the room view must not orbit at the same time.
    event.stopImmediatePropagation();
    event.preventDefault();
    controls.enabled = false;
    renderer.domElement.setPointerCapture?.(event.pointerId);
    renderer.domElement.style.cursor = resize ? 'nwse-resize' : 'grabbing';
    decorDrag = { index, start: { ...start }, item: { ...start }, startHit: wallUnder(event.clientX, event.clientY, start.wall), pinch: null, resize };
    decorEdit.onSelect(index);
  };
  const onDecorPointerMove = (event: PointerEvent) => {
    if (!decorEdit) return;
    if (decorPointers.has(event.pointerId)) decorPointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (!decorDrag) {
      if (event.pointerType === 'mouse' && !event.buttons) {
        aimAt(event.clientX, event.clientY);
        renderer.domElement.style.cursor = roomDecor.pickHandle(decorRay) ? 'nwse-resize' : roomDecor.pick(decorRay) === null ? '' : 'grab';
      }
      return;
    }
    event.stopImmediatePropagation();
    const drag = decorDrag;
    const p = pinchOf();
    if (drag.resize && !drag.pinch) {
      const d = Math.hypot(event.clientX - drag.resize.cx, event.clientY - drag.resize.cy);
      drag.item.size = THREE.MathUtils.clamp(Math.round(drag.resize.size * (d / drag.resize.dist) * 100) / 100, 0.2, 3);
    } else if (drag.pinch && p) {
      drag.item.size = THREE.MathUtils.clamp(Math.round(drag.pinch.size * (p.dist / Math.max(1, drag.pinch.dist)) * 100) / 100, 0.2, 3);
      drag.item.rotation = Math.round(wrapDeg(drag.pinch.rotation - THREE.MathUtils.radToDeg(p.angle - drag.pinch.angle)));
    } else if (!drag.pinch) {
      const hit = wallUnder(event.clientX, event.clientY, drag.item.wall);
      if (hit) {
        // Same wall: move by how far the pointer moved, so the item does not jump to the finger. New wall: follow the finger.
        const same = drag.startHit && drag.startHit.wall === hit.wall;
        const base = same ? drag.start : null;
        drag.item.wall = hit.wall;
        drag.item.x = THREE.MathUtils.clamp(base ? base.x + hit.x - drag.startHit!.x : hit.x, -1, 1);
        if (drag.item.kind !== 'plant') drag.item.y = THREE.MathUtils.clamp(base ? base.y + hit.y - drag.startHit!.y : hit.y, -1, 1);
        if (!same) { drag.startHit = hit; drag.start = { ...drag.start, wall: hit.wall, x: drag.item.x, y: drag.item.y }; }
      }
    }
    roomDecor.place(drag.index, drag.item);
  };
  const onDecorPointerUp = (event: PointerEvent) => {
    decorPointers.delete(event.pointerId);
    if (!decorDrag) return;
    event.stopImmediatePropagation();
    if (decorPointers.size === 0) { endDecorDrag(); return; }
    // One finger left after a pinch: keep the new size and turn, carry on moving from here.
    const rest = [...decorPointers.values()][0]!;
    decorDrag.pinch = null;
    decorDrag.resize = null;
    decorDrag.start = { ...decorDrag.item };
    decorDrag.startHit = wallUnder(rest.x, rest.y, decorDrag.item.wall);
  };
  // Mouse: the wheel over an item resizes it; Shift + wheel turns it.
  let wheelTimer = 0;
  const onDecorWheel = (event: WheelEvent) => {
    if (!decorEdit || decorDrag) return;
    aimAt(event.clientX, event.clientY);
    const index = roomDecor.pick(decorRay);
    const current = index === null ? undefined : settings.roomDecor[index];
    if (index === null || !current) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    const item = { ...current };
    if (event.shiftKey) item.rotation = Math.round(wrapDeg(item.rotation + Math.sign(event.deltaY || event.deltaX) * 5));
    else item.size = THREE.MathUtils.clamp(Math.round(item.size * Math.exp(-event.deltaY * 0.0015) * 100) / 100, 0.2, 3);
    settings.roomDecor = settings.roomDecor.map((d, i) => (i === index ? item : d));
    roomDecor.place(index, item);
    decorEdit.onSelect(index);
    window.clearTimeout(wheelTimer);
    wheelTimer = window.setTimeout(() => decorEdit?.onChange(index, { size: item.size, rotation: item.rotation }), 250);
  };
  renderer.domElement.addEventListener('pointerdown', onDecorPointerDown, { capture: true });
  renderer.domElement.addEventListener('pointermove', onDecorPointerMove, { capture: true });
  renderer.domElement.addEventListener('pointerup', onDecorPointerUp, { capture: true });
  renderer.domElement.addEventListener('pointercancel', onDecorPointerUp, { capture: true });
  renderer.domElement.addEventListener('wheel', onDecorWheel, { capture: true, passive: false });

  const leftWall = new THREE.Mesh(new THREE.PlaneGeometry(ROOM.depth, ROOM.height), wallMat);
  leftWall.position.set(-ROOM.width * 0.5, ROOM.floorY + ROOM.height * 0.5, ROOM.backZ + ROOM.depth * 0.5);
  leftWall.rotation.y = Math.PI * 0.5;
  leftWall.receiveShadow = true;
  roomGroup.add(leftWall);

  const rightWall = new THREE.Mesh(new THREE.PlaneGeometry(ROOM.depth, ROOM.height), wallMat);
  rightWall.position.set(ROOM.width * 0.5, ROOM.floorY + ROOM.height * 0.5, ROOM.backZ + ROOM.depth * 0.5);
  rightWall.rotation.y = -Math.PI * 0.5;
  rightWall.receiveShadow = true;
  roomGroup.add(rightWall);

  const floorMat = new THREE.MeshStandardMaterial({
    map: oakTex,
    roughness: 0.58,
    metalness: 0.05,
  });
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(ROOM.width, ROOM.depth), floorMat);
  floor.rotation.x = -Math.PI * 0.5;
  floor.position.set(0, ROOM.floorY, ROOM.backZ + ROOM.depth * 0.5);
  floor.receiveShadow = true;
  roomGroup.add(floor);

  const ceilingMat = new THREE.MeshStandardMaterial({ color: 0xd9d4cb, roughness: 0.92 });
  const ceiling = new THREE.Mesh(new THREE.PlaneGeometry(ROOM.width, ROOM.depth), ceilingMat);
  ceiling.rotation.x = Math.PI * 0.5;
  ceiling.position.set(0, ROOM.ceilingY, ROOM.backZ + ROOM.depth * 0.5);
  roomGroup.add(ceiling);

  // Skirting baseboards
  const baseboardMat = new THREE.MeshStandardMaterial({ color: 0x2a2421, roughness: 0.65 });
  const backBase = new THREE.Mesh(new THREE.BoxGeometry(ROOM.width, 0.16, 0.04), baseboardMat);
  backBase.position.set(0, ROOM.floorY + 0.08, ROOM.backZ + 0.02);
  roomGroup.add(backBase);

  const leftBase = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.16, ROOM.depth), baseboardMat);
  leftBase.position.set(-ROOM.width * 0.5 + 0.02, ROOM.floorY + 0.08, ROOM.backZ + ROOM.depth * 0.5);
  roomGroup.add(leftBase);

  const rightBase = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.16, ROOM.depth), baseboardMat);
  rightBase.position.set(ROOM.width * 0.5 - 0.02, ROOM.floorY + 0.08, ROOM.backZ + ROOM.depth * 0.5);
  roomGroup.add(rightBase);

  // Ceiling track-lighting rail (z = 1.85) with 3 dark metallic spotlight fixtures + warm bulbs
  const railMat = new THREE.MeshStandardMaterial({ color: 0x1c1d22, roughness: 0.35, metalness: 0.8 });
  const rail = new THREE.Mesh(new THREE.BoxGeometry(4.2, 0.05, 0.07), railMat);
  rail.position.set(0, ROOM.ceilingY - 0.06, 1.85);
  roomGroup.add(rail);

  const bulbMat = new THREE.MeshBasicMaterial({ color: 0xffe6ba });
  const spotCanGeo = new THREE.CylinderGeometry(0.065, 0.08, 0.22, 16);
  const bulbGeo = new THREE.SphereGeometry(0.045, 12, 12);
  for (const sx of [-1.45, 0, 1.45]) {
    const can = new THREE.Mesh(spotCanGeo, railMat);
    can.position.set(sx, ROOM.ceilingY - 0.18, 1.85);
    can.rotation.x = 0.52;
    roomGroup.add(can);

    const bulb = new THREE.Mesh(bulbGeo, bulbMat);
    bulb.position.set(sx, ROOM.ceilingY - 0.25, 1.79);
    roomGroup.add(bulb);
  }

  // Museum Shadow-Box Frame mounted flush on back wall
  const frameGroup = new THREE.Group();
  frameGroup.position.set(0, CANVAS_CENTER_Y, ROOM.backZ + 0.06);
  scene.add(frameGroup);

  // Transparent so the frame can fade away while the picture is hidden (no hard lines behind the layers).
  const outerWoodMat = new THREE.MeshStandardMaterial({ color: 0x231914, roughness: 0.45, metalness: 0.1, transparent: true });
  // Matte inner lip: no bright edge line catching the lights around the picture.
  const goldTrimMat = new THREE.MeshStandardMaterial({ color: 0x2c2118, roughness: 0.9, metalness: 0, transparent: true });

  const borderT = 0.14;
  const frameDepth = 0.14;
  const topBar = new THREE.Mesh(new THREE.BoxGeometry(CANVAS_W + borderT * 2, borderT, frameDepth), outerWoodMat);
  topBar.position.set(0, CANVAS_H * 0.5 + borderT * 0.5, 0);
  topBar.castShadow = true;
  frameGroup.add(topBar);

  const botBar = new THREE.Mesh(new THREE.BoxGeometry(CANVAS_W + borderT * 2, borderT, frameDepth), outerWoodMat);
  botBar.position.set(0, -CANVAS_H * 0.5 - borderT * 0.5, 0);
  botBar.castShadow = true;
  frameGroup.add(botBar);

  const leftBar = new THREE.Mesh(new THREE.BoxGeometry(borderT, CANVAS_H, frameDepth), outerWoodMat);
  leftBar.position.set(-CANVAS_W * 0.5 - borderT * 0.5, 0, 0);
  leftBar.castShadow = true;
  frameGroup.add(leftBar);

  const rightBar = new THREE.Mesh(new THREE.BoxGeometry(borderT, CANVAS_H, frameDepth), outerWoodMat);
  rightBar.position.set(CANVAS_W * 0.5 + borderT * 0.5, 0, 0);
  rightBar.castShadow = true;
  frameGroup.add(rightBar);

  // Warm gold inner lip trim
  const lipT = 0.028;
  const lipTop = new THREE.Mesh(new THREE.BoxGeometry(CANVAS_W + lipT * 2, lipT, frameDepth * 0.75), goldTrimMat);
  lipTop.position.set(0, CANVAS_H * 0.5 + lipT * 0.5, 0.015);
  frameGroup.add(lipTop);
  const lipBot = new THREE.Mesh(new THREE.BoxGeometry(CANVAS_W + lipT * 2, lipT, frameDepth * 0.75), goldTrimMat);
  lipBot.position.set(0, -CANVAS_H * 0.5 - lipT * 0.5, 0.015);
  frameGroup.add(lipBot);
  const lipL = new THREE.Mesh(new THREE.BoxGeometry(lipT, CANVAS_H, frameDepth * 0.75), goldTrimMat);
  lipL.position.set(-CANVAS_W * 0.5 - lipT * 0.5, 0, 0.015);
  frameGroup.add(lipL);
  const lipR = new THREE.Mesh(new THREE.BoxGeometry(lipT, CANVAS_H, frameDepth * 0.75), goldTrimMat);
  lipR.position.set(CANVAS_W * 0.5 + lipT * 0.5, 0, 0.015);
  frameGroup.add(lipR);

  // Small gallery wall placard to the right of the frame
  const placardMat = new THREE.MeshStandardMaterial({ color: 0xf4f0e8, roughness: 0.7 });
  const placard = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.20, 0.015), placardMat);
  placard.position.set(CANVAS_W * 0.5 + 0.42, -0.55, ROOM.backZ + 0.01);
  scene.add(placard);

  // 3. Artwork Canvas + 4-Layer Segmentation
  const artCanvas = document.createElement('canvas');
  artCanvas.width = ART_WIDTH;
  artCanvas.height = ART_HEIGHT;
  drawProceduralArtwork(artCanvas, settings.artworkPreset);
  let analyzed: AnalyzedArtwork = analyzeArtworkCanvas(artCanvas);
  // The picture people see is drawn again at high resolution: the 512×640 canvas above is only for
  // analysis (palette, layers) and looked soft as the final picture on sharp screens.
  const displayCanvas = document.createElement('canvas');
  const maxTextureSide = renderer.capabilities.maxTextureSize || 4096;
  const showArtwork = (img: HTMLImageElement | null) => {
    const tex = analyzed.artTexture;
    let next: HTMLCanvasElement = artCanvas;
    if (img) {
      // Up to 3× (1536×1920) on capable devices, 1.5× on low tier; never larger than the photo itself.
      const natural = Math.max(img.naturalWidth / ART_WIDTH, img.naturalHeight / ART_HEIGHT);
      const k = Math.max(1, Math.min(LOW_TIER ? 1.5 : 3, natural, maxTextureSide / ART_HEIGHT));
      drawImageCoverFit(displayCanvas, img, settings.targetVideo, Math.round(ART_WIDTH * k), Math.round(ART_HEIGHT * k));
      next = displayCanvas;
    }
    // A new size needs a fresh GPU texture; same size just re-uploads.
    const old = tex.image as HTMLCanvasElement | undefined;
    if (old !== next || (old && (old.width !== next.width || old.height !== next.height))) tex.dispose();
    tex.image = next;
    tex.generateMipmaps = true;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.anisotropy = Math.min(LOW_TIER ? 2 : 8, renderer.capabilities.getMaxAnisotropy());
    tex.needsUpdate = true;
  };

  const canvasShaderMat = createCanvasShaderMaterial(linenTex, analyzed.artTexture, analyzed.layerTexture);
  const canvasMesh = new THREE.Mesh(new THREE.PlaneGeometry(CANVAS_W, CANVAS_H), canvasShaderMat);
  canvasMesh.position.set(0, CANVAS_CENTER_Y, 0.002);
  scene.add(canvasMesh);
  const artworkGroup = new THREE.Group();
  artworkGroup.position.y = CANVAS_CENTER_Y;
  frameGroup.position.y = 0;
  canvasMesh.position.y = 0;
  artworkGroup.add(frameGroup, canvasMesh);
  scene.add(artworkGroup);


  // 4. Three Continuous 3D Paint Layers
  // Layer 1: 320 Volumetric Billowing Smoke Plumes (InstancedMesh)
  const smokeGeo = new THREE.PlaneGeometry(1, 1);
  const smokeColorA = new Float32Array(SMOKE_COUNT * 3);
  const smokeColorB = new Float32Array(SMOKE_COUNT * 3);
  const smokeLayerIdx = new Float32Array(SMOKE_COUNT);
  const smokeSeed = new Float32Array(SMOKE_COUNT);
  const smokeScale = new Float32Array(SMOKE_COUNT);
  const smokeOffset = new Float32Array(SMOKE_COUNT * 3);

  const smokeMat = createSmokeShaderMaterial();
  const smokeInst = new THREE.InstancedMesh(smokeGeo, smokeMat, SMOKE_COUNT);
  smokeInst.frustumCulled = false;
  smokeInst.renderOrder = 4;

  const dummy = new THREE.Object3D();
  const seeded = (i: number, salt: number) => {
    const x = Math.sin(i * 12.9898 + salt * 78.233) * 43758.5453;
    return x - Math.floor(x);
  };

  for (let i = 0; i < SMOKE_COUNT; i++) {
    const layer = (i % 4) as 0 | 1 | 2 | 3;
    smokeLayerIdx[i] = layer;
    smokeSeed[i] = seeded(i, 1.1);
    smokeScale[i] = 0.65 + seeded(i, 2.2) * 1.15;

    const anchors = analyzed.layerAnchors[layer];
    const [u, v] = anchors[i % anchors.length]!;
    const startX = (u - 0.5) * CANVAS_W;
    const startY = CANVAS_CENTER_Y + (v - 0.5) * CANVAS_H;
    const startZ = 0.06 + seeded(i, 3.3) * 0.14;

    dummy.position.set(startX, startY, startZ);
    dummy.updateMatrix();
    smokeInst.setMatrixAt(i, dummy.matrix);

    const ang = seeded(i, 4.4) * Math.PI * 2 + seeded(i, 4.9) * 1.3;
    const zDepth = 0.25 + Math.pow(seeded(i, 7.7), 0.85) * 3.15;
    const frontBias = Math.max(0, (zDepth - 0.5) / 2.9);
    const rad = (0.45 + seeded(i, 5.5) * 2.1) * (0.75 + frontBias * 0.95);
    smokeOffset[i * 3] = Math.cos(ang) * rad + (seeded(i, 5.9) - 0.5) * 0.8;
    smokeOffset[i * 3 + 1] = (seeded(i, 6.6) - 0.42) * (1.75 + frontBias * 1.15);
    smokeOffset[i * 3 + 2] = zDepth;
  }
  smokeInst.instanceMatrix.needsUpdate = true;

  smokeGeo.setAttribute('aColorA', new THREE.InstancedBufferAttribute(smokeColorA, 3));
  smokeGeo.setAttribute('aColorB', new THREE.InstancedBufferAttribute(smokeColorB, 3));
  smokeGeo.setAttribute('aLayerIdx', new THREE.InstancedBufferAttribute(smokeLayerIdx, 1));
  smokeGeo.setAttribute('aSeed', new THREE.InstancedBufferAttribute(smokeSeed, 1));
  smokeGeo.setAttribute('aScale', new THREE.InstancedBufferAttribute(smokeScale, 1));
  smokeGeo.setAttribute('aRoomOffset', new THREE.InstancedBufferAttribute(smokeOffset, 3));
  scene.add(smokeInst);

  // Layer 2: 42 Real Wall & Oak Floor Attached Multi-Form Splashes (24 wall + 18 floor)
  const splashGeo = new THREE.PlaneGeometry(1, 1);
  const splashColorA = new Float32Array(SPLASH_COUNT * 3);
  const splashColorB = new Float32Array(SPLASH_COUNT * 3);
  const splashLayerIdx = new Float32Array(SPLASH_COUNT);
  const splashFormId = new Float32Array(SPLASH_COUNT);
  const splashSeed = new Float32Array(SPLASH_COUNT);
  const splashDripCount = new Float32Array(SPLASH_COUNT);

  const splashMat = createSplashShaderMaterial();
  const splashInst = new THREE.InstancedMesh(splashGeo, splashMat, SPLASH_COUNT);
  splashInst.frustumCulled = false;
  splashInst.renderOrder = 2;

  for (let i = 0; i < SPLASH_COUNT; i++) {
    const layer = (i % 4) as 0 | 1 | 2 | 3;
    splashLayerIdx[i] = layer;
    splashFormId[i] = i % 5; // all 5 procedural GLSL splash morphologies
    splashSeed[i] = seeded(i + 500, 1.9);

    if (i < WALL_SPLASH_COUNT) {
      // 24 splashes attached flush to Back, Left, and Right gallery walls
      const wallChoice = i % 3;
      const tier = i % 3; // 0: large (4 drips), 1: medium (2 drips), 2: small (1 drip)
      const size = tier === 0 ? 1.15 : tier === 1 ? 0.78 : 0.48;
      splashDripCount[i] = tier === 0 ? 4 : tier === 1 ? 2 : 1;

      if (wallChoice === 0) {
        // Back wall (left/right of frame)
        const side = i % 2 === 0 ? -1 : 1;
        const wx = side * (1.75 + seeded(i, 8.1) * 2.35);
        const wy = ROOM.floorY + 0.8 + seeded(i, 8.2) * 3.2;
        dummy.position.set(wx, wy, ROOM.backZ + 0.015 + (i % 5) * 0.002);
        dummy.rotation.set(0, 0, (seeded(i, 8.3) - 0.5) * 0.4);
      } else if (wallChoice === 1) {
        // Left wall
        const wz = 0.5 + seeded(i, 8.4) * 4.2;
        const wy = ROOM.floorY + 0.9 + seeded(i, 8.5) * 2.9;
        dummy.position.set(-ROOM.width * 0.5 + 0.015 + (i % 4) * 0.002, wy, wz);
        dummy.rotation.set(0, Math.PI * 0.5, 0);
      } else {
        // Right wall
        const wz = 0.5 + seeded(i, 8.6) * 4.2;
        const wy = ROOM.floorY + 0.9 + seeded(i, 8.7) * 2.9;
        dummy.position.set(ROOM.width * 0.5 - 0.015 - (i % 4) * 0.002, wy, wz);
        dummy.rotation.set(0, -Math.PI * 0.5, 0);
      }
      dummy.scale.set(size, size, 1);
    } else {
      // 18 flat splashes attached directly to Oak Hardwood Floor (rotation.x = -PI/2, zero drips)
      const fi = i - WALL_SPLASH_COUNT;
      splashDripCount[i] = 0;
      const fx = (seeded(fi, 9.1) - 0.5) * 6.8;
      const fz = 0.45 + seeded(fi, 9.2) * 4.2;
      const size = 0.62 + seeded(fi, 9.3) * 0.95;
      dummy.position.set(fx, ROOM.floorY + 0.008 + fi * 0.0008, fz);
      dummy.rotation.set(-Math.PI * 0.5, 0, seeded(fi, 9.4) * Math.PI * 2);
      dummy.scale.set(size, size, 1);
    }

    dummy.updateMatrix();
    splashInst.setMatrixAt(i, dummy.matrix);
  }
  splashInst.instanceMatrix.needsUpdate = true;

  splashGeo.setAttribute('aColorA', new THREE.InstancedBufferAttribute(splashColorA, 3));
  splashGeo.setAttribute('aColorB', new THREE.InstancedBufferAttribute(splashColorB, 3));
  splashGeo.setAttribute('aLayerIdx', new THREE.InstancedBufferAttribute(splashLayerIdx, 1));
  splashGeo.setAttribute('aFormId', new THREE.InstancedBufferAttribute(splashFormId, 1));
  splashGeo.setAttribute('aSeed', new THREE.InstancedBufferAttribute(splashSeed, 1));
  splashGeo.setAttribute('aDripCount', new THREE.InstancedBufferAttribute(splashDripCount, 1));
  scene.add(splashInst);

  // Layer 3: 6,000 Ultra-Fine GPU Surface Splatter Marks (40% floor, 60% walls)
  const splatterPositions = new Float32Array(SPLATTER_COUNT * 3);
  const splatterColors = new Float32Array(SPLATTER_COUNT * 3);
  const splatterLayers = new Float32Array(SPLATTER_COUNT);
  const splatterSizes = new Float32Array(SPLATTER_COUNT);

  const floorSplatterEnd = Math.floor(SPLATTER_COUNT * 0.4);
  for (let i = 0; i < SPLATTER_COUNT; i++) {
    splatterLayers[i] = i % 4;
    splatterSizes[i] = 1.3 + seeded(i, 11.1) * 2.5;
    if (i < floorSplatterEnd) {
      splatterPositions[i * 3] = (seeded(i, 12.1) - 0.5) * 8.2;
      splatterPositions[i * 3 + 1] = ROOM.floorY + 0.005;
      splatterPositions[i * 3 + 2] = 0.2 + seeded(i, 12.2) * 5.2;
    } else {
      const w = i % 3;
      if (w === 0) {
        splatterPositions[i * 3] = (seeded(i, 12.3) - 0.5) * 8.4;
        splatterPositions[i * 3 + 1] = ROOM.floorY + 0.25 + seeded(i, 12.4) * 4.5;
        splatterPositions[i * 3 + 2] = ROOM.backZ + 0.01;
      } else if (w === 1) {
        splatterPositions[i * 3] = -ROOM.width * 0.5 + 0.01;
        splatterPositions[i * 3 + 1] = ROOM.floorY + 0.25 + seeded(i, 12.5) * 4.4;
        splatterPositions[i * 3 + 2] = 0.1 + seeded(i, 12.6) * 5.2;
      } else {
        splatterPositions[i * 3] = ROOM.width * 0.5 - 0.01;
        splatterPositions[i * 3 + 1] = ROOM.floorY + 0.25 + seeded(i, 12.7) * 4.4;
        splatterPositions[i * 3 + 2] = 0.1 + seeded(i, 12.8) * 5.2;
      }
    }
  }

  const splatterGeo = new THREE.BufferGeometry();
  splatterGeo.setAttribute('position', new THREE.BufferAttribute(splatterPositions, 3));
  splatterGeo.setAttribute('aColor', new THREE.BufferAttribute(splatterColors, 3));
  splatterGeo.setAttribute('aLayerIdx', new THREE.BufferAttribute(splatterLayers, 1));
  splatterGeo.setAttribute('aSize', new THREE.BufferAttribute(splatterSizes, 1));
  const splatterMat = createSplatterPointsMaterial();
  const splatterPoints = new THREE.Points(splatterGeo, splatterMat);
  splatterPoints.renderOrder = 3;
  scene.add(splatterPoints);

  // Sync artwork colors + palette richness into all 3D layers
  const tmpA = new THREE.Color();
  const tmpB = new THREE.Color();
  const syncLayerColors = () => {
    const rich = settings.paletteRichness;
    for (let i = 0; i < SMOKE_COUNT; i++) {
      const l = smokeLayerIdx[i] as 0 | 1 | 2 | 3;
      const cols = analyzed.layerColors[l];
      const ca = applyPaletteRichness(cols[i % cols.length]!, rich, tmpA);
      const cb = applyPaletteRichness(cols[(i * 7 + 3) % cols.length]!, rich, tmpB);
      smokeColorA[i * 3] = ca.r;
      smokeColorA[i * 3 + 1] = ca.g;
      smokeColorA[i * 3 + 2] = ca.b;
      smokeColorB[i * 3] = cb.r;
      smokeColorB[i * 3 + 1] = cb.g;
      smokeColorB[i * 3 + 2] = cb.b;
    }
    smokeGeo.attributes.aColorA!.needsUpdate = true;
    smokeGeo.attributes.aColorB!.needsUpdate = true;

    for (let i = 0; i < SPLASH_COUNT; i++) {
      const l = splashLayerIdx[i] as 0 | 1 | 2 | 3;
      const cols = analyzed.layerColors[l];
      const ca = applyPaletteRichness(cols[i % cols.length]!, rich, tmpA);
      const cb = applyPaletteRichness(cols[(i * 5 + 2) % cols.length]!, rich, tmpB);
      splashColorA[i * 3] = ca.r;
      splashColorA[i * 3 + 1] = ca.g;
      splashColorA[i * 3 + 2] = ca.b;
      splashColorB[i * 3] = cb.r;
      splashColorB[i * 3 + 1] = cb.g;
      splashColorB[i * 3 + 2] = cb.b;
    }
    splashGeo.attributes.aColorA!.needsUpdate = true;
    splashGeo.attributes.aColorB!.needsUpdate = true;

    for (let i = 0; i < SPLATTER_COUNT; i++) {
      const l = splatterLayers[i] as 0 | 1 | 2 | 3;
      const cols = analyzed.layerColors[l];
      const c = applyPaletteRichness(cols[i % cols.length]!, rich, tmpA);
      splatterColors[i * 3] = c.r;
      splatterColors[i * 3 + 1] = c.g;
      splatterColors[i * 3 + 2] = c.b;
    }
    splatterGeo.attributes.aColor!.needsUpdate = true;
  };
  syncLayerColors();

  // 5. Marvel-Intro Sequential 3D Depth Queue
  const mediaQueue = new MediaDepthQueue(analyzed.palette, { lowTier: LOW_TIER });
  mediaQueue.setSmokeBlend(settings.smokeEnabled ? settings.smokeBlend : 0);
  mediaQueue.setSpiritEchoes(settings.spiritEchoes);
  mediaQueue.setLightLeaks(settings.lightLeaks);
  // Screen light leak: soft film light round the edges of the screen (one full-screen pass, drawn last).
  const screenLeakMat = createScreenLeakMaterial();
  const screenLeak = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), screenLeakMat);
  screenLeak.frustumCulled = false;
  screenLeak.renderOrder = 100000;
  screenLeak.visible = settings.screenLeak;
  scene.add(screenLeak);
  let leakClock = 0;
  const leakArtPos = new THREE.Vector3();
  mediaQueue.setPlacements(settings.videoPlacements, settings.photoPlacements, settings.textPlacements);
  mediaQueue.setLayerOrder(settings.layerOrder);
  mediaQueue.setFrameScale(settings.frameScale);
  mediaQueue.setFrameSpread(settings.frameSpread);
  mediaQueue.setFrameDepth(settings.frameDepth);
  mediaQueue.setUnmuteVideo(settings.unmuteVideo);
  scene.add(mediaQueue.group, mediaQueue.overlay);

  // Room particles: drift around the room in real depth, gather on the layers, settle into the picture.
  const roomParticles = new RoomParticles(LOW_TIER ? 1800 : 5600);
  scene.add(roomParticles.points);
  const particleFrames: LayerFrame[] = [];
  const particlePalette = Array.from({ length: 6 }, () => new THREE.Color());
  const particleBoxMin = new THREE.Vector3();
  const particleBoxMax = new THREE.Vector3();
  const drawSize = new THREE.Vector2();
  const glPoint = (renderer.getContext().getParameter(renderer.getContext().ALIASED_POINT_SIZE_RANGE) as Float32Array | null)?.[1] ?? 64;
  let particleClock = 0;
  const sound = new AmbientSound();
  sound.setEnabled(settings.effectSound ?? false);
  const soundtrack = new Soundtrack();
  let flightsHeard = -1;
  // Real depth of the picture: a depth map measured once when the project was saved (free on-device
  // model, see finalizeGallery). Without one, the particles guess depth from brightness.
  let depthGeneration = 0;
  let disposed = false;
  const setPictureDepth = (url: string | null) => {
    const generation = ++depthGeneration;
    const old = roomParticles.depthTexture;
    roomParticles.setDepth(null);
    old?.dispose();
    container.dataset.pictureDepth = 'brightness';
    if (!url) return;
    new THREE.TextureLoader().load(url, (tex) => {
      if (generation !== depthGeneration || disposed) { tex.dispose(); return; }
      tex.colorSpace = THREE.NoColorSpace;
      tex.flipY = false; // rows from the top, as the shader reads them
      roomParticles.setDepth(tex);
      container.dataset.pictureDepth = 'model';
    }, undefined, () => { /* keep the brightness guess */ });
  };

  // Timeline & State
  let progress = 0.0;
  let playing = true;
  let holding = false;
  let activeVideoName: string | null = null;
  let roomDimFactor = 1.0;
  let pictureLight = 1.0;
  let camTargetPos: THREE.Vector3 | null = null;
  let camTargetLook: THREE.Vector3 | null = null;
  const focusWallMessage = () => {
    messageFocused = true;
    userDragging = true;
    camTargetPos = null;
    camTargetLook = null;
    const x = settings.messageSide === 'left' ? -2.98 : 2.98;
    const distance = Math.max(4.3, 3.4 / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * camera.aspect));
    controls.maxDistance = Math.max(7.4, distance + 0.1);
    camera.position.set(x, 0.4, distance);
    controls.target.set(x, 0.4, ROOM.backZ);
    controls.update();
  };

  const clampCameraInsideRoom = () => {
    camera.position.x = THREE.MathUtils.clamp(camera.position.x, -ROOM.width * 0.47, ROOM.width * 0.47);
    camera.position.y = THREE.MathUtils.clamp(camera.position.y, ROOM.floorY + 0.35, ROOM.ceilingY - 0.35);
    camera.position.z = THREE.MathUtils.clamp(camera.position.z, ROOM.backZ + 0.55, ROOM.backZ + ROOM.depth - 0.65);
  };

  const applyWallStyle = (style: WallStyle) => {
    const p = WALL_PRESETS[style];
    wallMat.color.setHex(p.color);
    wallMat.roughness = p.roughness;
    const map = p.texture ? wallTexture(p.texture) : plasterTex;
    if (wallMat.map !== map) { wallMat.map = map; wallMat.needsUpdate = true; }
    background.setHex(p.bg);
    if (scene.fog instanceof THREE.Fog) scene.fog.color.setHex(p.bg);
  };

  const computeLayerPresence = (t: number): [number, number, number, number] => {
    // Reversed flow: starts with front camera smoke (canvas veiled at 0),
    // and ends with all smoke sweeping back to reveal the complete scanned image (1,1,1,1) at t >= 0.90!
    if (t >= 0.80) return [1, 1, 1, 1];
    if (t <= 0.56) return [0, 0, 0, 0];

    if (settings.extractionOrder === 'radial-snap') {
      const val = THREE.MathUtils.smoothstep(t, 0.56, 0.78);
      return [val, val, val, val];
    }

    const out: [number, number, number, number] = [0, 0, 0, 0];
    // Painterly Reformation order 0 -> 1 -> 2 -> 3 as final smoke sweeps into the frame
    const reformWindows: Array<[number, number]> = [
      [0.56, 0.65], // Layer 0
      [0.61, 0.70], // Layer 1
      [0.66, 0.75], // Layer 2
      [0.71, 0.80], // Layer 3
    ];

    for (let i = 0; i < 4; i++) {
      const [a, b] = reformWindows[i]!;
      out[i] = THREE.MathUtils.smoothstep(t, a, b);
    }
    return out;
  };

  const getPhaseInfo = (t: number): { index: 0 | 1 | 2 | 3 | 4; label: string } => {
    if (t <= 0.07) return { index: 0, label: 'FRONT SMOKE SURGE' };
    if (t < 0.42) return { index: 1, label: 'SMOKE REVEALING LAYERS' };
    if (t <= 0.56) return { index: 2, label: holding ? 'HOLDING IN ROOM' : 'FRONT-TO-BACK REVEAL' };
    if (t < 0.86) return { index: 3, label: 'SETTLING INTO FRAME' };
    return { index: 4, label: 'SCANNED IMAGE REVEALED' };
  };

  // Gyroscope fallback when the scanned picture is out of view (rotation only).
  let sensorQ: THREE.Quaternion | null = null;
  // galleryCamera = map × phone. `pictureMap` is learnt from the tracked picture (exact for any placement);
  // `sensorMap` is the map in use while the gyroscope alone drives the view (null = not in use).
  let pictureMap: THREE.Quaternion | null = null;
  let sensorMap: THREE.Quaternion | null = null;
  let lastSensorAt = 0;
  const sensorTarget = new THREE.Quaternion();
  const mapSample = new THREE.Quaternion();
  // Steadies the tracked position: firm when the phone is still, quick when it moves.
  const posFilter = new OneEuroVec3(0.55, 0.8);
  const steadyPos = new THREE.Vector3();
  // Poster tracking: while the real picture is in view, the 3D camera copies the real camera,
  // so the canvas sits on the picture and the layers keep true depth around it.
  let liveFeed: HTMLVideoElement | null = null;
  let posterWorld: number[] | null = null;
  let posterDims: [number, number] | null = null;
  let posterProj5: number | undefined;
  let posterAt = 0;
  // A new pose from the tracker (it runs slower than the screen): the filters only learn from new poses,
  // so repeating the same one every frame never looks like a sudden jump and lets noise through.
  let poseSeq = 0;
  let poseSeqSeen = 0;
  let lastPoseFilterAt = 0;
  let poseLock = 0; // 0 -> 1 while the first lock glides in
  let anchorLocked = false; // Camera view: the settled first lock holds until the animation completes
  /** Back to the very start and playing: layers, videos and sound restart; the final picture is hidden again. */
  const restartFromStart = () => {
    progress = 0;
    holding = false;
    anchorLocked = false;
    playing = true;
    mediaQueue.setPlaying(true);
    mediaQueue.restart();
    soundtrack.restart();
    pictureHide = settings.targetVideo ? 0 : 1;
  };
  const posePos = new THREE.Vector3();
  const poseQuat = new THREE.Quaternion();
  const canvasCenterWorld = new THREE.Vector3();
  let liveFov = 0;
  const updateFov = () => {
    let fov = viewFov(camera.aspect);
    if (viewMode === 'camera' && liveFeed) {
      fov = liveFeedFov(container.clientWidth, container.clientHeight, liveFeed.videoWidth, liveFeed.videoHeight, posterProj5) ?? fov;
    }
    if (Math.abs(fov - liveFov) > 0.01) { liveFov = fov; camera.fov = fov; camera.updateProjectionMatrix(); }
  };
  const onOrientation = (e: DeviceOrientationEvent) => {
    if (e.alpha === null || e.beta === null || e.gamma === null) return;
    sensorQ = deviceQuaternion(e.alpha, e.beta, e.gamma, screenAngle(), sensorQ ?? new THREE.Quaternion());
    lastSensorAt = performance.now();
    container.dataset.phoneTilt = tiltDegrees(sensorQ).toFixed(0);
  };
  window.addEventListener('deviceorientation', onOrientation);
  const stopSensing = () => {
    sensorMap = null;
    controls.enabled = true;
    // Keep looking where the phone pointed, so dragging continues without a jump.
    const look = new THREE.Vector3(0, 0, -1).applyQuaternion(camera.quaternion);
    controls.target.copy(camera.position).addScaledVector(look, Math.max(1, camera.position.distanceTo(controls.target)));
    delete container.dataset.motionTracking;
  };

  let lastTime = performance.now();
  const onVisibilityChange = () => {
    lastTime = performance.now();
    mediaQueue.setSuspended(document.hidden);
    sound.suspend(document.hidden);
  };
  document.addEventListener('visibilitychange', onVisibilityChange);
  onVisibilityChange();
  let elapsed = 0;
  let rafId = 0;
  let hudTimer = 0;
  // Adaptive sharpness, by measured time (not a count of slow frames: a phone at 6 fps draws only six
  // frames a second, so a count never reached its threshold and quality never came down).
  let frameMsSum = 0;
  let frameCount = 0;
  let smoothWindows = 0;
  let lastQualityCheck = performance.now();
  /** While loading, the experience is played hidden for a moment to measure this phone (see warmUp). */
  let calibrating: { samples: number[] } | null = null;
  const minPixelRatio = LOW_TIER ? 0.75 : 1;
  const setRenderRatio = (ratio: number) => {
    const next = Math.round(THREE.MathUtils.clamp(ratio, minPixelRatio, maxPixelRatio) * 20) / 20;
    if (Math.abs(next - renderPixelRatio) < 0.05) return;
    renderPixelRatio = next;
    renderer.setPixelRatio(renderPixelRatio);
    renderer.setSize(renderWidth, renderHeight, false);
    container.dataset.pixelRatio = renderPixelRatio.toFixed(2);
  };
  /** The sharpness that should draw a frame in about `targetMs`, from a measured frame time (cost grows with pixels). */
  const ratioFor = (measuredMs: number, targetMs: number) => renderPixelRatio * Math.sqrt(targetMs / Math.max(1, measuredMs));
  /**
   * Part of loading ("Experience it" waits for it): play the busiest moment (layers flying) hidden for a
   * second, measure this phone's real frame time, and start at the sharpness it can hold smoothly.
   * Then everything returns to the very start, so the viewer sees the experience from its first frame.
   */
  const calibrate = async () => {
    if (calibrating || disposed || document.hidden) return;
    const saved = { progress, playing, holding, opacity: renderer.domElement.style.opacity };
    const wait = (ms: number) => new Promise<void>((resolve) => window.setTimeout(resolve, ms));
    try {
      for (let pass = 0; pass < 2; pass++) {
        calibrating = { samples: [] };
        progress = 0.3; playing = true; holding = false;
        renderer.domElement.style.opacity = '0';
        const started = performance.now();
        // Up to 1.2 s, or 24 frames; the first frames (uploads, first draws) are left out.
        while (performance.now() - started < 1200 && calibrating.samples.length < 26 && !disposed) await wait(50);
        const frames = calibrating.samples.slice(2).filter((ms) => ms < 1000).sort((a, b) => a - b);
        calibrating = null;
        if (frames.length < 3) break;
        const typical = frames[Math.floor(frames.length * 0.6)]!;
        container.dataset.calibratedMs = typical.toFixed(1);
        if (typical <= 18) break;
        setRenderRatio(ratioFor(typical, 16));
        if (renderPixelRatio <= minPixelRatio) break;
      }
    } finally {
      calibrating = null;
      progress = saved.progress; playing = saved.playing; holding = saved.holding;
      renderer.domElement.style.opacity = saved.opacity;
      mediaQueue.restart();
      pictureHide = settings.targetVideo ? 0 : 1;
      frameMsSum = 0; frameCount = 0; lastQualityCheck = performance.now();
      container.dataset.pixelRatio = renderPixelRatio.toFixed(2);
    }
  };
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

  const onResize = () => {
    const w = container.clientWidth || window.innerWidth;
    const h = Math.max(1, container.clientHeight || window.innerHeight);
    renderWidth = w;
    renderHeight = h;
    camera.aspect = w / h;
    liveFov = 0; updateFov();
    camera.updateProjectionMatrix();
    if (messageFocused) focusWallMessage();
    renderer.setPixelRatio(renderPixelRatio);
    renderer.setSize(w, h);
  };
  window.addEventListener('resize', onResize);
  const resizeObserver = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(onResize) : null;
  resizeObserver?.observe(container);

  const animate = (now: number) => {
    rafId = requestAnimationFrame(animate);
    if (document.hidden) { lastTime = now; return; }
    const rawMs = now - lastTime;
    const dt = Math.min(0.05, Math.max(0.001, rawMs / 1000));
    lastTime = now;
    // The animation clock stops on Pause: smoke, echoes, particles and shaders all hold still,
    // while the camera can still be turned to look around the frozen moment.
    if (playing) elapsed += dt;

    // Retune once a second from the average real frame time: too slow steps down straight to the
    // sharpness that fits (no long stutter while it creeps down); a sustained smooth run regains detail slowly.
    if (calibrating) calibrating.samples.push(rawMs);
    else if (rawMs < 1000) { frameMsSum += rawMs; frameCount++; }
    if (now - lastQualityCheck >= 1000) {
      const avg = frameCount ? frameMsSum / frameCount : 0;
      if (frameCount >= 3 && avg > 24) { setRenderRatio(Math.min(renderPixelRatio - 0.1, ratioFor(avg, 17))); smoothWindows = 0; }
      else if (frameCount >= 30 && avg < 15) { if (++smoothWindows >= 3) { setRenderRatio(renderPixelRatio + 0.1); smoothWindows = 0; } }
      else smoothWindows = 0;
      frameMsSum = 0;
      frameCount = 0;
      lastQualityCheck = now;
    }

    // Advance timeline with Manual Hold at t = 0.50 when autoReturn is OFF
    if (playing && !holding) {
      progress += (dt * settings.timelineSpeed) / CYCLE_DURATION;

      // No halfway stop: the animation always plays through (it used to hold at 50% when Loop was off,
      // which looked like a sudden pause until Play was pressed).
      if (progress >= 1.0) {
        // The animation is complete: Camera view may now lock onto a newly found picture.
        anchorLocked = false;
        if (settings.autoReturn) {
          progress -= 1.0;
        } else {
          progress = 1.0;
          playing = false;
        }
      }
    }

    const revealPresence = 1 - THREE.MathUtils.smoothstep(progress, 0.02, 0.22);
    const layerPresence: [number, number, number, number] = settings.targetVideo && progress <= 0.56
      ? [revealPresence, revealPresence, revealPresence, revealPresence]
      : computeLayerPresence(progress);
    const drySheen = progress >= 0.86 && progress <= 0.94 ? Math.sin(((progress - 0.86) / 0.08) * Math.PI) : 0.0;

    // Queue visibility starts right in front camera smoke (0.04) and sweeps back into frame by 0.80
    // The layers bow out a little sooner (by 0.78), so the particle picture and then the real one follow without a wait.
    const queueVis =
      progress < 0.02 || progress > 0.78
        ? 0
        : progress < 0.14
          ? THREE.MathUtils.smoothstep(progress, 0.02, 0.14)
          : progress <= 0.56
            ? 1.0
            : 1.0 - THREE.MathUtils.smoothstep(progress, 0.56, 0.78);

    // Smoke sweeps from camera front (0.0) backward into the wall frame (1.0)
    const sweepBack =
      progress < 0.15
        ? THREE.MathUtils.smoothstep(progress, 0.0, 0.15) * 0.25
        : progress <= 0.56
          ? 0.25 + THREE.MathUtils.smoothstep(progress, 0.15, 0.56) * 0.20
          : 0.45 + THREE.MathUtils.smoothstep(progress, 0.56, 0.90) * 0.55;

    // Automatic Cinema Background Dimming
    // Lights go almost out while layers play, like a cinema, and come back as the picture reforms.
    // Only the 3D room dims while layers play; Camera view keeps the real surroundings and lighting as they are.
    // Hand view: the room's own light level (low by default, like a gallery at night), going almost
    // black while layers play. The picture keeps its spotlight so it still reads in the dark room.
    const hand = viewMode === 'hand' && !objectShown;
    // As the eye sees it: the slider is perceived brightness, so 30% looks dim rather than half lit.
    // The viewer's bulb button: lights on means a comfortably lit room and no dimming while layers play.
    const lightsBase = hand ? Math.pow(lightsOn ? Math.max(settings.roomLights ?? 0.3, 0.8) : (settings.roomLights ?? 0.3), 2.2) : 1;
    const playDim = viewMode === 'hand' && settings.dimRoomDuringVideo && !lightsOn ? THREE.MathUtils.lerp(1.0, 0.05, queueVis) : 1.0;
    const targetDim = lightsBase * playDim;
    // A switch flips quickly (about a third of a second); the dim during layers stays slow and soft.
    const lightRate = lightsSwitchedAt && performance.now() - lightsSwitchedAt < 900 ? 9 : 4.5;
    roomDimFactor = THREE.MathUtils.lerp(roomDimFactor, targetDim, Math.min(1, dt * lightRate));
    pictureLight = THREE.MathUtils.lerp(pictureLight, playDim, Math.min(1, dt * lightRate));

    const wp = WALL_PRESETS[settings.wallStyle];
    hemiLight.intensity = wp.ambient * roomDimFactor;
    keyLight.intensity = 2.05 * roomDimFactor;
    fillLight.intensity = 0.72 * roomDimFactor;
    bulbMat.color.setHex(0xffe6ba).multiplyScalar(Math.max(0.25, roomDimFactor));
    // The picture is lit by its own shader (uRoomDim = pictureLight); the spot only lights the room, so it dims with it.
    spotLight.intensity = 2.4 * roomDimFactor;
    // The image-based light dims too, so the room really goes dark and the eye stays on the layers.
    scene.environmentIntensity = 0.03 + 0.97 * roomDimFactor;
    // The room borrows the colour of the layer flying past, so light and media feel like one scene.
    const roomTint = mediaQueue.getHeroTint();
    spotLight.color.copy(SPOT_BASE).lerp(roomTint.color, roomTint.strength * 0.5);
    hemiLight.color.copy(HEMI_BASE).lerp(roomTint.color, roomTint.strength * 0.35);

    const bgColor = objectShown ? OBJECT_STUDIO_BG.clone() : new THREE.Color(wp.bg).multiplyScalar(roomDimFactor);
    background.copy(bgColor);
    if (scene.fog instanceof THREE.Fog) scene.fog.color.copy(bgColor);

    // Update Canvas Shader
    canvasShaderMat.uniforms.uLayerPresence!.value.set(...layerPresence);
    canvasShaderMat.uniforms.uExtractAmount!.value = settings.extractAmount;
    const targetTexture = settings.targetVideo ? mediaQueue.getTargetVideoTexture() : null;
    container.dataset.targetVideoActive = String(!!targetTexture);
    canvasShaderMat.uniforms.uTargetVideo!.value = targetTexture ?? analyzed.artTexture;
    canvasShaderMat.uniforms.uHasTargetVideo!.value = targetTexture ? 1 : 0;
    const targetVideo = targetTexture?.image as HTMLVideoElement | undefined;
    canvasShaderMat.uniforms.uTargetVideoAspect!.value = targetVideo?.videoHeight ? targetVideo.videoWidth / targetVideo.videoHeight : 1;
    canvasShaderMat.uniforms.uDrySheen!.value = drySheen;
    // Old packs may retain this debug flag; never show a diagnostic map in an experience.
    canvasShaderMat.uniforms.uInspectLayers!.value = 0.0;
    canvasShaderMat.uniforms.uRoomDim!.value = pictureLight;
    // The scanned picture steps aside while the layers play (unless its own clip plays on it),
    // then absorbs them as it returns. Eased, so it never pops.
    // At the end the final picture is first built out of particles. Keep the real
    // artwork hidden until that formation has settled, then let it resolve through it.
    const finalResolve = THREE.MathUtils.smoothstep(progress, FORM_RESOLVE_START, FORM_RESOLVE_END);
    // The final picture is the ending: it stays hidden from the first moment of the experience
    // (no flash of it before the layers) until the particles have formed it.
    const particlePicturePhase = progress < FORM_RESOLVE_END;
    const hideTarget = targetTexture ? 0 : particlePicturePhase
      ? Math.max(queueVis * 0.97, 1 - finalResolve)
      : queueVis * 0.97;
    pictureHide += (hideTarget - pictureHide) * Math.min(1, dt * (hideTarget > pictureHide ? 3 : 1.6));
    canvasShaderMat.uniforms.uHide!.value = pictureHide;
    // A picture leaves an empty dark canvas in the room; an object (or Camera view) leaves nothing.
    canvasShaderMat.uniforms.uHiddenAlpha!.value = viewMode === 'hand' && !objectShown ? 1 : 0;
    canvasShaderMat.uniforms.uAbsorbTint!.value.copy(mediaQueue.getHeroTint().color);
    canvasShaderMat.uniforms.uTime!.value = elapsed;

    // Update Smoke Plumes
    const artworkPlacement = settings.artworkPlacement;
    artworkGroup.position.set(artworkPlacement.x, CANVAS_CENTER_Y + artworkPlacement.y, artworkPlacement.z);
    artworkGroup.rotation.z = THREE.MathUtils.degToRad(artworkPlacement.rotation);
    artworkGroup.scale.set(artworkPlacement.scale * artworkPlacement.width, artworkPlacement.scale * artworkPlacement.height, artworkPlacement.scale);
    artworkGroup.visible = artworkPlacement.visible;
    // Objects are real things: no frame and no gallery room, only the object and its layers.
    const asObject = settings.display === 'object';
    // Camera view shows the real picture in its real surroundings: no 3D frame or mat drawn over them.
    // The frame belongs to the final picture: it fades out while the picture is hidden and back with it.
    const frameOpacity = 1 - THREE.MathUtils.smoothstep(pictureHide, 0.05, 0.6);
    outerWoodMat.opacity = frameOpacity;
    goldTrimMat.opacity = frameOpacity;
    outerWoodMat.depthWrite = goldTrimMat.depthWrite = frameOpacity > 0.98;
    frameGroup.visible = !asObject && viewMode === 'hand' && frameOpacity > 0.01;
    if (asObject !== objectShown) applyRoomVisibility();
    // Camera view: no room smoke floating on the real walls; the layers' own edges and particles carry it.
    smokeInst.visible = settings.smokeEnabled && viewMode === 'hand';
    smokeInst.position.set(settings.smokeX, settings.smokeY, settings.smokeZ);
    const spreadVec = new THREE.Vector4(
      (1 - layerPresence[0]) * settings.roomSpread,
      (1 - layerPresence[1]) * settings.roomSpread,
      (1 - layerPresence[2]) * settings.roomSpread,
      (1 - layerPresence[3]) * settings.roomSpread,
    );
    smokeMat.uniforms.uTime!.value = elapsed;
    // Room smoke steps back while layers fly, so the media stays the subject, and borrows their colour.
    smokeMat.uniforms.uSmokeDensity!.value = settings.smokeDensity * (1 - queueVis * 0.9) * 0.7;
    const heroTint = mediaQueue.getHeroTint();
    smokeMat.uniforms.uMediaTint!.value.copy(heroTint.color);
    smokeMat.uniforms.uMediaTintAmount!.value = heroTint.strength * 0.85;
    smokeMat.uniforms.uSmokeSize!.value = settings.smokeSize;
    smokeMat.uniforms.uSmokeSpread!.value = settings.roomSpread;
    smokeMat.uniforms.uSweepBack!.value = sweepBack;
    smokeMat.uniforms.uExtractAmount!.value = settings.extractAmount;
    smokeMat.uniforms.uLayerSpread!.value.copy(spreadVec);

    // Update Wall & Floor Splashes + Gravity Drips
    const wallStick = new THREE.Vector4(
      1 - layerPresence[0],
      1 - layerPresence[1],
      1 - layerPresence[2],
      1 - layerPresence[3],
    );
    const dripAmt =
      progress < 0.34
        ? 0
        : progress < 0.56
          ? THREE.MathUtils.smoothstep(progress, 0.34, 0.52)
          : 1 - THREE.MathUtils.smoothstep(progress, 0.56, 0.72);

    splashMat.uniforms.uTime!.value = elapsed;
    splashMat.uniforms.uWallStick!.value.copy(wallStick);
    splashMat.uniforms.uDripAmount!.value = dripAmt;
    splashMat.uniforms.uSplashSize!.value = settings.splashSize;
    splashMat.uniforms.uGloss!.value = FINISH_GLOSS[settings.paintFinish];
    splashMat.uniforms.uRoomDim!.value = roomDimFactor;

    // Update 6,000 Surface Splatter Marks
    splatterMat.uniforms.uWallStick!.value.copy(wallStick);
    splatterMat.uniforms.uRoomDim!.value = roomDimFactor;

    // Update Marvel-Intro Video/Photo Depth Queue
    // In Camera view layers keep a comfortable gap in front of the real phone (scaled to how far it is), never in the lens.
    mediaQueue.setNearLimit(viewMode === 'camera' ? cameraNearLimit(camera.position.z - artworkGroup.position.z, settings.frameDepth - 1.5) : Infinity);
    // The videos follow exactly what the button shows: holding halfway counts as paused for them too.
    mediaQueue.update(dt, elapsed, queueVis, settings.targetVideo, playing && !holding);
    if (screenLeak.visible) {
      // Pauses with everything else; slower for people who ask for less motion.
      leakClock += playing && !holding ? dt * (reducedMotion.matches ? 0.35 : 1) : 0;
      const lu = screenLeakMat.uniforms;
      lu.uTime!.value = leakClock + 17;
      // Present all the way through, a little stronger while the layers fly.
      lu.uAmount!.value = 0.385 * (0.45 + 0.55 * queueVis);
    }

    // Room particles: keep drifting (slowly while paused), so looking around always shows depth.
    particleClock += playing ? dt : 0;
    if (viewMode === 'hand') {
      particleBoxMin.set(-ROOM.width * 0.49, ROOM.floorY + 0.05, ROOM.backZ + 0.05);
      particleBoxMax.set(ROOM.width * 0.49, ROOM.ceilingY - 0.05, ROOM.backZ + ROOM.depth - 0.1);
    } else {
      // Around the real picture and out towards the phone, so the air between them is full.
      const a = artworkGroup.position;
      particleBoxMin.set(a.x - 6.0, a.y - 3.6, a.z - 1.6);
      particleBoxMax.set(a.x + 6.0, a.y + 4.2, a.z + Math.max(4.2, camera.position.distanceTo(a) + 2.6));
    }
    roomParticles.setBox(particleBoxMin, particleBoxMax, artworkGroup.position);
    const heroNow = mediaQueue.getHeroTint();
    particlePalette.forEach((c, i) => {
      const sw = analyzed.palette[i % Math.max(1, analyzed.palette.length)];
      if (sw) c.setRGB(sw.r / 255, sw.g / 255, sw.b / 255, THREE.SRGBColorSpace); else c.setRGB(1, 0.78, 0.45);
      // The picture's own palette, made glowing (same hue, lifted brightness). One in three leans a little
      // towards the layer playing now; the gathered ones already wear their layer's colours.
      const m = Math.max(c.r, c.g, c.b);
      if (m > 0.01 && m < 0.6) c.multiplyScalar(0.6 / m);
      if (i % 3 === 2) c.lerp(heroNow.color, heroNow.strength * 0.35);
    });
    roomParticles.setPalette(particlePalette);
    canvasMesh.updateWorldMatrix(true, false);
    roomParticles.setArt(canvasShaderMat.uniforms.uTargetVideo!.value as THREE.Texture | null, canvasMesh.matrixWorld, CANVAS_W, CANVAS_H,
      canvasShaderMat.uniforms.uArtRect!.value as THREE.Vector4);
    renderer.getDrawingBufferSize(drawSize);
    // Final formation: while the layers bow out, the particles build the picture, then it shows through them.
    // After the third layer passes, its cohorts settle into the picture. The final
    // frame becomes a dense particle image before the real image resolves through it.
    const formation = THREE.MathUtils.smoothstep(progress, FORM_START, FORM_FULL) * (1 - THREE.MathUtils.smoothstep(progress, FORM_RESOLVE_END - 0.02, FORM_RESOLVE_END + 0.06));
    roomParticles.setFormation(formation);
    // Sound swells with the layers and the formation, rests when paused or held.
    const audible = playing && !holding && !calibrating;
    sound.setLevel(audible ? Math.max(queueVis, formation * 0.8) : 0, settings.unmuteVideo && mediaQueue.getMode() === 'media');
    soundtrack.sync(audible && !document.hidden, settings.soundVolume ?? 0.8);
    const flights = mediaQueue.flightsStarted;
    if (flightsHeard >= 0 && flights > flightsHeard && queueVis > 0.3 && playing && !calibrating) sound.whoosh(Math.min(1, queueVis));
    flightsHeard = flights;
    // Always some light in the air (Camera view too), fuller while the layers fly and the picture forms.
    const particleAmount = (settings.roomParticles ?? 0.7) * Math.max(viewMode === 'hand' ? 0.5 + 0.5 * queueVis : 0.4 + 0.6 * queueVis, formation)
      * (artworkGroup.visible || viewMode === 'hand' ? 1 : 0);
    roomParticles.update(dt, particleClock, particleAmount, mediaQueue.layerFrames(particleFrames), drawSize.y, Math.min(glPoint, drawSize.y * 0.3));

    // Camera presets & Cinematic Auto-Camera
    // Hand view: a few seconds after the viewer lets go, the view glides softly back to the picture
    // (never a jump: the return speeds ramp up from zero). Grabbing again stops it at once.
    if (viewMode === 'hand' && userDragging && !messageFocused && dragEndAt && now - dragEndAt > 3000) {
      userDragging = false;
      dragEndAt = 0;
      returnBlend = 0;
    }
    if (!userDragging && returnBlend < 1) returnBlend = Math.min(1, returnBlend + dt / 2.5);
    const returnEase = returnBlend * returnBlend * (3 - 2 * returnBlend);
    if (camTargetPos && camTargetLook) {
      // Preset and Replay moves ease in and out instead of rushing.
      camera.position.lerp(camTargetPos, 1 - Math.exp(-dt * 2.6));
      controls.target.lerp(camTargetLook, 1 - Math.exp(-dt * 2.6));
      if (camera.position.distanceTo(camTargetPos) < 0.03) {
        camTargetPos = null;
        camTargetLook = null;
      }
    } else if (viewMode === 'hand' && settings.cinematicCamera && !userDragging && playing && !holding && !reducedMotion.matches) {
      // Paused or holding: the automatic orbit stops, so the viewer can look around freely.
      const orbitT = elapsed * 0.22;
      const desiredX = Math.sin(orbitT) * 1.45;
      const desiredY = 0.28 + Math.sin(orbitT * 0.7) * 0.22;
      const desiredZ = 4.95 + Math.cos(orbitT * 0.5) * 0.35;
      camera.position.lerp(orbitPos.set(desiredX, desiredY, desiredZ), (1 - Math.exp(-dt * 1.2)) * returnEase);
      controls.target.lerp(orbitLook.set(0, 0.25, 0.55), (1 - Math.exp(-dt * 1.5)) * returnEase);
    } else if (viewMode === 'hand' && !settings.cinematicCamera && !userDragging && returnBlend < 1 && playing && !holding) {
      // No automatic camera: the soft return goes back to the experience's own starting view instead.
      const preset = CAMERA_PRESETS[settings.cameraPreset];
      camera.position.lerp(orbitPos.set(...preset.pos), (1 - Math.exp(-dt * 1.4)) * returnEase);
      controls.target.lerp(orbitLook.set(...preset.target), (1 - Math.exp(-dt * 1.4)) * returnEase);
    }

    // Camera mode, best first:
    // 1. the real picture is in view: copy the real camera pose from the image tracker;
    // 2. it left the view: the phone's gyroscope turns the view from that exact pose;
    // 3. neither: touch drag.
    updateFov();
    let tracked = false;
    // Once the first lock has fully settled, that place is the anchor until the animation completes: the
    // view then follows only the phone's turning (gyroscope) and ignores new tracker readings (no chasing,
    // shaking or jumping mid-animation). When the animation completes, or on Replay, a matched picture can
    // lock it again.
    if (viewMode === 'camera' && !anchorLocked && posterWorld && posterDims && now - posterAt < 450) {
      canvasCenterWorld.copy(artworkGroup.position);
      if (cameraFromPoster(posterWorld, posterDims, canvasCenterWorld, CANVAS_W * artworkGroup.scale.x, posePos, poseQuat)) {
        tracked = true;
        heldPose = true;
        if (poseLock === 0) { posFilter.reset(); lastPoseFilterAt = 0; poseSeqSeen = -1; }
        poseLock = Math.min(1, poseLock + dt / 1.1);
        // Settled: hold this anchor (only with a gyroscope to keep turning with the phone, else keep tracking).
        if (poseLock >= 1 && sensorQ && now - lastSensorAt < 300 && pictureMap && playing && progress < 0.98) anchorLocked = true;
        // Glide in gently over about a second (eased, so finding the picture never feels like a snap), then
        // keep a small continuous smoothing pass. Do not snap to a newly estimated pose after locking: that
        // is the visible shake on a still phone.
        const lockEase = poseLock * poseLock * (3 - 2 * poseLock);
        const follow = 1 - Math.exp(-dt * THREE.MathUtils.lerp(2, 14, lockEase));
        if (poseSeq !== poseSeqSeen) {
          const poseDt = lastPoseFilterAt ? Math.min(0.2, Math.max(0.008, (now - lastPoseFilterAt) / 1000)) : 1 / 30;
          posFilter.filter(posePos, poseDt, steadyPos);
          poseSeqSeen = poseSeq;
          lastPoseFilterAt = now;
        }
        // Adaptive follow: tiny differences (tracker noise on a still phone) are followed slowly and calmly,
        // real moves quickly. Measured relative to the distance to the picture, so it works near and far.
        const viewDist = Math.max(0.3, camera.position.distanceTo(canvasCenterWorld));
        const posErr = camera.position.distanceTo(steadyPos) / viewDist;
        const posRate = poseLock < 1 ? THREE.MathUtils.lerp(2, 14, lockEase)
          : THREE.MathUtils.lerp(1.4, 13, THREE.MathUtils.smoothstep(posErr, 0.004, 0.05));
        camera.position.lerp(steadyPos, 1 - Math.exp(-dt * posRate));
        if (sensorQ && now - lastSensorAt < 300) {
          // Fuse: the gyroscope gives instant, smooth turns; the picture keeps correcting the link
          // between the phone and the gallery (learnt slowly, so tracker jitter is averaged out).
          poseMap(poseQuat, sensorQ, mapSample);
          if (!pictureMap) pictureMap = mapSample.clone();
          // Learn the link slowly when the sample only differs by tracker noise; faster when it really moved.
          else pictureMap.slerp(mapSample, poseLock < 1 ? 1 - Math.exp(-dt * THREE.MathUtils.lerp(2.5, 8, lockEase))
            : 1 - Math.exp(-dt * THREE.MathUtils.lerp(0.8, 5, THREE.MathUtils.smoothstep(pictureMap.angleTo(mapSample), 0.006, 0.05))));
          sensorTarget.copy(pictureMap).multiply(sensorQ);
          camera.quaternion.slerp(poseLock < 1 ? poseQuat : sensorTarget, follow);
          // Ready to hand over to the gyroscope alone, from this exact link, if the picture leaves the view.
          sensorMap = pictureMap;
        } else {
          // No gyroscope: the same adaptive calm for turning (sub-degree jitter is followed slowly).
          const rotRate = poseLock < 1 ? THREE.MathUtils.lerp(2, 14, lockEase)
            : THREE.MathUtils.lerp(1.4, 12, THREE.MathUtils.smoothstep(camera.quaternion.angleTo(poseQuat), 0.004, 0.05));
          camera.quaternion.slerp(poseQuat, 1 - Math.exp(-dt * rotRate));
        }
        controls.enabled = false;
        container.dataset.motionTracking = 'picture';
      }
    }
    if (!tracked && !anchorLocked) poseLock = 0;
    const sensing = !tracked && viewMode === 'camera' && !!sensorQ && now - lastSensorAt < 1000 && !camTargetPos;
    if (tracked) {
      // The tracker drives the camera.
    } else if (sensing && sensorQ) {
      if (!sensorMap) {
        // After a picture lock, keep its exact link; with no picture yet, follow gravity like a level.
        sensorMap = pictureMap ? pictureMap.clone() : levelMap(camera.quaternion, sensorQ);
        controls.enabled = false;
      }
      // Anchored: held at the picture's settled place for the rest of the animation, turning with the phone.
      container.dataset.motionTracking = anchorLocked ? 'anchored' : 'gyro';
      // Pure rotation, applied in the phone's own frame: the content stays put whatever way the picture lies.
      sensorTarget.copy(sensorMap).multiply(sensorQ);
      camera.quaternion.slerp(sensorTarget, 1 - Math.exp(-dt * 30));
    } else if (viewMode === 'camera' && heldPose) {
      // Hold still where the picture was last seen; dragging takes over without a jump.
      if (!controls.enabled) stopSensing();
      container.dataset.motionTracking = 'held';
    } else {
      if (sensorMap || controls.enabled === false) stopSensing();
      controls.update();
    }
    if (viewMode === 'hand') clampCameraInsideRoom();
    if (screenLeak.visible) {
      // Fixed in the room (set after the camera has moved this frame, so it never swims): the leak is placed
      // by direction round the picture, so turning shows other parts of it, and facing away leaves none.
      const lu = screenLeakMat.uniforms;
      const tanY = Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2);
      (lu.uTan!.value as THREE.Vector2).set(tanY * camera.aspect, tanY);
      camera.updateMatrixWorld();
      (lu.uCamRot!.value as THREE.Matrix3).setFromMatrix4(camera.matrixWorld);
      artworkGroup.getWorldPosition(leakArtPos);
      (lu.uArtDir!.value as THREE.Vector3).copy(leakArtPos).sub(camera.position).normalize();
    }
    renderer.render(scene, camera);

    hudTimer += dt;
    if (hudTimer >= 0.1 && !calibrating) {
      hudTimer = 0;
      container.dataset.pictureHide = pictureHide.toFixed(2);
      container.dataset.cameraPos = camera.position.toArray().map((v) => v.toFixed(2)).join(',');
      container.dataset.cameraFov = camera.fov.toFixed(1);
      container.dataset.progress = progress.toFixed(3);
      const phase = getPhaseInfo(progress);
      onHudUpdate({
        progress,
        playing,
        holding,
        phaseIndex: phase.index,
        phaseLabel: phase.label,
        layerPresence,
        palette: analyzed.palette,
        mediaMode: mediaQueue.getMode(),
        activeVideoName,
        roomDimFactor,
      });
    }
  };

  /**
   * Picture in Hand view: the gallery room. Object in Hand view: no room, only the object on a
   * dark studio backdrop. Camera view: the real surroundings, never a room.
   */
  function applyRoomVisibility() {
    const hand = viewMode === 'hand';
    objectShown = settings.display === 'object';
    const room = hand && !objectShown;
    roomGroup.visible = room;
    // Owner asked to remove the ink around the room for now (2026-12-04); they will describe a new version.
    splashInst.visible = ROOM_INK && room;
    splatterPoints.visible = ROOM_INK && room;
    container.dataset.roomInk = String(ROOM_INK && room);
    placard.visible = room;
    wallMessage.mesh.visible = !objectShown;
    roomDecor.group.visible = !objectShown;
    scene.background = hand ? background : null;
    scene.fog = room ? roomFog : null;
    renderer.setClearAlpha(hand ? 1 : 0);
    container.dataset.roomVisible = String(room);
    container.dataset.display = settings.display;
  }
  applyRoomVisibility();

  rafId = requestAnimationFrame(animate);

  return {
    getMediaMode: () => mediaQueue.getMode(),
    setLiveFeed(video) { liveFeed = video; liveFov = 0; },
    setPosterPose(world, dims, proj5) {
      if (proj5 !== undefined && proj5 !== posterProj5) { posterProj5 = proj5; liveFov = 0; }
      if (!world || !dims) { posterWorld = null; return; }
      posterWorld = world; posterDims = dims; posterAt = performance.now(); poseSeq++;
    },
    setViewMode(mode) {
      viewMode = mode;
      const hand = mode === 'hand';
      applyRoomVisibility();
      container.dataset.viewMode = mode;
      if (sensorMap) stopSensing();
      posterWorld = null; poseLock = 0; heldPose = false; pictureMap = null; anchorLocked = false;
      liveFov = 0; updateFov();
      // Start the live overlay front-on; touch drag remains available in both modes.
      if (!hand) {
        camTargetPos = null; camTargetLook = null;
        camera.position.set(0, 0.25, 4.65); controls.target.set(0, 0.25, 0.35);
        controls.update();
      }
    },
    exportArtwork() {
      return new Promise((resolve, reject) => artCanvas.toBlob((blob) => {
        if (blob) resolve(blob); else reject(new Error('Could not prepare the scan picture.'));
      }, 'image/png'));
    },
    async warmUp(options) {
      await mediaQueue.warmUp(renderer, scene, camera);
      renderer.render(scene, camera);
      await new Promise<void>((resolve) => requestAnimationFrame(() => { resolve(); }));
      if (options?.measure) await calibrate();
    },
    focusWallMessage,
    updateSettings(next) {
      const prevPreset = settings.artworkPreset;
      const prevWall = settings.wallStyle;
      const prevRichness = settings.paletteRichness;
      Object.assign(settings, next);
      if (next.videoPlacements || next.photoPlacements || next.textPlacements) {
        mediaQueue.setPlacements(settings.videoPlacements, settings.photoPlacements, settings.textPlacements);
      }
      if (next.layerOrder) mediaQueue.setLayerOrder(settings.layerOrder);
      if ('roomDecor' in next) {
        const before = settings.roomDecor;
        settings.roomDecor = next.roomDecor ?? [];
        roomDecor.setDecor(settings.roomDecor);
        syncDecorCount();
        // New items (added or copied) and items sent to another wall find a free spot of their own.
        const moved = settings.roomDecor.map((d, i) => (i >= before.length || before[i]!.wall !== d.wall || (!before[i]!.visible && d.visible) ? i : -1)).filter((i) => i >= 0);
        if (moved.length && settings.roomDecor.length >= before.length) window.setTimeout(() => settleDecor(moved), 0);
      }
      if (messageFocused && next.messageSide) focusWallMessage();
      if (['wallMessage', 'messageSide', 'messageInk', 'messageSize', 'wallStyle'].some((key) => key in next)) {
        wallMessage.update(settings);
      }

      if (next.artworkPreset && next.artworkPreset !== prevPreset) {
        drawProceduralArtwork(artCanvas, next.artworkPreset);
        canvasShaderMat.uniforms.uArtRect!.value.set(0, 0, 1, 1);
        analyzed = analyzeArtworkCanvas(artCanvas, analyzed);
        showArtwork(null);
        setPictureDepth(null);
        mediaQueue.setPalette(analyzed.palette);
        syncLayerColors();
      }
      if (next.wallStyle && next.wallStyle !== prevWall) {
        applyWallStyle(next.wallStyle);
      }
      if (next.paletteRichness !== undefined && next.paletteRichness !== prevRichness) {
        syncLayerColors();
      }
      if (next.spiritEchoes !== undefined) mediaQueue.setSpiritEchoes(settings.spiritEchoes);
      if (next.lightLeaks !== undefined) mediaQueue.setLightLeaks(settings.lightLeaks);
      if (next.screenLeak !== undefined) screenLeak.visible = settings.screenLeak;
      if (next.effectSound !== undefined) sound.setEnabled(next.effectSound);
      if (next.smokeBlend !== undefined || next.smokeEnabled !== undefined) {
        mediaQueue.setSmokeBlend(settings.smokeEnabled ? settings.smokeBlend : 0);
      }
      if (next.frameScale !== undefined) {
        mediaQueue.setFrameScale(next.frameScale);
      }
      if (next.frameSpread !== undefined) {
        mediaQueue.setFrameSpread(next.frameSpread);
      }
      if (next.frameDepth !== undefined) {
        mediaQueue.setFrameDepth(next.frameDepth);
      }
      if (next.unmuteVideo !== undefined) {
        mediaQueue.setUnmuteVideo(next.unmuteVideo);
      }
      if (next.autoReturn && holding) {
        holding = false;
        playing = true;
      }
      if (next.cameraPreset && viewMode === 'hand') {
        messageFocused = false;
        controls.maxDistance = 7.4;
        const p = CAMERA_PRESETS[next.cameraPreset];
        camTargetPos = new THREE.Vector3(...p.pos);
        camTargetLook = new THREE.Vector3(...p.target);
        userDragging = false;
      }
    },

    async loadArtworkFromUrl(url: string) {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.crossOrigin = 'anonymous';
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error('Failed to load matched DB artwork'));
        el.src = url;
      });
      canvasShaderMat.uniforms.uArtRect!.value.set(...drawImageCoverFit(artCanvas, img, settings.targetVideo));
      analyzed = analyzeArtworkCanvas(artCanvas, analyzed);
      showArtwork(img);
      mediaQueue.setPalette(analyzed.palette);
      syncLayerColors();
      progress = 0.0;
      holding = false;
      playing = true;
    },

    async loadArtworkImage(file: File) {
      const url = URL.createObjectURL(file);
      try {
        const img = await new Promise<HTMLImageElement>((resolve, reject) => {
          const el = new Image();
          el.onload = () => resolve(el);
          el.onerror = () => reject(new Error('Failed to decode artwork image'));
          el.src = url;
        });
        canvasShaderMat.uniforms.uArtRect!.value.set(...drawImageCoverFit(artCanvas, img, settings.targetVideo));
        analyzed = analyzeArtworkCanvas(artCanvas, analyzed);
        showArtwork(img);
          mediaQueue.setPalette(analyzed.palette);
        syncLayerColors();
        progress = 0.0;
        holding = false;
        playing = true;
      } finally {
        URL.revokeObjectURL(url);
      }
    },

    async loadVideoFile(file: File) {
      activeVideoName = file.name;
      await mediaQueue.setVideoFile(file);
    },

    async setVideoClips(clips: VideoClip[]) {
      activeVideoName = clips.length === 1 ? clips[0]!.name : clips.length > 1 ? `${clips.length} video clips` : null;
      await mediaQueue.setVideoClips(clips);
    },

    setPhotoFrames(frames: PhotoFrame[]) {
      mediaQueue.setPhotoFrames(frames);
    },

    setTexts(texts: GalleryText[]) {
      mediaQueue.setTexts(texts);
    },

    setDecorEditing(handlers) {
      decorEdit = handlers;
      if (!handlers) { endDecorDrag(); decorPointers.clear(); roomDecor.setSelected(null); }
    },

    setDecorSelected(index: number | null) {
      // Only while editing in the creator: the viewer never shows an outline.
      roomDecor.setSelected(decorEdit ? index : null);
    },
    setDecorImages(frames: PhotoFrame[]) {
      roomDecor.setImages(frames.map((frame) => frame.image));
      syncDecorCount();
    },

    useDemoReel() {
      activeVideoName = null;
      mediaQueue.useDemoReel();
    },

    isPlaying() { return playing && !holding; },

    setLightsOn(on: boolean) {
      if (on === lightsOn) return;
      lightsOn = on;
      lightsSwitchedAt = performance.now();
      container.dataset.lightsOn = String(on);
    },
    setPlaying(p: boolean) {
      mediaQueue.setPlaying(p);
      playing = p;
      // Play always moves on: past the halfway hold (the viewer has no Return Paint), or from the start once finished.
      if (p) holding = false;
      // Play after the end starts again from the beginning, exactly like Replay (videos, sound, hidden picture).
      if (p && progress >= 0.99) restartFromStart();
    },

    replay() {
      restartFromStart();
    },

    setSoundtrack(url: string | null) {
      soundtrack.set(url);
    },

    setPictureDepth(url: string | null) {
      setPictureDepth(url);
    },

    seek(p: number) {
      progress = THREE.MathUtils.clamp(p, 0, 1);
      holding = false;
    },

    triggerReturnPaint() {
      holding = false;
      playing = true;
      if (progress < 0.56) progress = 0.56;
    },

    triggerExtractPaint() {
      holding = false;
      playing = true;
      progress = 0.04;
    },

    setCameraPreset(preset: CameraPreset) {
      settings.cameraPreset = preset;
      // Camera view follows the real world; presets only frame the Hand view.
      if (viewMode !== 'hand') return;
      const p = CAMERA_PRESETS[preset];
      camTargetPos = new THREE.Vector3(...p.pos);
      camTargetLook = new THREE.Vector3(...p.target);
      userDragging = false;
    },

    dispose() {
      disposed = true;
      cancelAnimationFrame(rafId);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('deviceorientation', onOrientation);
      window.removeEventListener('resize', onResize);
      resizeObserver?.disconnect();
      controls.removeEventListener('start', onControlsStart);
      controls.removeEventListener('end', onControlsEnd);
      controls.dispose();

      mediaQueue.dispose();
      screenLeak.geometry.dispose();
      screenLeakMat.dispose();
      roomParticles.dispose();
      sound.dispose();
      soundtrack.dispose();
      wallMessage.dispose();
      window.clearTimeout(wheelTimer);
      renderer.domElement.removeEventListener('pointerdown', onDecorPointerDown, { capture: true });
      renderer.domElement.removeEventListener('pointermove', onDecorPointerMove, { capture: true });
      renderer.domElement.removeEventListener('pointerup', onDecorPointerUp, { capture: true });
      renderer.domElement.removeEventListener('pointercancel', onDecorPointerUp, { capture: true });
      renderer.domElement.removeEventListener('wheel', onDecorWheel, { capture: true });
      roomDecor.dispose();
      analyzed.artTexture.dispose();
      analyzed.layerTexture.dispose();

      plasterTex.dispose();
      for (const tex of wallTextures.values()) tex.dispose();
      oakTex.dispose();
      linenTex.dispose();
      envTex.dispose();

      scene.traverse((obj) => {
        if (obj instanceof THREE.Mesh || obj instanceof THREE.Points) {
          obj.geometry.dispose();
          if (Array.isArray(obj.material)) {
            obj.material.forEach((m) => m.dispose());
          } else {
            obj.material.dispose();
          }
        }
      });

      renderer.dispose();
      renderer.domElement.remove();
    },
  };
}
