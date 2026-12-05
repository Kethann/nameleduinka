import { decode } from '@msgpack/msgpack';
import { parsePoster, resolveManifest, type Poster } from '../src/content/schema';
import { CLOUD_CAPACITY, cloudMediaType, cloudPath, MAX_CLOUD_FILE, MAX_CLOUD_PROJECT, MAX_CLOUD_TARGET, posterPaths, type CloudStorage } from '../src/content/cloudContract';
import { accessConfigured, creatorIdentity, type AccessConfig } from './access';
import { addView, emptyViews, parseViewNote, type ProjectViews } from '../src/content/viewStats';

// Narrow structural binding types keep the browser and Worker type environments separate.
export interface StoredObject {
  etag: string; httpEtag: string; size: number; body: ReadableStream<Uint8Array>;
  httpMetadata?: { contentType?: string }; range?: { offset?: number; length?: number };
  json<T>(): Promise<T>; arrayBuffer(): Promise<ArrayBuffer>;
}
export interface Bucket {
  list?(options: { prefix: string; limit: number; cursor?: string }): Promise<{ objects: { key: string; uploaded: Date; size?: number }[]; truncated?: boolean; cursor?: string }>;
  get(key: string, options?: { range?: Headers }): Promise<StoredObject | null>;
  put(key: string, value: ArrayBuffer | string | Uint8Array, options?: { onlyIf?: { etagMatches?: string; etagDoesNotMatch?: string }; httpMetadata?: { contentType: string } }): Promise<{ etag: string } | null>;
  delete(keys: string[]): Promise<void>;
}
export interface Env extends AccessConfig { ARX_MEDIA: Bucket; ASSETS: { fetch(request: Request): Promise<Response> } }
interface Revision { revision: string; keys: string[] }
interface Project extends Revision { id: string; title: string; updatedAt: number; poster: Poster; previous?: Revision }
interface Catalog { projects: Project[] }
const INDEX = 'catalog.json';
class Problem extends Error { constructor(message: string, readonly status = 400) { super(message); } }
const reply = (value: unknown, status = 200) => Response.json(value, { status, headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } });
async function catalog(env: Env): Promise<{ data: Catalog; etag?: string }> {
  const obj = await env.ARX_MEDIA.get(INDEX);
  return { data: obj ? await obj.json<Catalog>() : { projects: [] }, etag: obj?.etag };
}
function publicPoster(p: Project, origin: string): Poster {
  return resolveManifest({ version: 1, targets: 'target.mind', posters: [p.poster] },
    `${origin}/api/media/${p.id}/${p.revision}/`).posters[0]!;
}
function summary(p: Project) { return { id: p.id, title: p.title, revision: p.revision, updatedAt: p.updatedAt }; }

/** Views live beside the projects (not under projects/, so storage sums and clean-up never touch them). */
const viewsKey = (id: string) => `views/${id}.json`;

/** Count one anonymous view of a published project. Unknown projects are refused, so nothing else can be counted. */
async function countView(request: Request, env: Env, id: string): Promise<Response> {
  if (Number(request.headers.get('Content-Length') ?? 0) > 512) throw new Problem('Invalid view.');
  let input: unknown;
  try { input = JSON.parse((await request.text()).slice(0, 512)); } catch { throw new Problem('Invalid view.'); }
  const note = parseViewNote(input);
  if (!note) throw new Problem('Invalid view.');
  if (!(await catalog(env)).data.projects.some((p) => p.id === id)) return reply({ error: 'Not found.' }, 404);
  // Conditional writes: two viewers at the same moment both count.
  for (let attempt = 0; attempt < 5; attempt++) {
    const obj = await env.ARX_MEDIA.get(viewsKey(id));
    let current: unknown = null;
    if (obj) { try { current = await obj.json<unknown>(); } catch { current = null; } }
    const next = addView(current, id, note, Date.now());
    const saved = await env.ARX_MEDIA.put(viewsKey(id), JSON.stringify(next), {
      onlyIf: obj ? { etagMatches: obj.etag } : { etagDoesNotMatch: '*' },
      httpMetadata: { contentType: 'application/json' },
    });
    if (saved) return reply({ counted: true });
  }
  return reply({ counted: false }, 202);
}

/** The creator's totals for every published project (zero for ones nobody has opened yet). */
async function readViews(env: Env): Promise<ProjectViews[]> {
  const projects = (await catalog(env)).data.projects;
  return Promise.all(projects.map(async (p) => {
    const obj = await env.ARX_MEDIA.get(viewsKey(p.id));
    if (!obj) return emptyViews(p.id);
    try { return { ...(await obj.json<ProjectViews>()), id: p.id }; } catch { return emptyViews(p.id); }
  }));
}

