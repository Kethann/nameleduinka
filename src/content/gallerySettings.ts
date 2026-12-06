import { z } from 'zod';

const range = (min: number, max: number) => z.number().finite().min(min).max(max);
export const mediaPlacementSchema = z.object({
  x: range(-3, 3).default(0), y: range(-2, 2).default(0),
  /** Depth: negative pushes back into the picture, positive brings the layer out towards the viewer (up to right in front). */
  z: range(-2, 4).default(0),
  scale: range(0.2, 2).default(1), width: range(0.25, 2).default(1), height: range(0.25, 2).default(1),
  rotation: range(-180, 180).default(0), visible: z.boolean().default(true),
  /** How strong this layer's spirit echoes are (0 = none). */
  echo: range(0, 1).default(0.6),
  /** How this layer appears (painted on in dry brush strokes by default): out of smoke, brush strokes, a soft fade, or rising up. */
  entrance: z.enum(['smoke', 'brush', 'fade', 'rise']).default('brush'),
  /** Videos only: the part of the clip that plays, in seconds (end 0 = to the end). It loops within this part. */
  start: z.number().finite().min(0).max(36000).default(0),
  end: z.number().finite().min(0).max(36000).default(0),
});
export const LAYER_ENTRANCES = ['smoke', 'brush', 'fade', 'rise'] as const;
export type LayerEntrance = typeof LAYER_ENTRANCES[number];
export type MediaPlacement = z.infer<typeof mediaPlacementSchema>;
export const DEFAULT_MEDIA_PLACEMENT: MediaPlacement = mediaPlacementSchema.parse({});

