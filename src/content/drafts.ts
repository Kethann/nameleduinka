import type { Manifest, Poster, RoomItem } from './schema';
import { parsePoster } from './schema';
import { mergeTargets } from './targets';

/**
 * Creator drafts, kept in this browser (IndexedDB). Free, private, no account.
 *
 * Media paths inside a draft are relative ("<posterId>/<file>"), exactly as they
 * will be in a published content pack, so publishing is a straight copy.
 */
export interface Draft {
  id: string;
  poster: Poster;
  /** Media files by relative path. */
  files: Record<string, Blob>;
  /** Single-target tracking data for this poster's image, or null until built. */
  target: Uint8Array | null;
  updatedAt: number;
}

const DB_NAME = 'ar-poster';
const STORE = 'drafts';

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('This browser cannot store drafts (IndexedDB unavailable, e.g. private mode).'));
      return;
    }
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE, { keyPath: 'id' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('Could not open draft storage'));
  });
}

async function tx<T>(mode: IDBTransactionMode, run: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await openDb();
  try {
    return await new Promise<T>((resolve, reject) => {
      const t = db.transaction(STORE, mode);
      const req = run(t.objectStore(STORE));
      t.oncomplete = () => resolve(req.result);
      t.onerror = () => reject(t.error ?? req.error ?? new Error('Storage error'));
      t.onabort = () => reject(t.error ?? new Error('Storage was aborted (the device may be out of space)'));
    });
  } finally {
    db.close();
  }
}

export async function listDrafts(): Promise<Draft[]> {
  const all = await tx<Draft[]>('readonly', (s) => s.getAll() as IDBRequest<Draft[]>);
  return all.sort((a, b) => a.updatedAt - b.updatedAt);
}

export function getDraft(id: string): Promise<Draft | undefined> {
  return tx<Draft | undefined>('readonly', (s) => s.get(id) as IDBRequest<Draft | undefined>);
}

export async function saveDraft(d: Draft): Promise<void> {
  // Drop files the poster no longer references, so storage does not fill up.
  const used = referencedPaths(d.poster);
  const files: Record<string, Blob> = {};
  for (const [k, v] of Object.entries(d.files)) if (used.has(k)) files[k] = v;
  await tx('readwrite', (s) => s.put({ ...d, files, updatedAt: Date.now() }));
}

/**
 * A full copy of a project under a new id: every media path (they all start with the project id) and the
 * poster id are renamed, so the copy is independent and editing one never touches the other.
 */
export function copyDraft(d: Draft, newId: string, title: string): Draft {
  const prefix = `${d.id}/`;
  const rename = (path: string) => (path.startsWith(prefix) ? `${newId}/${path.slice(prefix.length)}` : path);
  const json = JSON.stringify(d.poster, (_key, value: unknown) => (typeof value === 'string' ? rename(value) : value));
  const poster = { ...(JSON.parse(json) as Poster), id: d.poster.id === d.id ? newId : d.poster.id, title };
  const files: Record<string, Blob> = {};
  for (const [path, blob] of Object.entries(d.files)) files[rename(path)] = blob;
  return { ...d, id: newId, poster, files, target: d.target ? d.target.slice() : null, updatedAt: Date.now() };
}

/** Rename a saved project (only its title changes). */
export async function renameDraft(id: string, title: string): Promise<Draft> {
  const draft = await getDraft(id);
  if (!draft) throw new Error('This project is no longer saved.');
  const clean = title.trim().slice(0, 80);
  if (!clean) throw new Error('Give the project a name.');
  const next = { ...draft, poster: { ...draft.poster, title: clean } };
  await saveDraft(next);
  return { ...next, updatedAt: Date.now() };
}

/** Save a copy of a project as a new one and return it. */
export async function duplicateDraft(id: string): Promise<Draft> {
  const draft = await getDraft(id);
  if (!draft) throw new Error('This project is no longer saved.');
  const copy = copyDraft(draft, `gallery-${crypto.randomUUID()}`, `${draft.poster.title.slice(0, 72)} (copy)`);
  await saveDraft(copy);
  return copy;
}

export async function deleteDraft(id: string): Promise<void> {
  await tx('readwrite', (s) => s.delete(id));
}

/**
 * Save positions arranged in AR back into a draft. Only placement changes
 * (angle, height, distance, size); media and everything else stay as they were.
 */
