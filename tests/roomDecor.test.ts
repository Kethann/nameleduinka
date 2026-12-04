import { describe, expect, it } from 'vitest';
import { gallerySettingsSchema, roomDecorSchema } from '../src/content/gallerySettings';
import { compactDecor, DECOR_ROOM, decorPose, newDecor } from '../src/content/roomDecor';
import { DEFAULT_VFX_SETTINGS } from '../src/features/liquid-paint-vfx/types';
import { posterSchema } from '../src/content/schema';
import { posterPaths } from '../src/content/cloudContract';
import { referencedPaths } from '../src/content/drafts';

describe('room decoration', () => {
  it('defaults to no decoration and accepts any number of items', () => {
    expect(gallerySettingsSchema.parse({ ...DEFAULT_VFX_SETTINGS, roomDecor: undefined }).roomDecor).toEqual([]);
    const many = Array.from({ length: 60 }, (_, i) => newDecor(i % 2 ? 'plant' : 'text', []));
    expect(gallerySettingsSchema.parse({ ...DEFAULT_VFX_SETTINGS, roomDecor: many }).roomDecor).toHaveLength(60);
  });

  it('rejects out-of-range placement and unknown kinds', () => {
    expect(roomDecorSchema.safeParse({ kind: 'frame', x: 2 }).success).toBe(false);
    expect(roomDecorSchema.safeParse({ kind: 'sofa' }).success).toBe(false);
    expect(roomDecorSchema.safeParse({ kind: 'text', color: 'red' }).success).toBe(false);
  });

  it('places new items beside the picture, alternating sides, never on the same spot', () => {
    const items = [] as ReturnType<typeof newDecor>[];
    for (let i = 0; i < 6; i++) items.push(newDecor('frame', items, { image: i }));
    const spots = new Set(items.map((d) => `${d.x.toFixed(2)},${d.y.toFixed(2)}`));
    expect(spots.size).toBe(6);
    expect(items[0]!.x).toBeGreaterThan(0.5);
    expect(items[1]!.x).toBeLessThan(-0.5);
    // Clear of the picture (2.6 wide, centred on the back wall).
    for (const d of items) expect(Math.abs(decorPose(d).x)).toBeGreaterThan(1.9);
  });

  it('keeps every pose inside the room and facing into it', () => {
    for (const wall of ['back', 'left', 'right'] as const) {
      for (const x of [-1, 0, 1]) for (const y of [-1, 1]) {
        const p = decorPose({ wall, x, y, kind: 'frame' });
        expect(Math.abs(p.x)).toBeLessThanOrEqual(DECOR_ROOM.width / 2);
        expect(p.z).toBeGreaterThanOrEqual(DECOR_ROOM.backZ);
        expect(p.z).toBeLessThanOrEqual(DECOR_ROOM.backZ + DECOR_ROOM.depth);
        expect(p.y).toBeGreaterThan(DECOR_ROOM.floorY);
        expect(p.y).toBeLessThan(DECOR_ROOM.floorY + DECOR_ROOM.height);
      }
    }
    expect(decorPose({ wall: 'left', x: 0, y: 0, kind: 'frame' }).rotY).toBeCloseTo(Math.PI / 2);
    expect(decorPose({ wall: 'right', x: 0, y: 0, kind: 'frame' }).rotY).toBeCloseTo(-Math.PI / 2);
    // "Right" on a side wall is towards the back of the room for the left wall, towards the front for the right wall.
    expect(decorPose({ wall: 'left', x: 1, y: 0, kind: 'frame' }).z).toBeLessThan(decorPose({ wall: 'left', x: -1, y: 0, kind: 'frame' }).z);
    expect(decorPose({ wall: 'right', x: 1, y: 0, kind: 'frame' }).z).toBeGreaterThan(decorPose({ wall: 'right', x: -1, y: 0, kind: 'frame' }).z);
  });

  it('saves only pictures still in use and re-points items to them', () => {
    const images = ['a', 'b', 'c', 'd'];
    const decor = [
      newDecor('frame', [], { image: 2 }), newDecor('plant', []), newDecor('cutout', [], { image: 0 }),
      newDecor('frame', [], { image: 2 }), newDecor('frame', [], { image: 9 }), newDecor('text', [], { image: 1 }),
    ];
    const out = compactDecor(decor, images);
    expect(out.images).toEqual(['c', 'a']);
    expect(out.decor.map((d) => [d.kind, d.image])).toEqual([['frame', 0], ['plant', undefined], ['cutout', 1], ['frame', 0], ['text', undefined]]);
  });

  it('carries decor pictures through every saved, cloud and gift path', () => {
    const poster = posterSchema.parse({
      id: 'decor-test', title: 'Decor', image: 'decor-test/picture.png', aspect: 1,
      gallery: { settings: { ...DEFAULT_VFX_SETTINGS, roomDecor: [newDecor('frame', [], { image: 0 })] },
        texts: [{ text: 'Hi' }], decor: [{ src: 'decor-test/decor-0.png', name: 'cat.png' }] },
    });
    expect(posterPaths(poster)).toContain('decor-test/decor-0.png');
    expect(referencedPaths(poster).has('decor-test/decor-0.png')).toBe(true);
    // Older projects without decoration still load.
    const old = posterSchema.parse({ id: 'old', title: 'Old', image: 'old/picture.png', aspect: 1, gallery: { settings: DEFAULT_VFX_SETTINGS, texts: [{ text: 'Hi' }] } });
    expect(old.gallery?.decor).toEqual([]);
    expect(old.gallery?.settings.roomDecor).toEqual([]);
  });
});

