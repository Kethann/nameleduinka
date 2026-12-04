import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { prepareGalleryExperience } from '../src/content/prepareGalleryExperience';
import { posterSchema } from '../src/content/schema';
import { DEFAULT_VFX_SETTINGS } from '../src/features/liquid-paint-vfx/types';

class Video extends EventTarget {
  preload = ''; muted = false; playsInline = false; src = '';
  load = vi.fn(); pause = vi.fn(); removeAttribute = vi.fn();
}
const poster = posterSchema.parse({ id: 'saved', title: 'Saved', image: 'picture.png', aspect: 1, video: { src: 'movie.mp4' } });
let video: Video;
beforeEach(() => {
  video = new Video();
  vi.stubGlobal('Image', class { src = ''; decode = vi.fn().mockResolvedValue(undefined); });
  vi.stubGlobal('document', { createElement: () => video });
  vi.stubGlobal('fetch', vi.fn().mockImplementation(async () => ({ ok: true, blob: async () => new Blob(['media']) })));
  vi.spyOn(URL, 'createObjectURL').mockReturnValueOnce('blob:picture').mockReturnValueOnce('blob:movie');
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('gallery experience readiness', () => {
  it('requires additional finalized gallery media, not just a playable first video', async () => {
    const gallery = posterSchema.parse({ ...poster, gallery: {
      settings: DEFAULT_VFX_SETTINGS, defaultMode: 'hand', mode: 'video',
      clips: [{ src: poster.video!.src, name: 'Main' }, { src: 'missing.webm', name: 'Second clip' }], photos: [],
    } });
    vi.mocked(fetch).mockResolvedValueOnce({ ok: true, blob: async () => new Blob(['picture']) } as Response)
      .mockResolvedValueOnce({ ok: true, blob: async () => new Blob(['video']) } as Response)
      .mockResolvedValueOnce({ ok: false, status: 404 } as Response);
    const preparing = prepareGalleryExperience(gallery, new AbortController().signal);
    const failure = expect(preparing).rejects.toThrow('HTTP 404');
    await vi.waitFor(() => expect(video.load).toHaveBeenCalled());
    video.dispatchEvent(new Event('canplay')); await failure;
    expect(URL.revokeObjectURL).toHaveBeenCalledTimes(2);
  });
  it('does not resolve on metadata; waits for a playable frame and releases owned URLs once', async () => {
    let ready = false;
    const preparing = prepareGalleryExperience(poster, new AbortController().signal).then((p) => { ready = true; return p; });
    await vi.waitFor(() => expect(video.load).toHaveBeenCalled());
    video.dispatchEvent(new Event('loadedmetadata'));
    await Promise.resolve(); expect(ready).toBe(false);
    video.dispatchEvent(new Event('canplay'));
    const result = await preparing;
    expect(result.clips[0]!.url).toBe('blob:movie'); expect(ready).toBe(true);
    result.release(); result.release();
    expect(URL.revokeObjectURL).toHaveBeenCalledTimes(2);
    expect(video.removeAttribute).toHaveBeenCalledWith('src');
  });
  it('rejects decode failures and releases downloaded media instead of reporting ready', async () => {
    const preparing = prepareGalleryExperience(poster, new AbortController().signal);
    const failure = expect(preparing).rejects.toThrow('could not be decoded');
    await vi.waitFor(() => expect(video.load).toHaveBeenCalled());
    video.dispatchEvent(new Event('error'));
    await failure;
    expect(URL.revokeObjectURL).toHaveBeenCalledTimes(2);
  });
  it('cancels a pending video decode and cleans up without enabling readiness', async () => {
    const abort = new AbortController();
    const preparing = prepareGalleryExperience(poster, abort.signal);
    const failure = expect(preparing).rejects.toMatchObject({ name: 'AbortError' });
    await vi.waitFor(() => expect(video.load).toHaveBeenCalled());
    abort.abort(); await failure;
    expect(URL.revokeObjectURL).toHaveBeenCalledTimes(2);
  });
  it('prepares a pictures-and-text gallery without any video', async () => {
    const stills = posterSchema.parse({ id: 'stills', title: 'Stills', image: 'picture.png', aspect: 1, gallery: {
      settings: DEFAULT_VFX_SETTINGS, defaultMode: 'hand', photos: [{ src: 'photo.jpg', name: 'Photo' }],
      texts: [{ text: 'Happy birthday' }],
    } });
    expect(stills.video).toBeUndefined();
    const result = await prepareGalleryExperience(stills, new AbortController().signal);
    expect(video.load).not.toHaveBeenCalled();
    expect(result.clips).toEqual([]); expect(result.photos).toHaveLength(1);
    expect(result.texts).toEqual([{ text: 'Happy birthday', style: 'title', reveal: 'write', color: '#ffffff' }]);
    result.release();
  });
  it('rejects missing media and releases the already downloaded picture', async () => {
    vi.mocked(fetch).mockResolvedValueOnce({ ok: true, blob: async () => new Blob(['picture']) } as Response)
      .mockResolvedValueOnce({ ok: false, status: 404 } as Response);
    await expect(prepareGalleryExperience(poster, new AbortController().signal)).rejects.toThrow('HTTP 404');
    expect(URL.revokeObjectURL).toHaveBeenCalledTimes(1);
  });
});
