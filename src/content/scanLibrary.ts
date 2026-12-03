import { draftsToManifest, listDrafts } from './drafts';
import { loadPublished, type LoadedContent } from './loader';
import { countTargets, mergeTargets, pickTarget } from './targets';

/** Keep compiled target order identical to poster order across published content and local drafts. */
export async function loadScanLibrary(): Promise<LoadedContent> {
  const results = await Promise.allSettled([loadPublished(), listDrafts().then(draftsToManifest)]);
  const packs = results.flatMap((r) => r.status === 'fulfilled' && r.value ? [r.value] : []);
  if (!packs.length) throw new Error('No saved pictures available. Add a picture and video in Creator first.');
  try {
    if (packs.some((pack) => countTargets(new Uint8Array(pack.targets)) !== pack.manifest.posters.length)) {
      throw new Error('Saved pictures and scan targets do not line up. Rebuild the content pack in Creator.');
    }
    // A finalized local correction overrides the published revision of that same id.
    const selected = new Map<string, { poster: LoadedContent['manifest']['posters'][number]; target: Uint8Array }>();
    for (const pack of packs) pack.manifest.posters.forEach((poster, index) => {
      selected.set(poster.id, { poster, target: pickTarget(new Uint8Array(pack.targets), index) });
    });
    // Prefer device-local finalized work when the same printed artwork also exists in the sample pack.
    const localIds = new Set(packs.slice(1).flatMap((pack) => pack.manifest.posters.map((p) => p.id)));
    const ordered = [...selected.values()].sort((a, b) => Number(localIds.has(b.poster.id)) - Number(localIds.has(a.poster.id)));
    const posters = ordered.map((p) => p.poster);
    const bytes = mergeTargets(ordered.map((p) => p.target));
    return { manifest: { version: 1, targets: 'blob:scan-library', posters },
      targets: bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer,
      release: () => packs.forEach((p) => p.release?.()) };
  } catch (error) { packs.forEach((p) => p.release?.()); throw error; }
}
