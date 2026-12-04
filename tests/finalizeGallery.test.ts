import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { encode } from '@msgpack/msgpack';
import { finalizeGallery, type GallerySnapshot } from '../src/content/finalizeGallery';
import { getDraft, listDrafts, saveDraft } from '../src/content/drafts';
import { compileTarget } from '../src/content/targets';
import { prepareGalleryExperience } from '../src/content/prepareGalleryExperience';
import { DEFAULT_VFX_SETTINGS } from '../src/features/liquid-paint-vfx/types';
vi.mock('../src/content/drafts', async (original) => ({ ...await original<object>(), getDraft: vi.fn(), listDrafts: vi.fn(), saveDraft: vi.fn() }));
vi.mock('../src/content/targets', async (original) => ({ ...await original<object>(), compileTarget: vi.fn() }));
vi.mock('../src/content/prepareGalleryExperience', () => ({ prepareGalleryExperience: vi.fn() }));
const snapshot = (): GallerySnapshot => ({
  title: 'Our memory', artwork: new Blob(['print'], { type: 'image/png' }), settings: { ...DEFAULT_VFX_SETTINGS, wallMessage: 'For you' },
  defaultMode: 'hand', clips: [{ url: 'blob:clip', name: 'My film' }], photos: [{ url: 'blob:photo', name: 'Family' }], texts: [],
});
beforeEach(() => {
  vi.resetAllMocks(); vi.mocked(listDrafts).mockResolvedValue([]); vi.mocked(saveDraft).mockResolvedValue();
  vi.mocked(compileTarget).mockResolvedValue({ width: 512, height: 640, data: encode({ v: 2, dataList: [{ targetImage: { width: 512, height: 640 }, matchingData: [], trackingData: [] }] }) });
  vi.mocked(prepareGalleryExperience).mockResolvedValue({ release: vi.fn() } as never);
  vi.stubGlobal('fetch', vi.fn().mockImplementation(async (src) => ({ ok: true, blob: async () => new Blob(['asset'], { type: src === 'blob:clip' ? 'video/webm' : 'image/jpeg' }) })));
});
afterEach(() => { vi.unstubAllGlobals(); });
describe('finalize gallery', () => {
  it('preserves the original target bytes, image type, aspect and on-frame reveal setting', async () => {
    const artwork = new Blob(['original-image-bytes'], { type: 'image/jpeg' });
    const saved = await finalizeGallery({ ...snapshot(), artwork, aspect: 0.75,
      settings: { ...DEFAULT_VFX_SETTINGS, targetVideo: true } }, vi.fn());
    expect(saved.poster.image.endsWith('.jpg')).toBe(true);
    expect(saved.files[saved.poster.image]).toBe(artwork);
    expect(saved.poster.aspect).toBe(0.75);
    expect(saved.poster.gallery!.settings.targetVideo).toBe(true);
    expect(compileTarget).toHaveBeenCalledWith(artwork, expect.any(Function));
  });
  it('saves a validated independent draft with every media file, settings and scan target', async () => {
    const saved = await finalizeGallery(snapshot(), vi.fn());
    expect(saved.poster.gallery!.settings.wallMessage).toBe('For you');
    expect(saved.poster.gallery!.defaultMode).toBe('hand');
    expect(saved.poster.gallery!.clips[0]!.src.endsWith('.webm')).toBe(true);
    expect(saved.poster.gallery!.photos[0]!.src.endsWith('.jpg')).toBe(true);
    expect(Object.keys(saved.files)).toHaveLength(3);
    expect(prepareGalleryExperience).toHaveBeenCalledOnce();
    expect(saveDraft).toHaveBeenCalledWith(saved);
  });
  it('never partially saves failed media or failed compilation', async () => {
    vi.mocked(fetch).mockResolvedValueOnce({ ok: false } as Response);
    await expect(finalizeGallery(snapshot(), vi.fn())).rejects.toThrow('Could not save');
    expect(saveDraft).not.toHaveBeenCalled();
    vi.mocked(compileTarget).mockRejectedValueOnce(new Error('Target failed'));
    await expect(finalizeGallery(snapshot(), vi.fn())).rejects.toThrow('Target failed');
    expect(saveDraft).not.toHaveBeenCalled();
  });
  it('does not replace a finalized experience when media decode fails', async () => {
    const old = await finalizeGallery(snapshot(), vi.fn());
    vi.mocked(getDraft).mockResolvedValue(old); vi.mocked(saveDraft).mockClear();
    vi.mocked(prepareGalleryExperience).mockRejectedValueOnce(new Error('Bad video'));
    await expect(finalizeGallery({ ...snapshot(), id: old.id }, vi.fn())).rejects.toThrow('Bad video');
    expect(saveDraft).not.toHaveBeenCalled();
  });
  it('updates the same saved gallery instead of creating duplicates', async () => {
    const old = await finalizeGallery(snapshot(), vi.fn()); vi.mocked(getDraft).mockResolvedValue(old);
    const updated = await finalizeGallery({ ...snapshot(), id: old.id, title: 'Corrected' }, vi.fn());
    expect(updated.id).toBe(old.id); expect(updated.poster.title).toBe('Corrected');
  });
  it('requires media, has no project count limit, and stops only when the device is out of space', async () => {
    await expect(finalizeGallery({ ...snapshot(), clips: [], photos: [] }, vi.fn())).rejects.toThrow('at least one layer');
    vi.mocked(listDrafts).mockResolvedValue(new Array(40).fill({}));
    await expect(finalizeGallery(snapshot(), vi.fn())).resolves.toBeTruthy(); // the 41st project saves
    vi.mocked(saveDraft).mockClear();
    vi.stubGlobal('navigator', { ...navigator, storage: { estimate: async () => ({ usage: 999, quota: 1000 }) } });
    await expect(finalizeGallery(snapshot(), vi.fn())).rejects.toThrow('out of storage space');
    expect(saveDraft).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });
});