/** Things the creator hangs or stands in the room. They stay put around the picture in Camera view too. */
export const ROOM_DECOR_KINDS = ['frame', 'cutout', 'text', 'plant', 'lamp', 'shelf', 'neon'] as const;
export type RoomDecorKind = typeof ROOM_DECOR_KINDS[number];
/** Decor that shows an uploaded picture (stored in `gallery.decor`). */
export const DECOR_WITH_IMAGE: readonly RoomDecorKind[] = ['frame', 'cutout'];
export const ROOM_DECOR_TEXT_LENGTH = 80;
export const roomDecorSchema = z.object({
  kind: z.enum(ROOM_DECOR_KINDS),
  /** Index into the gallery's decor pictures, for a frame or a borderless cut-out. */
  image: z.number().int().min(0).max(9999).optional(),
  text: z.string().max(ROOM_DECOR_TEXT_LENGTH).default(''),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/).default('#f4eadb'),
  /** Frame finish for framed pictures; text style for wall text. */
  frame: z.enum(['black', 'wood', 'walnut', 'gold', 'silver', 'white', 'colour']).default('black'),
  /** Framed pictures: moulding width (0 thin .. 1 wide), the mat round the picture, and how deep the box stands. */
  frameWidth: range(0, 1).default(0.4),
  mat: z.enum(['none', 'white', 'cream', 'black']).default('white'),
  /** Depth of a frame's box or of raised / lit letters (0 shallow .. 1 deep). */
  depth: range(0, 1).default(0.4),
  /** Wall text look: flat paint, raised 3D letters, a neon tube, or a lit sign (raised letters with a glowing face). */
  textStyle: z.enum(['flat', 'raised', 'neon', 'lit']).default('flat'),
  font: z.enum(['serif', 'sans', 'script']).default('serif'),
  wall: z.enum(['back', 'left', 'right']).default('back'),
  /** Across the wall (-1 left edge .. 1 right edge, as you face it) and height (-1 floor .. 1 ceiling). */
  x: range(-1, 1).default(0.6), y: range(-1, 1).default(0.1),
  size: range(0.2, 3).default(1), rotation: range(-180, 180).default(0),
  /** How a picture, PNG or text mixes with the wall: as is, printed into it, as light, or glowing. */
  blend: z.enum(['normal', 'multiply', 'screen', 'glow']).default('normal'),
  opacity: range(0.1, 1).default(1),
  visible: z.boolean().default(true),
});
export const DECOR_BLENDS = ['normal', 'multiply', 'screen', 'glow'] as const;
export type RoomDecor = z.infer<typeof roomDecorSchema>;
export type RoomDecorWall = RoomDecor['wall'];
/** Shared, serializable creator/viewer contract. No DOM or renderer state. */
export const gallerySettingsSchema = z.object({
  targetVideo: z.boolean().default(false),
  /** picture: framed in the gallery room. object: a real object, no frame and no room (Camera, or Hand on a plain backdrop). */
  display: z.enum(['picture', 'object']).default('picture'),
  artworkPlacement: mediaPlacementSchema.default(DEFAULT_MEDIA_PLACEMENT),
  // No layer count limits: as many as the storage holds.
  videoPlacements: z.array(mediaPlacementSchema).default([]),
  photoPlacements: z.array(mediaPlacementSchema).default([]),
  textPlacements: z.array(mediaPlacementSchema).default([]),
  /** Play order of the flying layers, set by dragging in Creator. Missing layers follow in the default order. */
  layerOrder: z.array(z.string().regex(/^(video|photo|text):\d{1,4}$/)).default([]),
  /** Room decoration: framed pictures, borderless cut-outs, wall text and objects. No count limit. */
  roomDecor: z.array(roomDecorSchema).default([]),
  smokeEnabled: z.boolean().default(true),
  /** Glowing particles drifting through the room, gathering on the layers' edges (0 = none). */
  roomParticles: range(0, 1).default(0.7),
  /** The experience's own soft sound: an ambient swell and a whoosh as each layer flies out. */
  effectSound: z.boolean().default(false),
  /** Hand view: how bright the 3D room's lights are (the picture keeps its own spotlight). */
  roomLights: range(0.05, 1).default(0.3),
  /** Volume of the creator's own sound track. */
  soundVolume: range(0, 1).default(0.8),
  /** See-through "spirit" copies stepping out behind each picture/video layer. */
  spiritEchoes: z.boolean().default(true),
  /** Film light leaks on each layer: soft see-through edges lit by drifting colours (its own per layer). */
  lightLeaks: z.boolean().default(true),
  /** Soft film light drifting round the edges of the screen, in the colours of the layer in front. */
  screenLeak: z.boolean().default(true),
  smokeX: range(-3, 3).default(0), smokeY: range(-2, 2).default(0), smokeZ: range(-2, 2).default(0),
  wallMessage: z.string().max(180),
  messageSide: z.enum(['left', 'right']),
  messageInk: z.enum(['auto', 'red', 'blue']),
  messageSize: range(0.4, 3),
  artworkPreset: z.enum(['portrait', 'crimson', 'floral']),
  wallStyle: z.enum(['plaster', 'concrete', 'dark-museum', 'brick', 'wood', 'grid']),
  paintFinish: z.enum(['wet-acrylic', 'oil-impasto', 'gouache']),
  extractionOrder: z.enum(['painterly', 'radial-snap']),
  cameraPreset: z.enum(['hero', 'side-depth', 'wall-splashes', 'front-canvas']),
  extractAmount: range(0.2, 1), splashSize: range(0.55, 1.5),
  smokeDensity: range(0.25, 1.5), smokeSize: range(0.6, 2.2),
  roomSpread: range(0.35, 2), frameScale: range(0.4, 2.2),
  frameSpread: range(0.15, 2),
  /** How far out the layers fly: above 1.5 they come right up to the viewer. */
  frameDepth: range(0.5, 2.5),
  paletteRichness: range(0.75, 1.4), timelineSpeed: range(0.4, 2.2), smokeBlend: range(0, 1),
  dimRoomDuringVideo: z.boolean(), unmuteVideo: z.boolean(), autoReturn: z.boolean(),
  cinematicCamera: z.boolean(), inspectLayers: z.boolean(),
});
export type GallerySettings = z.infer<typeof gallerySettingsSchema>;

/** A text layer that flies through the depth queue like a video or picture. */
export const TEXT_LAYER_LENGTH = 120;
export const galleryTextSchema = z.object({
  text: z.string().trim().min(1).max(TEXT_LAYER_LENGTH),
  style: z.enum(['title', 'typewriter', 'cinema', 'handwritten', 'neon']).default('title'),
  /** How the words appear: written in as if by hand, typed letter by letter, or faded in with the layer. */
  reveal: z.enum(['write', 'type', 'fade']).default('write'),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/).default('#ffffff'),
});
export type GalleryText = z.infer<typeof galleryTextSchema>;
export type GalleryViewMode = 'camera' | 'hand';
