import { beforeEach, describe, expect, it, vi } from 'vitest';
import { encode } from '@msgpack/msgpack';
import { handle, type Env, type Bucket, type StoredObject } from '../worker';
import { creatorIdentity } from '../worker/access';
import { posterSchema } from '../src/content/schema';

vi.mock('../worker/access', async (original) => ({ ...await original<object>(), creatorIdentity: vi.fn() }));
type Options = Parameters<Bucket['put']>[2];
class MemoryBucket implements Bucket {
  files = new Map<string, { bytes: Uint8Array<ArrayBuffer>; etag: string; type?: string }>();
  serial = 0;
  failMedia = false;
  failIndex = 0;
  loseIndexAcknowledgement = false;
  async get(key: string, options?: { range?: Headers }): Promise<StoredObject | null> {
    const item = this.files.get(key);
    if (!item) return null;
    let bytes = item.bytes;
    let range: { offset: number; length: number } | undefined;
    const match = /^bytes=(\d+)-(\d*)$/.exec(options?.range?.get('Range') ?? '');
    if (match) {
      const start = Number(match[1]), end = Math.min(Number(match[2] || bytes.length - 1), bytes.length - 1);
      if (start >= bytes.length) throw new Error('Invalid range (10039)');
      bytes = bytes.slice(start, end + 1); range = { offset: start, length: bytes.length };
    }
    return { etag: item.etag, httpEtag: `"${item.etag}"`, size: item.bytes.length, body: new Blob([bytes]).stream(),
      range, httpMetadata: { contentType: item.type }, json: async <T>() => JSON.parse(new TextDecoder().decode(item.bytes)) as T,
      arrayBuffer: async () => new Uint8Array(bytes).buffer };
  }
  async put(key: string, value: ArrayBuffer | string | Uint8Array, options?: Options) {
    if (key !== 'catalog.json' && this.failMedia) throw new Error('Storage full');
    if (key === 'catalog.json' && this.failIndex-- > 0) return null;
    const old = this.files.get(key);
    if (options?.onlyIf?.etagMatches && old?.etag !== options.onlyIf.etagMatches) return null;
    if (options?.onlyIf?.etagDoesNotMatch === '*' && old) return null;
    const etag = String(++this.serial);
    const bytes = typeof value === 'string' ? new TextEncoder().encode(value) : new Uint8Array(value);
    this.files.set(key, { bytes: new Uint8Array(bytes), etag, type: options?.httpMetadata?.contentType });
    if (key === 'catalog.json' && this.loseIndexAcknowledgement) throw new Error('Acknowledgement lost');
    return { etag };
  }
  async delete(keys: string[]) { for (const key of keys) this.files.delete(key); }
}
/** A bucket that can also list its files with sizes, like R2. */
class ListingBucket extends MemoryBucket {
  async list(options: { prefix: string; limit: number; cursor?: string }) {
    const all = [...this.files.entries()].filter(([key]) => key.startsWith(options.prefix));
    const start = Number(options.cursor ?? 0);
    const page = all.slice(start, start + options.limit);
    const next = start + page.length;
    return { objects: page.map(([key, v]) => ({ key, uploaded: new Date(), size: v.bytes.length })),
      truncated: next < all.length, cursor: next < all.length ? String(next) : undefined };
  }
}
let env: Env;
let bucket: MemoryBucket;
const origin = 'https://arx.example';
const draftPoster = () => posterSchema.parse({ id: 'my-project', title: 'Our memory', image: 'my-project/picture.png',
  aspect: 1, video: { src: 'my-project/video.mp4' } });