export async function saveRoomLayout(
  posterId: string,
  placed: Pick<RoomItem, 'id' | 'azimuth' | 'elevation' | 'distance' | 'width'>[],
): Promise<boolean> {
  const d = await getDraft(posterId);
  if (!d) return false;
  const byId = new Map(placed.map((p) => [p.id, p]));
  const items = d.poster.room.items.map((it) => {
    const p = byId.get(it.id);
    if (!p) return it;
    const round = (v: number, n = 2) => Math.round(v * 10 ** n) / 10 ** n;
    return {
      ...it,
      azimuth: round(p.azimuth, 1),
      elevation: round(p.elevation, 1),
      distance: round(p.distance),
      width: round(p.width),
    };
  });
  await saveDraft({ ...d, poster: { ...d.poster, room: { items } } });
  return true;
}

export function referencedPaths(p: Poster): Set<string> {
  const s = new Set<string>([p.image]);
  if (p.video) s.add(p.video.src);
  if (p.depth) s.add(p.depth.src);
  for (const l of p.layers) s.add(l.src);
  for (const it of p.room.items) s.add(it.src);
  for (const m of [...(p.gallery?.clips ?? []), ...(p.gallery?.photos ?? []), ...(p.gallery?.decor ?? []), ...(p.gallery?.audio ?? []), ...(p.gallery?.depthMap ?? [])]) s.add(m.src);
  return s;
}

/** What stops a draft from being scanned or published. */
export function draftProblems(d: Draft): string[] {
  const errors: string[] = [];
  const parsed = parsePoster(d.poster);
  if (!parsed.ok) errors.push(...parsed.errors);
  if (!d.files[d.poster.image]) errors.push('Upload the poster image.');
  if (d.poster.video ? !d.files[d.poster.video.src] : !d.poster.gallery) errors.push('Upload the main video.');
  if (!d.target) errors.push('The tracking data has not been built yet.');
  if (d.poster.depth && !d.files[d.poster.depth.src]) errors.push('The depth map is missing; measure depth again or remove 3D.');
  for (const l of d.poster.layers) if (!d.files[l.src]) errors.push(`Layer "${l.id}" is missing its file.`);
  for (const it of d.poster.room.items) if (!d.files[it.src]) errors.push(`Room item "${it.id}" is missing its file.`);
  for (const m of [...(d.poster.gallery?.clips ?? []), ...(d.poster.gallery?.photos ?? []), ...(d.poster.gallery?.decor ?? []), ...(d.poster.gallery?.audio ?? []), ...(d.poster.gallery?.depthMap ?? [])]) {
    if (!d.files[m.src]) errors.push(`Gallery media "${m.name}" is missing its file.`);
  }
  return errors;
}

/**
 * Build a scanner-ready manifest from drafts, with blob: URLs for media.
 * Call `release()` when done to free the URLs.
 */
export function draftsToManifest(drafts: Draft[]): { manifest: Manifest; targets: ArrayBuffer; release: () => void } | null {
  const ready = drafts.filter((d) => draftProblems(d).length === 0);
  if (ready.length === 0) return null;
  const urls: string[] = [];
  // One URL per file, so the same file used twice (e.g. the main video also in the
  // room) is recognised as the same media and can carry on playing.
  const cache = new Map<Blob, string>();
  const blobUrl = (d: Draft, path: string) => {
    const blob = d.files[path]!;
    let u = cache.get(blob);
    if (!u) {
      u = URL.createObjectURL(blob);
      cache.set(blob, u);
      urls.push(u);
    }
    return u;
  };
  const posters: Poster[] = ready.map((d) => {
    const p = d.poster;
    return {
      ...p,
      image: blobUrl(d, p.image),
      gallery: p.gallery ? { ...p.gallery,
        clips: p.gallery.clips.map((m) => ({ ...m, src: blobUrl(d, m.src) })),
        photos: p.gallery.photos.map((m) => ({ ...m, src: blobUrl(d, m.src) })),
        decor: (p.gallery.decor ?? []).map((m) => ({ ...m, src: blobUrl(d, m.src) })),
        audio: (p.gallery.audio ?? []).map((m) => ({ ...m, src: blobUrl(d, m.src) })),
        depthMap: (p.gallery.depthMap ?? []).map((m) => ({ ...m, src: blobUrl(d, m.src) })),
      } : undefined,
      video: p.video ? { ...p.video, src: blobUrl(d, p.video.src) } : undefined,
      depth: p.depth && d.files[p.depth.src] ? { ...p.depth, src: blobUrl(d, p.depth.src) } : undefined,
      layers: p.layers.map((l) => ({ ...l, src: blobUrl(d, l.src) })),
      room: { items: p.room.items.map((it) => ({ ...it, src: blobUrl(d, it.src) })) },
    };
  });
  const merged = mergeTargets(ready.map((d) => d.target!));
  const targets = merged.buffer.slice(merged.byteOffset, merged.byteOffset + merged.byteLength) as ArrayBuffer;
  return {
    manifest: { version: 1, targets: 'blob:local', posters },
    targets,
    release: () => urls.forEach((u) => URL.revokeObjectURL(u)),
  };
}
