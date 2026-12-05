import { describe, expect, it } from 'vitest';
import { unzipSync, strFromU8 } from 'fflate';
import { encode } from '@msgpack/msgpack';
import { DEFAULT_VFX_SETTINGS } from '../src/features/liquid-paint-vfx/types';
import { gallerySettingsSchema, DEFAULT_MEDIA_PLACEMENT, mediaPlacementSchema, galleryTextSchema } from '../src/content/gallerySettings';
import { placeMedia } from '../src/content/mediaPlacement';
import { posterSchema, parsePoster, resolveManifest } from '../src/content/schema';
import { buildContentPack } from '../src/content/exportPack';
import { draftProblems, draftsToManifest, referencedPaths, type Draft } from '../src/content/drafts';

const draft = (): Draft => ({
  id: 'gallery-one', updatedAt: 1,
  target: encode({ v: 2, dataList: [{ targetImage: { width: 512, height: 640 }, matchingData: [], trackingData: [] }] }),
  files: { 'gallery-one/picture.png': new Blob(['picture']), 'gallery-one/clip.webm': new Blob(['clip']), 'gallery-one/photo.jpg': new Blob(['photo']) },
  poster: posterSchema.parse({ id: 'gallery-one', title: 'Final gallery', image: 'gallery-one/picture.png', aspect: 1.25,
    video: { src: 'gallery-one/clip.webm' },
    gallery: { settings: { ...DEFAULT_VFX_SETTINGS, wallMessage: 'A saved memory', splashSize: 1.3 }, defaultMode: 'camera', mode: 'photos',
      clips: [{ src: 'gallery-one/clip.webm', name: 'Film' }], photos: [{ src: 'gallery-one/photo.jpg', name: 'Portrait' }] },
  }),
});
describe('finalized gallery content', () => {
  it('accepts the cinematic film-overlay text style and defaults older text to the bold title', () => {
    expect(galleryTextSchema.parse({ id: 't1', text: 'Class of 2026', color: '#ffd9a0', style: 'cinema' }).style).toBe('cinema');
    expect(galleryTextSchema.parse({ id: 't2', text: 'Hi', color: '#ffffff', style: 'neon' }).reveal).toBe('write');
    expect(galleryTextSchema.safeParse({ id: 't3', text: 'Hi', color: '#ffffff', style: 'glitter' }).success).toBe(false);
  });

  it('composes independent media positioning and framing without mutating the source', () => {
    const placement = { ...DEFAULT_MEDIA_PLACEMENT, x: -0.5, y: 0.3, z: 1, scale: 0.5, width: 1.2, height: 0.8, rotation: 90 };
    expect(placeMedia({ x: 1, y: 0.2, z: 2, scale: 2 }, placement)).toEqual({
      x: 0.5, y: 0.5, z: 3, rotation: Math.PI / 2, width: 1.2, height: 0.8, size: 1,
    });
    expect(placement.scale).toBe(0.5);
  });
  it('migrates older settings and bounds media/smoke controls', () => {
    const old = { ...DEFAULT_VFX_SETTINGS };
    for (const key of ['artworkPlacement', 'videoPlacements', 'photoPlacements', 'smokeEnabled', 'smokeX', 'smokeY', 'smokeZ']) delete (old as Record<string, unknown>)[key];
    expect(gallerySettingsSchema.parse(old)).toMatchObject({ artworkPlacement: DEFAULT_MEDIA_PLACEMENT, videoPlacements: [], photoPlacements: [], smokeEnabled: true, smokeX: 0, lightLeaks: true, screenLeak: true });
    expect(mediaPlacementSchema.parse({})).toEqual(DEFAULT_MEDIA_PLACEMENT);
    for (const patch of [{ x: Infinity }, { y: NaN }, { scale: 0 }, { rotation: 181 }, { width: 4 }]) {
      expect(mediaPlacementSchema.safeParse(patch).success).toBe(false);
    }
    expect(gallerySettingsSchema.safeParse({ ...old, smokeZ: 3 }).success).toBe(false);
  });
  it('exports individual media transforms and disabled smoke without losing them', async () => {
    const d = draft();
    d.poster.gallery!.settings.videoPlacements = [{ ...DEFAULT_MEDIA_PLACEMENT, x: 0.4, rotation: 15, visible: false }];
    d.poster.gallery!.settings.photoPlacements = [{ ...DEFAULT_MEDIA_PLACEMENT, y: 0.2, scale: 0.8, width: 1.2 }];
    d.poster.gallery!.settings.smokeEnabled = false;
    const zip = unzipSync(new Uint8Array(await (await buildContentPack([d])).arrayBuffer()));
    const published = JSON.parse(strFromU8(zip['content/manifest.json']!));
    expect(published.posters[0].gallery.settings).toMatchObject(d.poster.gallery!.settings);
  });
  it('validates settings and requires complete media instead of silently dropping invalid content', () => {
    const d = draft();
    expect(draftProblems(d)).toEqual([]);
    expect(referencedPaths(d.poster).has('gallery-one/photo.jpg')).toBe(true);
    delete d.files['gallery-one/photo.jpg'];
    expect(draftProblems(d).join()).toContain('Portrait');
    expect(parsePoster({ ...d.poster, gallery: { ...d.poster.gallery, settings: { ...DEFAULT_VFX_SETTINGS, splashSize: Infinity } } }).ok).toBe(false);
    // Any mix of layers is valid; a gallery with no layer at all is not.
    expect(parsePoster({ ...d.poster, gallery: { ...d.poster.gallery, photos: [] } }).ok).toBe(true);
    expect(parsePoster({ ...d.poster, gallery: { ...d.poster.gallery, photos: [], clips: [], texts: [] } }).ok).toBe(false);
    // Without a video, a gallery needs no main video; an AR poster still does.
    expect(parsePoster({ ...d.poster, video: undefined, gallery: { ...d.poster.gallery, clips: [] } }).ok).toBe(true);
    expect(parsePoster({ ...d.poster, video: undefined, gallery: undefined }).ok).toBe(false);
  });
  it('resolves every gallery asset and keeps locally finalized settings and blob ownership', () => {
    const d = draft();
    const resolved = resolveManifest({ version: 1, targets: 'targets.mind', posters: [d.poster] }, 'https://example.test/content/manifest.json');
    expect(resolved.posters[0]!.gallery!.photos[0]!.src).toBe('https://example.test/content/gallery-one/photo.jpg');
    const pack = draftsToManifest([d])!;
    expect(pack.manifest.posters[0]!.gallery!.settings.wallMessage).toBe('A saved memory');
    expect(pack.manifest.posters[0]!.gallery!.clips[0]!.src).toBe(pack.manifest.posters[0]!.video!.src);
    expect(pack.manifest.posters[0]!.gallery!.photos[0]!.src.startsWith('blob:')).toBe(true);
    pack.release();
  });
  it('exports the full gallery and uses correct gift-relative paths', async () => {
    const d = draft();
    const zip = unzipSync(new Uint8Array(await (await buildContentPack([d])).arrayBuffer()));
    const published = JSON.parse(strFromU8(zip['content/manifest.json']!));
    expect(published.posters[0].gallery.settings.splashSize).toBe(1.3);
    expect(zip['content/gallery-one/photo.jpg']).toBeDefined();
    d.poster.unlisted = true;
    const gift = unzipSync(new Uint8Array(await (await buildContentPack([d])).arrayBuffer()));
    const manifest = JSON.parse(strFromU8(gift['content/gifts/gallery-one/manifest.json']!));
    expect(manifest.posters[0].gallery.photos[0].src).toBe('../../gallery-one/photo.jpg');
  });
});
