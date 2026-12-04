import { zipSync, strToU8 } from 'fflate';
import { draftProblems, type Draft } from './drafts';
import { parseManifest, type Manifest } from './schema';
import { mergeTargets } from './targets';

/**
 * Build a content pack (zip) from ready drafts. Unzip it into the site's
 * `public/` folder (or the deployed site root) to publish: it contains
 * content/manifest.json, content/targets.mind and each poster's media.
 */
export async function buildContentPack(drafts: Draft[]): Promise<Blob> {
  const ready = drafts.filter((d) => draftProblems(d).length === 0);
  if (ready.length === 0) throw new Error('No poster is ready to publish yet.');
  const files: Record<string, Uint8Array> = {};

  // Public posters: one shared manifest and tracking file.
  const listed = ready.filter((d) => !d.poster.unlisted);
  if (listed.length) {
    const manifest: Manifest = { version: 1, targets: 'targets.mind', posters: listed.map((d) => d.poster) };
    const check = parseManifest(manifest);
    if (!check.ok) throw new Error(check.errors.join('; '));
    files['content/manifest.json'] = strToU8(JSON.stringify(check.value, null, 2));
    files['content/targets.mind'] = mergeTargets(listed.map((d) => d.target!));
  }

  // Gifts: each on its own under content/gifts/<id>/, reachable only by its link.
  for (const d of ready.filter((x) => x.poster.unlisted)) {
    const up = (src: string) => `../../${src}`;
    const p = d.poster;
    const giftPoster = {
      ...p,
      image: up(p.image),
      gallery: p.gallery ? { ...p.gallery,
        clips: p.gallery.clips.map((m) => ({ ...m, src: up(m.src) })),
        photos: p.gallery.photos.map((m) => ({ ...m, src: up(m.src) })),
        decor: (p.gallery.decor ?? []).map((m) => ({ ...m, src: up(m.src) })),
        audio: (p.gallery.audio ?? []).map((m) => ({ ...m, src: up(m.src) })),
        depthMap: (p.gallery.depthMap ?? []).map((m) => ({ ...m, src: up(m.src) })),
      } : undefined,
      video: p.video ? { ...p.video, src: up(p.video.src) } : undefined,
      depth: p.depth ? { ...p.depth, src: up(p.depth.src) } : undefined,
      layers: p.layers.map((l) => ({ ...l, src: up(l.src) })),
      room: { items: p.room.items.map((it) => ({ ...it, src: up(it.src) })) },
    };
    const check = parseManifest({ version: 1, targets: 'targets.mind', posters: [giftPoster] });
    if (!check.ok) throw new Error(check.errors.join('; '));
    files[`content/gifts/${p.id}/manifest.json`] = strToU8(JSON.stringify(check.value, null, 2));
    files[`content/gifts/${p.id}/targets.mind`] = d.target!;
  }

  for (const d of ready) {
    for (const [path, blob] of Object.entries(d.files)) {
      files[`content/${path}`] = new Uint8Array(await blob.arrayBuffer());
    }
  }
  // Media is already compressed; storing is faster and no larger.
  const zipped = zipSync(files, { level: 0 });
  return new Blob([zipped as BlobPart], { type: 'application/zip' });
}