function upload(revision = 'new', change?: (form: FormData) => void) {
  const form = new FormData();
  form.append('poster', JSON.stringify(draftPoster()));
  form.append('target', new Blob([new Uint8Array(encode({ v: 2, dataList: [{ targetImage: { width: 100, height: 100 }, matchingData: [], trackingData: [] }] }))]), 'target.mind');
  form.append('my-project/picture.png', new Blob(['picture'], { type: 'image/png' }), 'picture.png');
  form.append('my-project/video.mp4', new Blob(['video-bytes'], { type: 'video/mp4' }), 'video.mp4');
  change?.(form);
  return new Request(`${origin}/creator/api/projects/my-project`, { method: 'PUT', body: form, headers: { Origin: origin, 'If-Match': revision } });
}
const publicLibrary = () => handle(new Request(`${origin}/api/library`), env);
beforeEach(() => {
  bucket = new MemoryBucket();
  env = { ARX_MEDIA: bucket, ASSETS: { fetch: vi.fn(async () => new Response('app')) }, ACCESS_TEAM_DOMAIN: 'test.cloudflareaccess.com',
    ACCESS_AUD: 'a'.repeat(64), CREATOR_EMAIL: 'owner@example.com' };
  vi.mocked(creatorIdentity).mockResolvedValue('owner@example.com');
});

