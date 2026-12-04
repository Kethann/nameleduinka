import { z } from 'zod';
import { gallerySettingsSchema, galleryTextSchema } from './gallerySettings';
import { formatIssues, recipeSchema, type ParseResult } from '../effects/recipe';

/**
 * Content format shared by the scanner, the room and the editor.
 *
 * Units: everything on a poster is measured in poster widths, so a layout
 * keeps its proportions on any print size. The poster is 1 wide, centred on
 * the origin; x right, y up, z towards the viewer (positive = in front).
 */

const num = (min: number, max: number) => z.number().finite().min(min).max(max);

/** Relative path, http(s) URL or blob: URL. Nothing that can run script. */
export const mediaSrc = z
  .string()
  .min(1)
  .max(2048)
  .refine((s) => {
    const scheme = /^([a-zA-Z][a-zA-Z0-9+.-]*):/.exec(s)?.[1]?.toLowerCase();
    return scheme === undefined || scheme === 'http' || scheme === 'https' || scheme === 'blob';
  }, 'Media must be a relative path, an http(s) URL or a blob: URL');

export const MOTION_PRESETS = ['none', 'float', 'drift', 'scale', 'fade', 'flyIn', 'path'] as const;
export type MotionPreset = (typeof MOTION_PRESETS)[number];

/** One point of a hand-drawn motion path: t = 0..1 through the move, x/y offsets in poster widths. */
export const pathPointSchema = z.tuple([num(0, 1), num(-5, 5), num(-5, 5)]);

export const motionSchema = z.object({
  preset: z.enum(MOTION_PRESETS).default('none'),
  /** For preset "path": points drawn by hand, in time order, first point at t = 0. */
  path: z
    .array(pathPointSchema)
    .max(400)
    .optional()
    .refine((p) => !p || p.every((pt, i) => i === 0 || pt[0] >= p[i - 1]![0]), 'path points must be in time order'),
  /** Seconds on the poster video clock. */
  start: num(0, 600).default(0),
  /** One cycle (or the whole move, when not looping), seconds. */
  duration: num(0.1, 60).default(3),
  loop: z.boolean().default(true),
  /** Strength: distance in poster widths, or scale/opacity change. */
  amount: num(0, 2).default(0.05),
});
export type Motion = z.infer<typeof motionSchema>;
export const NO_MOTION: Motion = { preset: 'none', start: 0, duration: 3, loop: true, amount: 0.05 };

export const layerSchema = z.object({
  id: z.string().min(1).max(64),
  kind: z.enum(['image', 'video']),
  src: mediaSrc,
  /** For video: left half colour, right half alpha mask, packed into one MP4. */
  alphaPacked: z.boolean().default(false),
  /** Centre position relative to the poster centre. */
  x: num(-5, 5).default(0),
  y: num(-5, 5).default(0),
  /** Depth: positive is in front of the poster, negative behind it. */
  z: num(-5, 5).default(0),
  /** Width in poster widths. Height follows the media's own shape. */
  width: num(0.01, 10).default(0.5),
  /** Degrees, around the axis pointing at the viewer. */
  rotation: num(-360, 360).default(0),
  opacity: num(0, 1).default(1),
  motion: motionSchema.default(NO_MOTION),
});
export type Layer = z.infer<typeof layerSchema>;

export const roomItemSchema = z.object({
  id: z.string().min(1).max(64),
  kind: z.enum(['image', 'video']),
  src: mediaSrc,
  alphaPacked: z.boolean().default(false),
  /** Degrees around the viewer: 0 = straight ahead when the room opens, positive = to the right. */
  azimuth: num(-180, 180).default(0),
  /** Degrees above (positive) or below the horizon. */
  elevation: num(-80, 80).default(0),
  /** Metres from the viewer. */
  distance: num(0.5, 20).default(3),
  /** Width in metres. */
  width: num(0.1, 20).default(1.5),
  opacity: num(0, 1).default(1),
  /** Video plays with sound. Only the first such item gets sound. */
  sound: z.boolean().default(false),
  motion: motionSchema.default(NO_MOTION),
});
export type RoomItem = z.infer<typeof roomItemSchema>;

export const entranceSchema = z.object({
  style: z.enum(['ink', 'brush', 'none']),
  duration: num(0.6, 4).default(1.8),
  /** Forward lift in poster widths; prepared depth maps add their own relief. */
  lift: num(0, 0.2).default(0.06),
  flow: z.object({
    mode: z.enum(['mixed', 'pour', 'ribbon', 'splash']).default('mixed'),
    size: num(0.4, 1.6).default(1),
    finish: z.enum(['wet', 'satin', 'matte']).optional(),
  }).optional(),
});
export type Entrance = z.infer<typeof entranceSchema>;

