import { draftsToManifest, listDrafts } from './drafts';
import { loadPublished, loadPublishedGift, type LoadedContent } from './loader';
import { pickTarget } from './targets';

/** Reduce loaded content to the single poster with this id (and its own tracking target). */
export function onlyPoster(content: LoadedContent, id: string): LoadedContent | null {
  const index = content.manifest.posters.findIndex((p) => p.id === id);
  if (index < 0) return null;
  const one = pickTarget(new Uint8Array(content.targets), index);
  return {
    manifest: { ...content.manifest, posters: [content.manifest.posters[index]!] },
    targets: one.buffer.slice(one.byteOffset, one.byteOffset + one.byteLength) as ArrayBuffer,
    release: content.release,
  };
}

/**
 * Find a gift (or any poster) by id: its own published folder first, then the
 * public posters, then this browser's drafts (so a creator can test before publishing).
 */
export async function loadGift(id: string): Promise<LoadedContent> {
  const own = await loadPublishedGift(id).catch(() => null);
  if (own) return own;
  const published = await loadPublished().catch(() => null);
  const fromPublished = published && onlyPoster(published, id);
  if (fromPublished) return fromPublished;
  const drafts = await listDrafts().catch(() => []);
  const built = draftsToManifest(drafts.filter((d) => d.id === id));
  if (built) return built;
  throw new Error('This gift link does not work. It may not be published yet, or the link is incomplete.');
}
