import type { Poster } from './schema';
import type { GalleryText } from './gallerySettings';
import { abortable } from '../lib/abortable';
export interface PreparedGalleryExperience {
  poster: Poster; image: string; release: () => void;
  clips: { id: string; name: string; url: string; duration: number }[];
  photos: { id: string; name: string; url: string; image: HTMLImageElement }[];
  texts: GalleryText[];
  /** Pictures hung in the room by the decoration. */
  decor: { id: string; name: string; url: string; image: HTMLImageElement }[];
  /** The creator's own sound track, if any. */
  audio: { id: string; name: string; url: string }[];
  /** URL of the picture's saved depth map, or null (depth is then guessed from brightness). */
  depthMap: string | null;
  /** Set by the scanner: the compiled scan targets and this picture's index, for live tracking in Camera view. */
  tracking?: { targets: ArrayBuffer; index: number };
}

/**
 * Fully download every file, then decode the picture, each photo and a playable
 * frame of each video. A gallery may hold any mix of videos, photos and text.
 */
export async function prepareGalleryExperience(poster: Poster, signal: AbortSignal): Promise<PreparedGalleryExperience> {
  const urls: string[] = [];
  const release = () => { for (const url of urls.splice(0)) URL.revokeObjectURL(url); };
  try {
    const cache = new Map<string, string>();
    const fetchMedia = async (src: string) => {
      if (cache.has(src)) return cache.get(src)!;
      const response = await fetch(src, { signal });
      if (!response.ok) throw new Error(`Could not load the experience (HTTP ${response.status}). Try again.`);
      const blob = await response.blob(); signal.throwIfAborted();
      if (!blob.size) throw new Error('The experience has an empty media file.');
      const url = URL.createObjectURL(blob); urls.push(url); cache.set(src, url); return url;
    };
    const decodeVideo = async (url: string) => {
      const video = document.createElement('video'); video.preload = 'auto'; video.muted = true; video.playsInline = true;
      try {
        await new Promise<void>((resolve, reject) => {
          const cleanup = () => {
            video.removeEventListener('canplay', ready); video.removeEventListener('error', failed);
            signal.removeEventListener('abort', aborted); clearTimeout(timer);
          };
          const ready = () => { cleanup(); resolve(); };
          const failed = () => { cleanup(); reject(new Error('This video could not be decoded. Try a supported MP4 or WebM.')); };
          const aborted = () => { cleanup(); reject(signal.reason ?? new DOMException('Cancelled', 'AbortError')); };
          const timer = setTimeout(() => { cleanup(); reject(new Error('Video loading took too long. Try again.')); }, 30000);
          video.addEventListener('canplay', ready); video.addEventListener('error', failed);
          signal.addEventListener('abort', aborted, { once: true });
          video.src = url; video.load(); if (signal.aborted) aborted();
        });
      } finally { video.pause(); video.removeAttribute('src'); video.load(); }
    };
    const decodeImage = async (url: string) => {
      const image = new Image(); image.src = url; await abortable(image.decode(), signal); signal.throwIfAborted();
      return image;
    };

    // Sequential ownership prevents late sibling downloads leaking blob URLs on failure.
    const imageUrl = await fetchMedia(poster.image);
    await decodeImage(imageUrl);
    // Older AR posters opened in the gallery keep their main video as the only clip.
    const clipSources = poster.gallery ? poster.gallery.clips
      : poster.video ? [{ src: poster.video.src, name: poster.title }] : [];
    const clips = [];
    for (const [index, clip] of clipSources.entries()) {
      const url = await fetchMedia(clip.src);
      await decodeVideo(url);
      clips.push({ id: `${poster.id}-clip-${index}`, name: clip.name, url, duration: 12 });
    }
    const photos = [];
    for (const [index, photo] of (poster.gallery?.photos ?? []).entries()) {
      const url = await fetchMedia(photo.src);
      photos.push({ id: `${poster.id}-photo-${index}`, name: photo.name, url, image: await decodeImage(url) });
    }
    const decor = [];
    for (const [index, item] of (poster.gallery?.decor ?? []).entries()) {
      const url = await fetchMedia(item.src);
      decor.push({ id: `${poster.id}-decor-${index}`, name: item.name, url, image: await decodeImage(url) });
    }
    const audio = [];
    for (const [index, item] of (poster.gallery?.audio ?? []).entries()) {
      // A sound that cannot be fetched only loses the sound, never the experience.
      try { audio.push({ id: `${poster.id}-sound-${index}`, name: item.name, url: await fetchMedia(item.src) }); } catch { /* play without it */ }
    }
    let depthMap: string | null = null;
    // Like the sound: a missing depth picture only means depth is guessed from brightness.
    for (const item of (poster.gallery?.depthMap ?? []).slice(0, 1)) { try { depthMap = await fetchMedia(item.src); } catch { /* guess */ } }
    signal.throwIfAborted();
    return { poster, image: imageUrl, clips, photos, texts: poster.gallery?.texts ?? [], decor, audio, depthMap, release };
  } catch (error) { release(); throw error; }
}
