import { parseManifest, resolveManifest, type Manifest } from './schema';

export interface LoadedContent {
  manifest: Manifest;
  targets: ArrayBuffer;
  release?: () => void;
}

/** Published content lives next to the app: content/manifest.json plus its media. */
export const PUBLISHED_MANIFEST = 'content/manifest.json';

export async function loadPublished(manifestPath = PUBLISHED_MANIFEST): Promise<LoadedContent> {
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
