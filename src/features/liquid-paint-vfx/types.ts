import type { GallerySettings, GalleryText } from '../../content/gallerySettings';
import { DEFAULT_MEDIA_PLACEMENT } from '../../content/gallerySettings';

/** A text layer in the creator. `id` is session-only; the saved form is GalleryText. */
export interface TextLayer extends GalleryText { id: string }
export type ArtworkPreset = 'portrait' | 'crimson' | 'floral';
export type WallStyle = 'plaster' | 'concrete' | 'dark-museum' | 'brick' | 'wood' | 'grid';
export type PaintFinish = 'wet-acrylic' | 'oil-impasto' | 'gouache';
export type ExtractionOrder = 'painterly' | 'radial-snap';
export type CameraPreset = 'hero' | 'side-depth' | 'wall-splashes' | 'front-canvas';

export interface PhotoFrame {
  id: string;
  name: string;
  url: string;
  image: HTMLImageElement;
}

export interface VideoClip {
  id: string;
  name: string;
  url: string;
  duration: number;
}

export interface PaletteSwatch {
  hex: string;
  r: number;
  g: number;
  b: number;
}

export interface VfxSettings extends GallerySettings {
  wallMessage: string;
  messageSide: 'left' | 'right';
  messageInk: 'auto' | 'red' | 'blue';
  messageSize: number;
  artworkPreset: ArtworkPreset;
  wallStyle: WallStyle;
  paintFinish: PaintFinish;
  extractionOrder: ExtractionOrder;
  cameraPreset: CameraPreset;
  extractAmount: number; // 0.20 - 1.00 (default 0.65)
  splashSize: number; // 0.55 - 1.50 (default 1.0)
  smokeDensity: number; // 0.25 - 1.50 (default 1.0)
  smokeSize: number; // 0.60 - 2.20 (default 1.35)
  roomSpread: number; // 0.35 - 2.00 (default 1.0)
  frameScale: number; // 0.40 - 2.20 (default 1.0)
  frameSpread: number; // 0.15 - 2.00 (default 1.0)
  frameDepth: number; // 0.50 - 2.50 (default 1.0); above 1.5 layers come right up to the viewer
  paletteRichness: number; // 0.75 - 1.40 (default 1.10)
  timelineSpeed: number; // 0.40 - 2.20 (default 1.0)
  smokeBlend: number; // 0.25 - 1.00 (default 0.78)
  dimRoomDuringVideo: boolean; // default true
  unmuteVideo: boolean; // default false
  autoReturn: boolean; // default false
  cinematicCamera: boolean; // default true
  inspectLayers: boolean; // default false
}

export const DEFAULT_VFX_SETTINGS: VfxSettings = {
  targetVideo: false,
  display: 'picture',
  artworkPlacement: { ...DEFAULT_MEDIA_PLACEMENT },
  videoPlacements: [], photoPlacements: [], textPlacements: [], layerOrder: [], roomDecor: [],
  smokeEnabled: true, roomParticles: 0.7, effectSound: false, soundVolume: 0.8, roomLights: 0.3, spiritEchoes: true, lightLeaks: true, screenLeak: true, smokeX: 0, smokeY: 0, smokeZ: 0,
  wallMessage: '',
  messageSide: 'left',
  messageInk: 'auto',
  messageSize: 1,
  artworkPreset: 'portrait',
  wallStyle: 'plaster',
  paintFinish: 'wet-acrylic',
  extractionOrder: 'painterly',
  cameraPreset: 'hero',
  extractAmount: 0.65,
  splashSize: 1.0,
  smokeDensity: 1.0,
  smokeSize: 1.35,
  roomSpread: 1.0,
  frameScale: 1.0,
  frameSpread: 1.0,
  frameDepth: 1.0,
  paletteRichness: 1.1,
  timelineSpeed: 1.0,
  smokeBlend: 0.78,
  dimRoomDuringVideo: true,
  unmuteVideo: false,
  autoReturn: false,
  cinematicCamera: true,
  inspectLayers: false,
};

/** 'demo' = preview-only placeholder reel (nothing uploaded); 'media' = the creator's own layers. */
export type MediaMode = 'demo' | 'media';

export interface VfxHudState {
  progress: number; // 0..1
  playing: boolean;
  holding: boolean;
  phaseIndex: 0 | 1 | 2 | 3 | 4;
  phaseLabel: string;
  layerPresence: [number, number, number, number];
  palette: PaletteSwatch[];
  mediaMode: MediaMode;
  activeVideoName: string | null;
  roomDimFactor: number;
}
