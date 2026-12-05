import { timeoutSignal } from '../lib/signals';
import { fitsOnDevice } from '../lib/deviceStorage';
import { MAX_CLOUD_FILE } from './cloudContract';
import { draftProblems, draftsToManifest, getDraft, saveDraft, type Draft } from './drafts';
import { prepareGalleryExperience } from './prepareGalleryExperience';
import type { GallerySettings, GalleryText, GalleryViewMode } from './gallerySettings';
import { posterSchema } from './schema';
import { compactDecor } from './roomDecor';
import { compileTarget } from './targets';

interface Media { url: string; name: string }
export interface GallerySnapshot {
  id?: string;
  title: string;
  artwork: Blob;
  aspect?: number;
  settings: GallerySettings;
  defaultMode: GalleryViewMode;
  clips: Media[];
  photos: Media[];
  texts: GalleryText[];
  /** Pictures the room decoration may use; only the ones in use are saved. */
  decor?: Media[];
  /** The creator's own sound track (one). */
  audio?: Media[];
  /** Measure the picture's depth with the on-device model (the creator turns this on). */
  measureDepth?: boolean;
}

/** Compile and save an independent, scanner-ready experience; never partially save. */
export async function finalizeGallery(snapshot: GallerySnapshot, progress: (percent: number) => void): Promise<Draft> {
  if (!snapshot.clips.length && !snapshot.photos.length && !snapshot.texts.length) {
    throw new Error('Add at least one layer before finalizing: a video, a picture or some text.');
  }
  const existing = snapshot.id ? await getDraft(snapshot.id) : undefined;
  if (snapshot.id && !existing?.poster.gallery) throw new Error('The saved gallery is missing. Save a new experience instead.');
  const id = existing?.id ?? `gallery-${crypto.randomUUID()}`;
  if (!snapshot.artwork.size || snapshot.artwork.size > 24 * 1024 * 1024) throw new Error('Choose a target image smaller than 24 MB.');
  const imageExtension = ({ 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/avif': 'avif',
    'image/gif': 'gif', 'image/bmp': 'bmp', 'image/svg+xml': 'svg' } as Record<string, string>)[snapshot.artwork.type] ?? 'png';
  const imagePath = `${id}/picture.${imageExtension}`;
  const files: Record<string, Blob> = { [imagePath]: snapshot.artwork };
  const copy = async (media: Media[], kind: string) => {
    return Promise.all(media.map(async (item, index) => {
      const response = await fetch(item.url);
      if (!response.ok) throw new Error(`Could not save ${item.name}.`);
      const blob = await response.blob();
      if (!blob.size) throw new Error(`${item.name} is empty.`);
      if (blob.size > MAX_CLOUD_FILE) throw new Error(`${item.name} is larger than 95 MB. Choose a smaller file.`);
      const extensions: Record<string, string> = {
        'video/mp4': 'mp4', 'video/webm': 'webm', 'video/quicktime': 'mov', 'video/ogg': 'ogv',
        'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif',
        'image/avif': 'avif', 'image/svg+xml': 'svg', 'image/bmp': 'bmp',
        'audio/mpeg': 'mp3', 'audio/mp3': 'mp3', 'audio/mp4': 'm4a', 'audio/x-m4a': 'm4a', 'audio/aac': 'aac',
        'audio/wav': 'wav', 'audio/x-wav': 'wav', 'audio/wave': 'wav', 'audio/ogg': 'ogg', 'audio/opus': 'opus', 'audio/webm': 'ogg',
      };
      const fromName = /\.(mp3|m4a|aac|wav|ogg|oga|opus)$/i.exec(item.name)?.[1]?.toLowerCase();
      const ext = extensions[blob.type.split(';')[0]!] ?? (kind === 'clip' ? 'mp4' : kind === 'sound' ? fromName ?? 'mp3' : 'png');
      const src = `${id}/${kind}-${index}.${ext}`;
      files[src] = blob;
      return { src, name: item.name.slice(0, 200) };
    }));
  };
  const room = compactDecor(snapshot.settings.roomDecor ?? [], snapshot.decor ?? []);
  // These jobs are independent. Starting them together keeps a multi-layer save responsive.
  const clipsPromise = copy(snapshot.clips, 'clip');
  const photosPromise = copy(snapshot.photos, 'photo');
  const decorPromise = copy(room.images, 'decor');
  const audioPromise = copy((snapshot.audio ?? []).slice(0, 1), 'sound');
  const targetPromise = compileTarget(snapshot.artwork, progress);
  // Real depth of the picture, measured once here (free on-device model) so viewers never run the model.
  // Optional: if it cannot be measured (offline, old device) the particles guess depth from brightness.
  const depthMap: { src: string; name: string }[] = [];
  if (snapshot.measureDepth === true) {
    try {
      progress(1);
      const { estimateDepth } = await import('../analysis/depth');
      // Never let a slow first download hold up saving for long.
      const depth = await Promise.race([estimateDepth(snapshot.artwork),
        // Depth is an enhancement, never a reason to keep a creator waiting.
        new Promise<never>((_, reject) => setTimeout(() => reject(new Error('depth timeout')), 12000))]);
      const src = `${id}/depth.png`;
      files[src] = depth.png; depthMap.push({ src, name: 'depth.png' });
    } catch { /* keep the brightness guess */ }
  }
  const [clips, photos, decor, audio, target] = await Promise.all([
    clipsPromise, photosPromise, decorPromise, audioPromise, targetPromise,
  ]);
  const settings = { ...snapshot.settings, roomDecor: room.decor };
  const poster = posterSchema.parse({
    id, title: snapshot.title.trim(), image: imagePath, aspect: snapshot.aspect ?? 1.25,
    // The first clip doubles as the legacy AR video; picture/text-only galleries have none.
    video: clips[0] ? { src: clips[0].src } : undefined,
    gallery: { settings, defaultMode: snapshot.defaultMode, mode: 'mixed', clips, photos, texts: snapshot.texts, decor, audio, depthMap },
  });
  const draft: Draft = { id, poster, files, target: target.data, updatedAt: Date.now() };
  const problems = draftProblems(draft);
  if (problems.length) throw new Error(problems.join(' '));
  const pack = draftsToManifest([draft])!;
  try {
    const ready = await prepareGalleryExperience(pack.manifest.posters[0]!, timeoutSignal(90000));
    ready.release();
  } finally { pack.release(); }
  // No limit on how many projects: only the device's own free space counts.
  const bytes = Object.values(files).reduce((a, f) => a + f.size, 0) + target.data.length;
  if (!(await fitsOnDevice(bytes))) throw new Error('This device is out of storage space. Remove a saved project or free up space, then try again.');
  await saveDraft(draft);
  return draft;
}
