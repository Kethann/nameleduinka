import { beforeEach, describe, expect, it, vi } from 'vitest';
import { encode } from '@msgpack/msgpack';
import { loadPublished } from '../src/content/loader';
import { draftsToManifest, listDrafts } from '../src/content/drafts';
import { loadScanLibrary } from '../src/content/scanLibrary';
import { countTargets } from '../src/content/targets';
import { posterSchema } from '../src/content/schema';
vi.mock('../src/content/loader', () => ({ loadPublished: vi.fn() }));
vi.mock('../src/content/drafts', () => ({ listDrafts: vi.fn(), draftsToManifest: vi.fn() }));
const pack = (id: string) => {
  const targets = encode({ v: 2, dataList: [{ targetImage: { width: 100, height: 100 }, matchingData: [], trackingData: [] }] });
  return { manifest: { version: 1 as const, targets: 'target.mind', posters: [posterSchema.parse({
    id, title: id, image: 'picture.png', aspect: 1, video: { src: 'video.mp4' },
  })] }, targets: targets.buffer.slice(targets.byteOffset, targets.byteOffset + targets.byteLength) as ArrayBuffer, release: vi.fn() };
};
beforeEach(() => { vi.resetAllMocks(); vi.mocked(listDrafts).mockResolvedValue([]); });
describe('scan library', () => {
  it('uses the finalized local correction rather than the old published version of the same id', async () => {
    const published = pack('same'), local = pack('same');
    local.manifest.posters[0]!.title = 'Corrected gallery';
    vi.mocked(loadPublished).mockResolvedValue(published); vi.mocked(draftsToManifest).mockReturnValue(local);
    const result = await loadScanLibrary();
    expect(result.manifest.posters).toHaveLength(1);
    expect(result.manifest.posters[0]!.title).toBe('Corrected gallery');
    expect(countTargets(new Uint8Array(result.targets))).toBe(1);
    result.release?.();
  });
  it('includes published pictures and ready local drafts with aligned target order', async () => {
    const published = pack('published'), local = pack('local');
    vi.mocked(loadPublished).mockResolvedValue(published); vi.mocked(draftsToManifest).mockReturnValue(local);
    const result = await loadScanLibrary();
    expect(result.manifest.posters.map((p) => p.id)).toEqual(['local', 'published']);
    expect(countTargets(new Uint8Array(result.targets))).toBe(2);
    result.release?.(); expect(local.release).toHaveBeenCalledTimes(1);
  });
  it('can use local drafts when publishing is unavailable', async () => {
    vi.mocked(loadPublished).mockRejectedValue(new Error('Offline')); vi.mocked(draftsToManifest).mockReturnValue(pack('local'));
    expect((await loadScanLibrary()).manifest.posters[0]?.id).toBe('local');
  });
  it('reports an empty library instead of faking a match', async () => {
    vi.mocked(loadPublished).mockRejectedValue(new Error('Missing')); vi.mocked(draftsToManifest).mockReturnValue(null);
    await expect(loadScanLibrary()).rejects.toThrow('No saved pictures');
  });
  it('rejects mismatched manifest/target counts and releases drafts', async () => {
    const local = pack('local'); local.manifest.posters = [];
    vi.mocked(loadPublished).mockRejectedValue(new Error('Missing')); vi.mocked(draftsToManifest).mockReturnValue(local);
    await expect(loadScanLibrary()).rejects.toThrow('do not line up');
    expect(local.release).toHaveBeenCalledTimes(1);
  });
});
