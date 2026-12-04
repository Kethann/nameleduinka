import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildCloudUpload, listCloudProjects, publishCloudProject } from '../src/content/cloud';
import { cloudPath } from '../src/content/cloudContract';
import { posterSchema } from '../src/content/schema';
import type { Draft } from '../src/content/drafts';
const draft = (): Draft => ({ id: 'test', poster: posterSchema.parse({ id: 'test', title: 'Test', image: 'test/picture.png', aspect: 1, video: { src: 'test/clip.mp4' } }),
  target: new Uint8Array([1]), updatedAt: 1, files: { 'test/picture.png': new Blob(['image']), 'test/clip.mp4': new Blob(['video']) } });
afterEach(() => vi.unstubAllGlobals());
describe('creator cloud client', () => {
  it('only uploads referenced media and the compiled target, not stale files', () => {
    const item = draft(); item.files['test/unused.png'] = new Blob(['old']);
    expect([...buildCloudUpload(item).keys()]).toEqual(['poster', 'target', 'test/picture.png', 'test/clip.mp4']);
  });
  it('rejects missing files, external paths, private gifts and oversized files before making a request', () => {
    const item = draft(); delete item.files['test/clip.mp4'];
    expect(() => buildCloudUpload(item)).toThrow('main video');
    expect(() => buildCloudUpload({ ...draft(), poster: { ...draft().poster, unlisted: true } })).toThrow('public projects');
    for (const path of ['test/../x.png', 'other/x.png', 'test/a/b.png', 'https://x/x.png', 'test/a.svg', 'test/a.html']) {
      const changed = draft(); changed.poster.image = path; changed.files[path] = new Blob(['x']);
      expect(() => buildCloudUpload(changed)).toThrow();
    }
    expect(cloudPath('test', 'test/picture.png')).toBe(true);
    // A 30 MB video is fine now (no small per-file cap); only one upload's 95 MB maximum applies.
    const big = draft(); big.files['test/clip.mp4'] = new Blob([new Uint8Array(30 * 1024 * 1024)]);
    expect(() => buildCloudUpload(big)).not.toThrow();
    const large = draft(); large.files['test/clip.mp4'] = new Blob([new Uint8Array(95 * 1024 * 1024 + 1)]);
    expect(() => buildCloudUpload(large)).toThrow('95 MB');
  });
  it('recognizes an Access redirect and server failures without claiming publication', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 302 })));
    await expect(listCloudProjects()).rejects.toThrow('Sign in');
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ error: 'Conflict' }, { status: 409 })));
    await expect(publishCloudProject(draft(), 'old')).rejects.toThrow('Conflict');
  });
  it('uses a revision precondition to avoid silently overwriting a newer cloud project', async () => {
    const fetcher = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => Response.json({ id: 'test', revision: 'new' })); vi.stubGlobal('fetch', fetcher);
    await publishCloudProject(draft(), 'expected');
    expect(fetcher.mock.calls[0]?.[1]).toMatchObject({ method: 'PUT', headers: { 'If-Match': 'expected' }, redirect: 'manual' });
  });
});