/** Reclaim abandoned uploads after one day. Only this dedicated project's namespace is touched. */
async function cleanAbandoned(env: Env): Promise<void> {
  if (!env.ARX_MEDIA.list) return;
  const candidates = await env.ARX_MEDIA.list({ prefix: 'projects/', limit: 1000 });
  const old = candidates.objects.filter((o) => o.uploaded.getTime() < Date.now() - 86400000);
  if (!old.length) return;
  const current = (await catalog(env)).data.projects;
  const live = new Set(current.flatMap((p) => [...p.keys, ...(p.previous?.keys ?? [])]));
  const abandoned = old.filter((o) => !live.has(o.key)).map((o) => o.key);
  if (abandoned.length) await env.ARX_MEDIA.delete(abandoned);
}

/** Measure the stored files: each project's live revision, its kept previous revision, and leftovers. */
async function storage(env: Env): Promise<CloudStorage> {
  const projects = (await catalog(env)).data.projects;
  const base = { capacity: CLOUD_CAPACITY };
  if (!env.ARX_MEDIA.list) {
    return { ...base, used: 0, other: 0, measured: false, projects: projects.map((p) => ({ id: p.id, title: p.title, bytes: 0, previousBytes: 0 })) };
  }
  const sizes = new Map<string, number>();
  let cursor: string | undefined;
  for (let page = 0; page < 200; page++) {
    const listed = await env.ARX_MEDIA.list({ prefix: 'projects/', limit: 1000, cursor });
    for (const o of listed.objects) sizes.set(o.key, o.size ?? 0);
    if (!listed.truncated || !listed.cursor) break;
    cursor = listed.cursor;
  }
  const sum = (keys: string[] = []) => keys.reduce((total, key) => total + (sizes.get(key) ?? 0), 0);
  const items = projects.map((p) => ({ id: p.id, title: p.title, bytes: sum(p.keys), previousBytes: sum(p.previous?.keys) }));
  const used = [...sizes.values()].reduce((a, b) => a + b, 0);
  const assigned = items.reduce((a, p) => a + p.bytes + p.previousBytes, 0);
  return { ...base, used, other: Math.max(0, used - assigned), measured: true, projects: items };
}

/** Conditional index writes make a complete revision visible in one atomic operation. */
async function changeCatalog(env: Env, id: string, expected: string | null, update: (data: Catalog) => void): Promise<void> {
  for (let attempt = 0; attempt < 4; attempt++) {
    const current = await catalog(env);
    if ((current.data.projects.find((p) => p.id === id)?.revision ?? null) !== expected) {
      throw new Problem('This project changed online. Refresh the online list before trying again.', 409);
    }
    update(current.data);
    const saved = await env.ARX_MEDIA.put(INDEX, JSON.stringify(current.data), {
      onlyIf: current.etag ? { etagMatches: current.etag } : { etagDoesNotMatch: '*' },
      httpMetadata: { contentType: 'application/json' },
    });
    if (saved) return;
  }
  throw new Problem('Another publish is finishing. Please try again.', 409);
}

