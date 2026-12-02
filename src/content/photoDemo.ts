import type { Draft } from './drafts';
import { posterSchema } from './schema';
import { countTargets } from './targets';

export const PHOTO_CREDIT = 'https://www.pexels.com/photo/lake-near-mountains-1494708/';

export function isPhotoDemo(draft: Draft): boolean {
  return /^photo-demo(?:-\d+)?\/picture\.jpg$/.test(draft.poster.image);
}

/** Local bundled files: no third-party requests or model downloads when importing. */
export async function loadPhotoDemo(taken: ReadonlySet<string>, fetcher: typeof fetch = fetch): Promise<Draft> {
  let id = 'photo-demo';
  for (let i = 2; taken.has(id); i++) id = `photo-demo-${i}`;
  const files: Record<string, Blob> = {};
  const names = ['picture.jpg', 'motion.mp4', 'target.mind', 'depth.png'] as const;
  const blobs = await Promise.all(names.map(async (name) => {
    const response = await fetcher(`${import.meta.env.BASE_URL}demo/photo/${name}`);
    if (!response.ok) throw new Error(`Could not load the photo demo (${name}). Try again.`);
    const blob = await response.blob();
    if (!blob.size || blob.type.includes('text/html')) throw new Error(`The photo demo file ${name} is missing.`);
    return blob;
  }));
  const target = new Uint8Array(await blobs[2]!.arrayBuffer());
  if (countTargets(target) !== 1) throw new Error('The photo demo tracking data is invalid.');
  files[`${id}/picture.jpg`] = blobs[0]!;
  files[`${id}/motion.mp4`] = blobs[1]!;
  files[`${id}/depth.png`] = blobs[3]!;
  return {
    id,
    poster: posterSchema.parse({
      id, title: 'Mountain lake · photo demo', image: `${id}/picture.jpg`, aspect: 1.25,
      video: { src: `${id}/motion.mp4`, loop: true, entrance: { style: 'ink', duration: 3.4, lift: 0.1, flow: { mode: 'mixed', size: 1 } } },
      depth: { src: `${id}/depth.png`, amount: 0.045 },
      layers: [],
      room: { items: [
        { id: 'lake-motion', kind: 'video', src: `${id}/motion.mp4`, azimuth: 0, distance: 2.5, width: 1.3 },
        { id: 'original-photo', kind: 'image', src: `${id}/picture.jpg`, azimuth: 55, distance: 3, width: 1.3 },
      ] },
    }),
    files, target, updatedAt: Date.now(),
  };
}
