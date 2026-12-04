import { describe, expect, it } from 'vitest';
import { encode } from '@msgpack/msgpack';
import { draftProblems } from '../src/content/drafts';
import { isPhotoDemo, loadPhotoDemo } from '../src/content/photoDemo';

const target = encode({ v: 2, dataList: [{}] });
const fetchDemo: typeof fetch = async (url) => new Response(
  String(url).endsWith('.mind') ? new Uint8Array(target) : new Uint8Array([1, 2, 3]),
);

describe('real photo demo', () => {
  it('makes a complete independent draft with ink and room media', async () => {
    const d = await loadPhotoDemo(new Set(), fetchDemo);
    expect(draftProblems(d)).toEqual([]);
    expect(isPhotoDemo(d)).toBe(true);
    expect(d.poster.video!.entrance?.style).toBe('ink');
    expect(d.poster.room.items).toHaveLength(2);
    expect(d.poster.depth?.amount).toBe(0.045);
    expect(d.files[d.poster.depth!.src]).toBeInstanceOf(Blob);
  });
  it('does not replace existing IDs or reuse mutable draft state', async () => {
    const first = await loadPhotoDemo(new Set(), fetchDemo);
    const second = await loadPhotoDemo(new Set(['photo-demo', 'photo-demo-2']), fetchDemo);
    expect(second.id).toBe('photo-demo-3');
    expect(Object.keys(second.files)).toContain('photo-demo-3/motion.mp4');
    second.poster.room.items.length = 0;
    expect(first.poster.room.items).toHaveLength(2);
  });
  it('reports failed downloads without creating a draft', async () => {
    await expect(loadPhotoDemo(new Set(), async () => new Response('', { status: 404 }))).rejects.toThrow('Could not load');
  });
  it('rejects an HTML fallback or empty asset', async () => {
    await expect(loadPhotoDemo(new Set(), async () => new Response('<html/>', { headers: { 'Content-Type': 'text/html' } }))).rejects.toThrow('missing');
    await expect(loadPhotoDemo(new Set(), async () => new Response(''))).rejects.toThrow('missing');
  });
  it('rejects missing recognition targets', async () => {
    await expect(loadPhotoDemo(new Set(), async () => new Response(new Uint8Array(encode({ v: 2, dataList: [] }))))).rejects.toThrow('tracking data');
  });
});