describe('private R2 publishing', () => {
  it('fails closed without Access configuration and rejects an unauthenticated write', async () => {
    expect((await handle(upload(), { ...env, ACCESS_AUD: undefined })).status).toBe(503);
    vi.mocked(creatorIdentity).mockResolvedValue(null);
    expect((await handle(upload(), env)).status).toBe(401);
    expect(bucket.files.size).toBe(0);
  });
  it('rejects cross-site writes even with an authenticated identity', async () => {
    const request = upload(); request.headers.set('Origin', 'https://other.example');
    expect((await handle(request, env)).status).toBe(403);
    expect(bucket.files.size).toBe(0);
  });
  it('publishes complete files atomically, resolves all media URLs and keeps private keys hidden', async () => {
    const response = await handle(upload(), env);
    expect(response.status).toBe(201);
    const published = await response.json();
    const library = await (await publicLibrary()).json();
    expect(library.projects).toHaveLength(1);
    const project = library.projects[0];
    expect(project.revision).toBe(published.revision);
    expect(project.poster.image).toBe(`${origin}/api/media/my-project/${published.revision}/my-project/picture.png`);
    expect(project.keys).toBeUndefined();
    expect((await handle(new Request(project.poster.image), env)).status).toBe(200);
    expect((await handle(new Request(project.target), env)).status).toBe(200);
    expect((await handle(new Request(`${origin}/api/media/my-project/${published.revision}/catalog.json`), env)).status).toBe(404);
    expect((await handle(new Request(`${origin}/creator/api/projects`), env)).status).toBe(200);
  });
  it('does not publish missing, duplicate or unexpected files, invalid targets, external paths or gifts', async () => {
    const changes: ((f: FormData) => void)[] = [
      (f) => f.delete('my-project/video.mp4'),
      (f) => f.append('my-project/video.mp4', new Blob(['second'])),
      (f) => f.append('extra', 'bad'),
      (f) => f.set('target', new Blob(['bad'])),
      (f) => f.set('poster', JSON.stringify({ ...draftPoster(), image: 'https://external.example/image.png' })),
      (f) => f.set('poster', JSON.stringify({ ...draftPoster(), unlisted: true })),
    ];
    for (const change of changes) expect((await handle(upload('new', change), env)).status).toBeGreaterThanOrEqual(400);
    expect(bucket.files.size).toBe(0);
  });
  it('rejects oversized requests before buffering them', async () => {
    const request = upload(); request.headers.set('Content-Length', String(97 * 1024 * 1024));
    expect((await handle(request, env)).status).toBe(413);
    expect(bucket.files.size).toBe(0);
  });
  it('keeps the old published project when media upload fails and rolls back new files', async () => {
    const first = await (await handle(upload(), env)).json();
    const oldKeys = [...bucket.files.keys()]; bucket.failMedia = true;
    expect((await handle(upload(first.revision), env)).status).toBe(503);
    expect([...bucket.files.keys()]).toEqual(oldKeys);
    expect((await (await publicLibrary()).json()).projects[0].revision).toBe(first.revision);
  });
  it('detects stale revisions and retries catalog compare-and-swap without duplicate projects', async () => {
    bucket.failIndex = 1;
    const first = await (await handle(upload(), env)).json();
    expect((await handle(upload(), env)).status).toBe(409);
    const next = await handle(upload(first.revision), env);
    expect(next.status).toBe(201);
    expect((await (await publicLibrary()).json()).projects).toHaveLength(1);
  });
  it('removes uncommitted media when every catalog write conflicts', async () => {
    bucket.failIndex = 5;
    expect((await handle(upload(), env)).status).toBe(409);
    expect(bucket.files.size).toBe(0);
  });
  it('preserves committed media if the catalog write acknowledgement is lost', async () => {
    bucket.loseIndexAcknowledgement = true;
    expect((await handle(upload(), env)).status).toBe(503);
    const project = (await (await publicLibrary()).json()).projects[0];
    expect(project).toBeDefined();
    expect((await handle(new Request(project.poster.image), env)).status).toBe(200);
    expect((await handle(new Request(project.target), env)).status).toBe(200);
  });
  it('retains one previous revision, then removes the oldest on the next update', async () => {
    const first = await (await handle(upload(), env)).json();
    const oldUrl = (await (await publicLibrary()).json()).projects[0].poster.image;
    const second = await (await handle(upload(first.revision), env)).json();
    expect((await handle(new Request(oldUrl), env)).status).toBe(200);
    expect((await handle(upload(second.revision), env)).status).toBe(201);
    expect((await handle(new Request(oldUrl), env)).status).toBe(404);
    expect(bucket.files.size).toBe(7); // two revisions of three files plus the catalog
  });
  it('supports video byte ranges, HEAD, conditional GET and unsatisfiable ranges', async () => {
    await handle(upload(), env);
    const url = (await (await publicLibrary()).json()).projects[0].poster.video.src;
    const range = await handle(new Request(url, { headers: { Range: 'bytes=2-5' } }), env);
    expect(range.status).toBe(206); expect(await range.text()).toBe('deo-');
    expect(range.headers.get('Content-Range')).toBe('bytes 2-5/11');
    const head = await handle(new Request(url, { method: 'HEAD', headers: { Range: 'bytes=2-5' } }), env);
    expect(head.status).toBe(200); expect(head.headers.get('Content-Length')).toBe('11');
    expect(await head.text()).toBe('');
    expect((await handle(new Request(url, { headers: { 'If-None-Match': head.headers.get('ETag')! } }), env)).status).toBe(304);
    expect((await handle(new Request(url, { headers: { Range: 'bytes=100-' } }), env)).status).toBe(416);
  });
  it('requires the current revision to delete and revokes public media before physical cleanup', async () => {
    const published = await (await handle(upload(), env)).json();
    const url = (await (await publicLibrary()).json()).projects[0].poster.image;
    const remove = (rev: string) => handle(new Request(`${origin}/creator/api/projects/my-project`, {
      method: 'DELETE', headers: { Origin: origin, 'If-Match': rev },
    }), env);
    expect((await remove('wrong')).status).toBe(409);
    expect((await remove(published.revision)).status).toBe(200);
    expect((await (await publicLibrary()).json()).projects).toEqual([]);
    expect((await handle(new Request(url), env)).status).toBe(404);
    expect(bucket.files.size).toBe(1);
  });
  it('serves the static app without involving authentication', async () => {
    expect(await (await handle(new Request(origin), env)).text()).toBe('app');
  });
});