export const posterSchema = z.object({
  gallery: z.object({
    settings: gallerySettingsSchema,
    defaultMode: z.enum(['camera', 'hand']).default('camera'),
    /** Legacy field. Every layer type now plays together; 'mixed' is written by new projects. */
    mode: z.enum(['video', 'photos', 'mixed']).default('mixed'),
    clips: z.array(z.object({ src: mediaSrc, name: z.string().max(200) })).default([]),
    photos: z.array(z.object({ src: mediaSrc, name: z.string().max(200) })).default([]),
    texts: z.array(galleryTextSchema).default([]),
    /** Pictures used by the room decoration (frames and borderless cut-outs). */
    decor: z.array(z.object({ src: mediaSrc, name: z.string().max(200) })).default([]),
    /** The creator's own sound track (music or voice), played with the layers. At most one. */
    audio: z.array(z.object({ src: mediaSrc, name: z.string().max(200) })).max(1).default([]),
    /** Depth of the picture (greyscale PNG, white = near), measured once when saving. Particles form the picture with it. */
    depthMap: z.array(z.object({ src: mediaSrc, name: z.string().max(200) })).max(1).default([]),
  }).refine((g) => g.clips.length + g.photos.length + g.texts.length > 0,
    'Add at least one layer: a video, a picture or some text.').optional(),
  id: z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/, 'id: lowercase letters, digits and dashes'),
  title: z.string().min(1).max(120),
  /** The printed poster image (also used for previews). */
  image: mediaSrc,
  /** Height divided by width of the printed poster. */
  aspect: num(0.2, 5),
  /** Required for AR posters and gifts. A gallery may have no video (pictures or text only). */
  video: z.object({
    src: mediaSrc,
    loop: z.boolean().default(true),
    entrance: entranceSchema.optional(),
    /**
     * Where the video sits on the print, in poster widths (centre x/y, width,
     * height). Omitted = the video covers the whole poster. Gift cards use this:
     * the video plays inside the card's frame.
     */
    rect: z
      .object({ x: num(-2, 2), y: num(-5, 5), width: num(0.05, 1), height: num(0.05, 5) })
      .optional(),
  }).optional(),
  /** Gift: not listed with the public posters; opened only through its own link. */
  unlisted: z.boolean().default(false),
  /** Gift card text, kept so the card can be remade. */
  gift: z
    .object({ message: z.string().max(140).default(''), from: z.string().max(60).default('') })
    .optional(),
  /** Optional depth map of the poster (white = near) for real 3D relief. */
  depth: z
    .object({
      src: mediaSrc,
      /** How far the nearest point comes out, in poster widths. */
      amount: num(0, 0.5).default(0.1),
    })
    .optional(),
  layers: z.array(layerSchema).max(12).default([]),
  recipe: recipeSchema.optional(),
  room: z.object({ items: z.array(roomItemSchema).max(24).default([]) }).default({ items: [] }),
}).refine((p) => !!p.video || !!p.gallery, { message: 'Upload the main video.', path: ['video'] });
export type Poster = z.infer<typeof posterSchema>;
/** A poster that plays a main video: every AR poster and gift. */
export type VideoPoster = Poster & { video: NonNullable<Poster['video']> };
export const hasMainVideo = (p: Poster): p is VideoPoster => !!p.video;
/** The AR studio always creates posters with a video slot; galleries may not have one. */
export const studioVideo = (p: Poster): NonNullable<Poster['video']> => p.video ?? { src: '', loop: true };

export const manifestSchema = z
  .object({
    version: z.literal(1),
    /** Compiled MindAR tracking file. Target index i is posters[i]. */
    targets: mediaSrc,
    posters: z.array(posterSchema).min(1).max(500),
  })
  .superRefine((m, ctx) => {
    const ids = new Set<string>();
    m.posters.forEach((p, i) => {
      if (ids.has(p.id)) ctx.addIssue({ code: 'custom', path: ['posters', i, 'id'], message: `duplicate id "${p.id}"` });
      ids.add(p.id);
      const layerIds = new Set<string>();
      p.layers.forEach((l, j) => {
        if (layerIds.has(l.id)) ctx.addIssue({ code: 'custom', path: ['posters', i, 'layers', j, 'id'], message: 'duplicate layer id' });
        layerIds.add(l.id);
      });
    });
  });
export type Manifest = z.infer<typeof manifestSchema>;

export function parseManifest(input: unknown): ParseResult<Manifest> {
  const r = manifestSchema.safeParse(input);
  return r.success ? { ok: true, value: r.data } : { ok: false, errors: formatIssues(r.error) };
}

export function parsePoster(input: unknown): ParseResult<Poster> {
  const r = posterSchema.safeParse(input);
  return r.success ? { ok: true, value: r.data } : { ok: false, errors: formatIssues(r.error) };
}

/** Resolve a manifest-relative media path against the manifest's own URL. */
export function resolveSrc(src: string, baseUrl: string): string {
  if (/^(https?:|blob:)/i.test(src)) return src;
  return new URL(src, baseUrl).toString();
}

/** Return a copy of the manifest with every media path made absolute. */
export function resolveManifest(m: Manifest, baseUrl: string): Manifest {
  const r = (s: string) => resolveSrc(s, baseUrl);
  return {
    ...m,
    targets: r(m.targets),
    posters: m.posters.map((p) => ({
      ...p,
      image: r(p.image),
      gallery: p.gallery ? { ...p.gallery,
        clips: p.gallery.clips.map((m) => ({ ...m, src: r(m.src) })),
        photos: p.gallery.photos.map((m) => ({ ...m, src: r(m.src) })),
        decor: (p.gallery.decor ?? []).map((m) => ({ ...m, src: r(m.src) })),
        audio: (p.gallery.audio ?? []).map((m) => ({ ...m, src: r(m.src) })),
        depthMap: (p.gallery.depthMap ?? []).map((m) => ({ ...m, src: r(m.src) })),
      } : undefined,
      video: p.video ? { ...p.video, src: r(p.video.src) } : undefined,
      depth: p.depth ? { ...p.depth, src: r(p.depth.src) } : undefined,
      layers: p.layers.map((l) => ({ ...l, src: r(l.src) })),
      room: { items: p.room.items.map((it) => ({ ...it, src: r(it.src) })) },
    })),
  };
}