async function publish(request: Request, env: Env, id: string): Promise<Response> {
  // Count actual streamed bytes as well as Content-Length (which may be absent or false).
  let received = 0;
  const limit = MAX_CLOUD_PROJECT + 512 * 1024;
  if (Number(request.headers.get('Content-Length')) > limit) throw new Problem('This project is over 95 MB, the most one upload can carry. Use shorter or smaller videos.', 413);
  const body = request.body?.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      received += chunk.byteLength;
      if (received > limit) throw new Problem('This project is over 95 MB, the most one upload can carry. Use shorter or smaller videos.', 413);
      controller.enqueue(chunk);
    },
  }));
  if (!body || !request.headers.get('Content-Type')?.startsWith('multipart/form-data;')) throw new Problem('Upload a project with its media.');
  let form: FormData;
  try { form = await new Response(body, { headers: { 'Content-Type': request.headers.get('Content-Type')! } }).formData(); }
  catch { if (received > limit) throw new Problem('This project is over 95 MB, the most one upload can carry. Use shorter or smaller videos.', 413); throw new Problem('The upload was incomplete or invalid. Please try again.'); }
  const metadata = form.get('poster');
  if (typeof metadata !== 'string' || metadata.length > 200000) throw new Problem('Invalid project metadata.');
  let input: unknown;
  try { input = JSON.parse(metadata); } catch { throw new Problem('Invalid project metadata.'); }
  const parsed = parsePoster(input);
  if (!parsed.ok || parsed.value.id !== id) throw new Problem('Invalid project. Finalize it again first.');
  const poster = parsed.value;
  if (poster.unlisted || poster.gift) throw new Problem('Private gifts cannot be published to the public library.');
  const paths = posterPaths(poster);
  if (paths.some((p) => !cloudPath(id, p) || !cloudMediaType(p))) throw new Problem('Unsupported media paths or file format. Use PNG, JPEG, WebP, AVIF, GIF, MP4, WebM, MOV, MP3, M4A, WAV or OGG.');
  const target = form.get('target');
  if (!(target instanceof Blob) || !target.size || target.size > MAX_CLOUD_TARGET) throw new Problem('Missing or oversized scan target.');
  let mind: { v?: number; dataList?: { targetImage?: { width?: number; height?: number }; matchingData?: unknown[]; trackingData?: unknown[] }[] };
  try { mind = decode(new Uint8Array(await target.arrayBuffer())) as typeof mind; } catch { throw new Problem('Invalid scan target.'); }
  const entry = mind?.dataList?.[0];
  if (mind?.v !== 2 || mind.dataList?.length !== 1 || !entry?.targetImage?.width || !entry.targetImage.height ||
    !Array.isArray(entry.matchingData) || !Array.isArray(entry.trackingData)) throw new Problem('Invalid scan target.');
  let size = target.size;
  for (const path of paths) {
    const file = form.get(path);
    if (!(file instanceof Blob) || !file.size || file.size > MAX_CLOUD_FILE || form.getAll(path).length !== 1) throw new Problem(`Missing or oversized media: ${path}. A project can be up to 95 MB in all.`);
    size += file.size;
  }
  if (size > MAX_CLOUD_PROJECT || [...form.keys()].length !== paths.length + 2) throw new Problem('This project is over 95 MB or contains unexpected files.', 413);
  const expectedHeader = request.headers.get('If-Match');
  if (!expectedHeader) throw new Problem('Refresh the online list before publishing.', 428);
  const expected = expectedHeader === 'new' ? null : expectedHeader;
  const old = (await catalog(env)).data.projects.find((p) => p.id === id);
  if ((old?.revision ?? null) !== expected) throw new Problem('This project changed online. Refresh the online list.', 409);
  // The only limit is the space itself: refuse only if this upload would not fit.
  const space = await storage(env);
  if (space.measured && space.used + size > space.capacity) throw new Problem('Cloud storage is full. Remove an online project to make space.', 507);
  const revision = crypto.randomUUID();
  const prefix = `projects/${id}/${revision}/`;
  const keys: string[] = [];
  let committed = false;
  try {
    for (const path of paths) {
      const key = prefix + path;
      keys.push(key);
      await env.ARX_MEDIA.put(key, await (form.get(path) as Blob).arrayBuffer(), { httpMetadata: { contentType: cloudMediaType(path)! } });
    }
    keys.push(prefix + 'target.mind');
    await env.ARX_MEDIA.put(prefix + 'target.mind', await target.arrayBuffer(), { httpMetadata: { contentType: 'application/octet-stream' } });
    const project: Project = { id, title: poster.title, poster, revision, updatedAt: Date.now(), keys,
      previous: old ? { revision: old.revision, keys: old.keys } : undefined };
    await changeCatalog(env, id, expected, (data) => {
      data.projects = [...data.projects.filter((p) => p.id !== id), project];
    });
    committed = true;
    // Retain one previous revision so a viewer already loading is not broken by an update.
    if (old?.previous) await env.ARX_MEDIA.delete(old.previous.keys).catch(() => undefined);
    await cleanAbandoned(env).catch(() => undefined);
    return reply(summary(project), 201);
  } finally {
    if (!committed && keys.length) {
      // A storage write can succeed even if its acknowledgement is lost. Never
      // remove media referenced by such a commit; uncertain leftovers are GC'd.
      try {
        const latest = (await catalog(env)).data.projects.find((p) => p.id === id);
        if (latest?.revision !== revision) await env.ARX_MEDIA.delete(keys);
      } catch { /* Keep uncertain files rather than break a published project. */ }
    }
  }
}