describe('cloud storage meter', () => {
  const storage = () => handle(new Request(`${origin}/creator/api/storage`), env);
  it('measures each project, its kept previous version and leftovers from the stored files', async () => {
    bucket = new ListingBucket(); env = { ...env, ARX_MEDIA: bucket };
    const first = await (await handle(upload(), env)).json();
    let value = await (await storage()).json();
    expect(value.measured).toBe(true);
    expect(value.projectLimit).toBeUndefined(); // no project count limit, only the space
    expect(value.capacity).toBe(10 * 1024 * 1024 * 1024);
    expect(value.projects).toHaveLength(1);
    const files = [...bucket.files.entries()].filter(([k]) => k.startsWith('projects/')).reduce((a, [, v]) => a + v.bytes.length, 0);
    expect(value.projects[0].bytes).toBe(files);
    expect(value.used).toBe(files);
    expect(value.other).toBe(0);
    await handle(upload(first.revision), env);
    value = await (await storage()).json();
    expect(value.projects[0].previousBytes).toBe(files);
    expect(value.used).toBe(value.projects[0].bytes + value.projects[0].previousBytes);
    await bucket.put('projects/my-project/orphan/x.mp4', 'leftover');
    value = await (await storage()).json();
    expect(value.other).toBe(8);
  });
  it('pages through large listings', async () => {
    const listing = new ListingBucket(); env = { ...env, ARX_MEDIA: listing };
    for (let i = 0; i < 2500; i++) listing.files.set(`projects/x/r/${i}.png`, { bytes: new Uint8Array(2), etag: '1' });
    expect((await (await storage()).json()).used).toBe(5000);
  });
  it('is private to the signed-in creator and degrades without listing', async () => {
    expect((await storage()).status).toBe(200);
    expect((await (await storage()).json()).measured).toBe(false);
    vi.mocked(creatorIdentity).mockResolvedValue(null);
    expect((await storage()).status).toBe(401);
  });
});

describe('views count', () => {
  const view = (id: string, body: unknown, from = origin) => handle(new Request(`${origin}/api/views/${id}`, {
    method: 'POST', body: JSON.stringify(body), headers: { Origin: from, 'Content-Type': 'application/json' } }), env);
  const creatorViews = async () => (await (await handle(new Request(`${origin}/creator/api/views`), env)).json()) as { projects: { id: string; views: number; devices: Record<string, number>; systems: Record<string, number> }[] };

  it('counts views of published projects by device and system, for the creator only', async () => {
    expect((await handle(upload(), env)).status).toBe(201);
    expect((await view('my-project', { device: 'phone', system: 'iOS' })).status).toBe(200);
    expect((await view('my-project', { device: 'desktop', system: 'Windows' })).status).toBe(200);
    expect((await view('my-project', { device: 'phone', system: 'Android' })).status).toBe(200);
    const stats = (await creatorViews()).projects.find((p) => p.id === 'my-project')!;
    expect(stats.views).toBe(3);
    expect(stats.devices).toMatchObject({ phone: 2, desktop: 1, tablet: 0 });
    expect(stats.systems).toMatchObject({ iOS: 1, Android: 1, Windows: 1 });
    // Viewers never see the numbers: the public library has no views, and the stats need Access.
    expect(JSON.stringify(await (await publicLibrary()).json())).not.toContain('"views"');
    vi.mocked(creatorIdentity).mockResolvedValue(null);
    expect((await handle(new Request(`${origin}/creator/api/views`), env)).status).toBe(401);
  });

  it('refuses unknown projects, bad notes, other websites and other methods', async () => {
    expect((await view('nobody', { device: 'phone', system: 'iOS' })).status).toBe(404);
    expect((await handle(upload(), env)).status).toBe(201);
    expect((await view('my-project', { device: 'fridge', system: 'iOS' })).status).toBe(400);
    expect((await view('my-project', { device: 'phone', system: 'iOS' }, 'https://evil.example')).status).toBe(403);
    expect((await handle(new Request(`${origin}/api/views/my-project`), env)).status).toBe(405);
    expect((await creatorViews()).projects[0]!.views).toBe(0);
  });

  it('removes the count with the project', async () => {
    expect((await handle(upload(), env)).status).toBe(201);
    await view('my-project', { device: 'tablet', system: 'iOS' });
    expect(bucket.files.has('views/my-project.json')).toBe(true);
    const revision = (await (await publicLibrary()).json() as { projects: { revision: string }[] }).projects[0]!.revision;
    expect((await handle(new Request(`${origin}/creator/api/projects/my-project`, { method: 'DELETE', headers: { Origin: origin, 'If-Match': revision } }), env)).status).toBe(200);
    expect(bucket.files.has('views/my-project.json')).toBe(false);
  });
});
