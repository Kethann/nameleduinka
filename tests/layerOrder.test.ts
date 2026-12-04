import { describe, expect, it } from 'vitest';
import { defaultLayerOrder, layerKey, moveItem, orderedLayers, removeFromOrder } from '../src/content/layerOrder';
import { gallerySettingsSchema } from '../src/content/gallerySettings';
import { DEFAULT_VFX_SETTINGS } from '../src/features/liquid-paint-vfx/types';

const keys = (refs: { kind: string; index: number }[]) => refs.map((r) => `${r.kind}:${r.index}`);

describe('layer play order', () => {
  it('interleaves kinds by default', () => {
    expect(keys(defaultLayerOrder({ video: 2, photo: 1, text: 2 }))).toEqual(['video:0', 'photo:0', 'text:0', 'video:1', 'text:1']);
  });
  it('follows the dragged order and appends new layers', () => {
    const saved = ['text:0', 'photo:0', 'video:1'];
    expect(keys(orderedLayers({ video: 2, photo: 2, text: 1 }, saved)))
      .toEqual(['text:0', 'photo:0', 'video:1', 'video:0', 'photo:1']);
  });
  it('ignores stale, repeated and malformed keys', () => {
    expect(keys(orderedLayers({ video: 1, photo: 0, text: 0 }, ['photo:3', 'video:0', 'video:0', 'nonsense']))).toEqual(['video:0']);
  });
  it('keeps the order valid when a layer is removed', () => {
    const saved = ['photo:2', 'video:0', 'photo:0', 'photo:1'];
    expect(removeFromOrder(saved, 'photo', 1)).toEqual(['photo:1', 'video:0', 'photo:0']);
    expect(removeFromOrder(saved, 'photo')).toEqual(['video:0']);
  });
  it('moves an item without losing any', () => {
    expect(moveItem(['a', 'b', 'c', 'd'], 3, 0)).toEqual(['d', 'a', 'b', 'c']);
    expect(moveItem(['a', 'b', 'c'], 0, 9)).toEqual(['b', 'c', 'a']);
    expect(moveItem(['a', 'b'], 5, 0)).toEqual(['a', 'b']);
    expect(layerKey({ kind: 'text', index: 3 })).toBe('text:3');
  });
  it('is saved with the settings and defaults for older projects', () => {
    const { layerOrder: _drop, textPlacements: _drop2, ...older } = DEFAULT_VFX_SETTINGS;
    const parsed = gallerySettingsSchema.parse(older);
    expect(parsed.layerOrder).toEqual([]);
    expect(parsed.textPlacements).toEqual([]);
    expect(gallerySettingsSchema.safeParse({ ...DEFAULT_VFX_SETTINGS, layerOrder: ['<script>'] }).success).toBe(false);
  });
  it('keeps older projects framed as a picture and accepts only picture or object', () => {
    const { display: _drop, ...older } = DEFAULT_VFX_SETTINGS;
    expect(gallerySettingsSchema.parse(older).display).toBe('picture');
    expect(gallerySettingsSchema.parse({ ...DEFAULT_VFX_SETTINGS, display: 'object' }).display).toBe('object');
    expect(gallerySettingsSchema.safeParse({ ...DEFAULT_VFX_SETTINGS, display: 'statue' }).success).toBe(false);
  });
});