async function media(request: Request, env: Env, pathname: string): Promise<Response> {
  if (!['GET', 'HEAD'].includes(request.method)) return reply({ error: 'Method not allowed.' }, 405);
  const match = /^\/api\/media\/([a-z0-9-]{1,64})\/([a-f0-9-]{36})\/(.+)$/.exec(pathname);
  if (!match) return reply({ error: 'Not found.' }, 404);
  const id = match[1]!, revision = match[2]!, path = match[3]!;
  const key = `projects/${id}/${revision}/${path}`;
  const project = (await catalog(env)).data.projects.find((p) => p.id === id);
  if (!project || ![...project.keys, ...(project.previous?.keys ?? [])].includes(key)) return reply({ error: 'Not found.' }, 404);
  let obj: StoredObject | null;
  const rangeRequested = request.method === 'GET' && request.headers.has('Range') &&
    (!request.headers.has('If-Range'));
  try { obj = await env.ARX_MEDIA.get(key, rangeRequested ? { range: request.headers } : undefined); }
  catch (error) {
    if (error instanceof Error && error.message.endsWith('(10039)')) {
      const full = await env.ARX_MEDIA.get(key);
      await full?.body.cancel();
      return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${full?.size ?? 0}` } });
    }
    throw error;
  }
  if (!obj) return reply({ error: 'Not found.' }, 404);
  const headers = new Headers({ 'Content-Type': obj.httpMetadata?.contentType ?? 'application/octet-stream',
    'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'; sandbox",
    'Cache-Control': 'private, max-age=0, must-revalidate', 'Accept-Ranges': 'bytes', ETag: obj.httpEtag });
  if (request.headers.get('If-None-Match') === obj.httpEtag) { await obj.body.cancel(); return new Response(null, { status: 304, headers }); }
  const range = obj.range;
  if (range?.length !== undefined) {
    const start = range.offset ?? 0;
    headers.set('Content-Range', `bytes ${start}-${start + range.length - 1}/${obj.size}`);
    headers.set('Content-Length', String(range.length));
  } else headers.set('Content-Length', String(obj.size));
  if (request.method === 'HEAD') await obj.body.cancel();
  return new Response(request.method === 'HEAD' ? null : obj.body, { status: range ? 206 : 200, headers });
}

export async function handle(request: Request, env: Env): Promise<Response> {
  try {
    const url = new URL(request.url), path = url.pathname;
    if (path.startsWith('/api/media/')) return await media(request, env, path);
    const viewMatch = /^\/api\/views\/([a-z0-9][a-z0-9-]{0,63})$/.exec(path);
    if (viewMatch) {
      if (request.method !== 'POST') return reply({ error: 'Method not allowed.' }, 405);
      // Only this website's own pages may count views.
      if (request.headers.get('Origin') !== url.origin) return reply({ error: 'Cross-site request refused.' }, 403);
      return await countView(request, env, viewMatch[1]!);
    }
    if (path === '/api/library' && request.method === 'GET') {
      const projects = (await catalog(env)).data.projects;
      return reply({ version: 1, projects: projects.map((p) => ({ ...summary(p), poster: publicPoster(p, url.origin),
        target: `${url.origin}/api/media/${p.id}/${p.revision}/target.mind` })) });
    }
    if (!path.startsWith('/creator/api/')) return env.ASSETS.fetch(request);
    if (!accessConfigured(env)) return reply({ error: 'Cloud publishing is locked until Cloudflare Access is configured.' }, 503);
    const email = await creatorIdentity(request, env);
    if (!email) return reply({ error: 'Sign in with your allowed Cloudflare Access email.' }, 401);
    if (path === '/creator/api/session' && request.method === 'GET') return reply({ email });
    if (!['GET', 'HEAD'].includes(request.method) && request.headers.get('Origin') !== url.origin) return reply({ error: 'Cross-site request refused.' }, 403);
    if (path === '/creator/api/projects' && request.method === 'GET') return reply({ projects: (await catalog(env)).data.projects.map(summary) });
    if (path === '/creator/api/storage' && request.method === 'GET') return reply(await storage(env));
    if (path === '/creator/api/views' && request.method === 'GET') return reply({ projects: await readViews(env) });
    const match = /^\/creator\/api\/projects\/([a-z0-9][a-z0-9-]{0,63})$/.exec(path);
    if (!match) return reply({ error: 'Not found.' }, 404);
    const id = match[1]!;
    if (request.method === 'PUT') return await publish(request, env, id);
    if (request.method === 'DELETE') {
      const old = (await catalog(env)).data.projects.find((p) => p.id === id);
      if (!old) return reply({ error: 'Project not found.' }, 404);
      if (request.headers.get('If-Match') !== old.revision) throw new Problem('Refresh the online list before removing this project.', 409);
      await changeCatalog(env, id, old.revision, (data) => { data.projects = data.projects.filter((p) => p.id !== id); });
      // Remove discovery first. Failed physical cleanup cannot expose unpublished media.
      await env.ARX_MEDIA.delete([...old.keys, ...(old.previous?.keys ?? []), viewsKey(id)]).catch(() => undefined);
      await cleanAbandoned(env).catch(() => undefined);
      return reply({ removed: id });
    }
    return reply({ error: 'Method not allowed.' }, 405);
  } catch (error) {
    return reply({ error: error instanceof Problem ? error.message : 'Cloud storage is unavailable. Your local project is safe. Please try again.' }, error instanceof Problem ? error.status : 503);
  }
}
export default { fetch: handle };
