import { z } from 'zod';

const range = (min: number, max: number) => z.number().finite().min(min).max(max);
export const mediaPlacementSchema = z.object({
  x: range(-3, 3).default(0), y: range(-2, 2).default(0), z: range(-2, 2).default(0),
  scale: range(0.2, 2).default(1), width: range(0.25, 2).default(1), height: range(0.25, 2).default(1),
  rotation: range(-180, 180).default(0), visible: z.boolean().default(true),
});
export type MediaPlacement = z.infer<typeof mediaPlacementSchema>;
export const DEFAULT_MEDIA_PLACEMENT: MediaPlacement = mediaPlacementSchema.parse({});
/** Shared, serializable creator/viewer contract. No DOM or renderer state. */
export const gallerySettingsSchema = z.object({
  targetVideo: z.boolean().default(false),
  artworkPlacement: mediaPlacementSchema.default(DEFAULT_MEDIA_PLACEMENT),
  videoPlacements: z.array(mediaPlacementSchema).max(4).default([]),
  photoPlacements: z.array(mediaPlacementSchema).max(12).default([]),
  smokeEnabled: z.boolean().default(true),
  smokeX: range(-3, 3).default(0), smokeY: range(-2, 2).default(0), smokeZ: range(-2, 2).default(0),
  wallMessage: z.string().max(180),
  messageSide: z.enum(['left', 'right']),
  messageInk: z.enum(['auto', 'red', 'blue']),
  messageSize: range(0.4, 3),
  artworkPreset: z.enum(['portrait', 'crimson', 'floral']),
  wallStyle: z.enum(['plaster', 'concrete', 'dark-museum']),
  paintFinish: z.enum(['wet-acrylic', 'oil-impasto', 'gouache']),
  extractionOrder: z.enum(['painterly', 'radial-snap']),
  cameraPreset: z.enum(['hero', 'side-depth', 'wall-splashes', 'front-canvas']),
  extractAmount: range(0.2, 1), splashSize: range(0.55, 1.5),
  smokeDensity: range(0.25, 1.5), smokeSize: range(0.6, 2.2),
  roomSpread: range(0.35, 2), frameScale: range(0.4, 2.2),
  frameSpread: range(0.15, 2), frameDepth: range(0.5, 1.5),
  paletteRichness: range(0.75, 1.4), timelineSpeed: range(0.4, 2.2), smokeBlend: range(0, 1),
  dimRoomDuringVideo: z.boolean(), unmuteVideo: z.boolean(), autoReturn: z.boolean(),
  cinematicCamera: z.boolean(), inspectLayers: z.boolean(),
});
export type GallerySettings = z.infer<typeof gallerySettingsSchema>;
export type GalleryViewMode = 'camera' | 'hand';