describe('dragging room decoration', () => {
  it('turns a point on any wall back into the same spot', async () => {
    const { decorFromPoint, nearestWall } = await import('../src/content/roomDecor');
    for (const wall of ['back', 'left', 'right'] as const) {
      for (const [x, y] of [[-0.8, -0.5], [0, 0], [0.7, 0.9]] as const) {
        const p = decorPose({ wall, x, y, kind: 'frame' });
        const back = decorFromPoint(wall, p);
        expect(back.x).toBeCloseTo(x, 2);
        expect(back.y).toBeCloseTo(y, 2);
        expect(nearestWall(p)).toBe(wall);
      }
    }
    // Far outside the wall is clamped to its edge, never off the wall.
    expect(decorFromPoint('back', { x: 99, y: 99, z: 0 })).toEqual({ x: 1, y: 1 });
  });
});

describe('projects saved before room decoration', () => {
  it('still resolve for the public library, scanning and gifts (no decor list stored)', async () => {
    const { resolveManifest } = await import('../src/content/schema');
    const stored = { id: 'old', title: 'Old', image: 'old/picture.png', aspect: 1, layers: [], room: { items: [] },
      gallery: { settings: DEFAULT_VFX_SETTINGS, defaultMode: 'camera', mode: 'mixed', clips: [], photos: [], texts: [{ text: 'Hi', style: 'title', color: '#ffffff' }] } };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const out = resolveManifest({ version: 1, targets: 'target.mind', posters: [stored as any] }, 'https://example.com/m/');
    expect(out.posters[0]!.gallery!.decor).toEqual([]);
  });
});

describe('the creator\'s own sound track', () => {
  it('is saved, published and resolved with the project; old projects have none', async () => {
    const { resolveManifest } = await import('../src/content/schema');
    const { cloudMediaType, cloudPath } = await import('../src/content/cloudContract');
    const poster = posterSchema.parse({ id: 'sound-test', title: 'S', image: 'sound-test/picture.png', aspect: 1,
      gallery: { settings: DEFAULT_VFX_SETTINGS, texts: [{ text: 'Hi', color: '#ffffff' }], audio: [{ src: 'sound-test/sound-0.mp3', name: 'Song.mp3' }] } });
    expect(posterPaths(poster)).toContain('sound-test/sound-0.mp3');
    expect(referencedPaths(poster).has('sound-test/sound-0.mp3')).toBe(true);
    expect(cloudPath('sound-test', 'sound-test/sound-0.mp3')).toBe(true);
    expect(cloudMediaType('a/sound-0.mp3')).toBe('audio/mpeg');
    expect(cloudMediaType('a/sound-0.m4a')).toBe('audio/mp4');
    const out = resolveManifest({ version: 1, targets: 'target.mind', posters: [poster] }, 'https://example.com/m/');
    expect(out.posters[0]!.gallery!.audio[0]!.src).toBe('https://example.com/m/sound-test/sound-0.mp3');
    expect(posterSchema.parse({ ...poster, gallery: { ...poster.gallery, audio: undefined } }).gallery!.audio).toEqual([]);
    expect(posterSchema.safeParse({ ...poster, gallery: { ...poster.gallery, audio: [poster.gallery!.audio[0], poster.gallery!.audio[0]] } }).success).toBe(false);
    expect(gallerySettingsSchema.parse({ ...DEFAULT_VFX_SETTINGS, soundVolume: undefined, roomLights: undefined }).roomLights).toBe(0.3);
  });
});
