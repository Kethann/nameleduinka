import { parseManifest, resolveManifest, type Manifest } from './schema';
import { loadCloudLibrary } from './cloudLibrary';
import { countTargets, mergeTargets, pickTarget } from './targets';

export interface LoadedContent {
  manifest: Manifest;
  targets: ArrayBuffer;
  release?: () => void;
}

/** Published content lives next to the app: content/manifest.json plus its media. */
export const PUBLISHED_MANIFEST = 'content/manifest.json';

export async function loadPublished(manifestPath = PUBLISHED_MANIFEST): Promise<LoadedContent> {
  if (manifestPath === PUBLISHED_MANIFEST) {
    const [bundled, cloud] = await Promise.allSettled([loadContentPack(manifestPath), loadCloudLibrary()]);
    // Do not silently report "nothing found" when online projects could not be checked.
    if (cloud.status === 'rejected') throw cloud.reason;
    const packs = [...(bundled.status === 'fulfilled' ? [bundled.value] : []), ...(cloud.value ? [cloud.value] : [])];
    if (!packs.length) throw bundled.status === 'rejected' ? bundled.reason : new Error('No published pictures yet.');
    const selected = new Map<string, { poster: Manifest['posters'][number]; target: Uint8Array }>();
    for (const pack of packs) {
      const bytes = new Uint8Array(pack.targets);
      if (countTargets(bytes) !== pack.manifest.posters.length) throw new Error('Published pictures and scan targets do not line up.');
      pack.manifest.posters.forEach((poster, i) => selected.set(poster.id, { poster, target: pickTarget(bytes, i) }));
    }
    const entries = [...selected.values()];
    const targets = mergeTargets(entries.map((entry) => entry.target));
    return { manifest: { version: 1, targets: 'blob:published-targets', posters: entries.map((entry) => entry.poster) },
      targets: targets.buffer.slice(targets.byteOffset, targets.byteOffset + targets.byteLength) as ArrayBuffer };
  }
  return loadContentPack(manifestPath);
}

async function loadContentPack(manifestPath: string): Promise<LoadedContent> {
  const url = new URL(manifestPath, document.baseURI).toString();
  const res = await fetch(url, { cache: 'no-cache' });
  if (!res.ok) throw new Error(`No published posters yet (content/manifest.json: HTTP ${res.status}).`);
  let json: unknown;
  try {
    json = await res.json();
  } catch {
    throw new Error('content/manifest.json is not valid JSON.');
  }
  const parsed = parseManifest(json);
  if (!parsed.ok) throw new Error('content/manifest.json has problems:\n' + parsed.errors.join('\n'));
  const manifest = resolveManifest(parsed.value, url);
  const t = await fetch(manifest.targets);
  if (!t.ok) throw new Error(`Tracking file missing (${manifest.targets}: HTTP ${t.status}).`);
  return { manifest, targets: await t.arrayBuffer() };
}

/**
 * Load one gift by its private id. Gifts are published to content/gifts/<id>/,
 * apart from the public posters, with their own tracking file, so opening a
 * gift loads only that gift.
 */
export async function loadPublishedGift(id: string): Promise<LoadedContent | null> {
  if (!/^[a-z0-9-]{1,64}$/.test(id)) return null;
  const res = await fetch(new URL(`content/gifts/${id}/manifest.json`, document.baseURI), { cache: 'no-cache' });
  if (!res.ok) return null;
  return loadPublished(`content/gifts/${id}/manifest.json`);
}
