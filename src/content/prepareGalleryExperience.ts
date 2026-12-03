import type { Poster } from './schema';
import { abortable } from '../lib/abortable';
export interface PreparedGalleryExperience {
  poster: Poster; image: string; video: string; release: () => void;
  clips: { id: string; name: string; url: string; duration: number }[];
  photos: { id: string; name: string; url: string; image: HTMLImageElement }[];
}

/** Fully download both files, then decode the picture and a playable video frame. */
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
    // Sequential ownership prevents late sibling downloads leaking blob URLs on failure.
    const imageUrl = await fetchMedia(poster.image);
    const videoUrl = await fetchMedia(poster.video.src);
    const image = new Image(); image.src = imageUrl; await abortable(image.decode(), signal); signal.throwIfAborted();
    const decodeVideo = async (url: string) => {
    const video = document.createElement('video'); video.preload = 'auto'; video.muted = true; video.playsInline = true;
    try {
    await new Promise<void>((resolve, reject) => {
      const cleanup = () => {
        video!.removeEventListener('canplay', ready); video!.removeEventListener('error', failed);
        signal.removeEventListener('abort', aborted); clearTimeout(timer);
      };
      const ready = () => { cleanup(); resolve(); };
      const failed = () => { cleanup(); reject(new Error('This video could not be decoded. Try a supported MP4 or WebM.')); };
      const aborted = () => { cleanup(); reject(signal.reason ?? new DOMException('Cancelled', 'AbortError')); };
      const timer = setTimeout(() => { cleanup(); reject(new Error('Video loading took too long. Try again.')); }, 30000);
      video!.addEventListener('canplay', ready); video!.addEventListener('error', failed);
      signal.addEventListener('abort', aborted, { once: true });
      video!.src = url; video!.load(); if (signal.aborted) aborted();
    });
    } finally { video.pause(); video.removeAttribute('src'); video.load(); }
    };
    await decodeVideo(videoUrl);
    const clips = [];
    for (const [index, clip] of (poster.gallery?.clips ?? [{ src: poster.video.src, name: poster.title }]).entries()) {
      const url = await fetchMedia(clip.src);
      if (url !== videoUrl) await decodeVideo(url);
      clips.push({ id: `${poster.id}-clip-${index}`, name: clip.name, url, duration: 12 });
    }
    const photos = [];
    for (const [index, photo] of (poster.gallery?.photos ?? []).entries()) {
      const url = await fetchMedia(photo.src);
      const image = new Image(); image.src = url; await abortable(image.decode(), signal);
      photos.push({ id: `${poster.id}-photo-${index}`, name: photo.name, url, image });
    }
    signal.throwIfAborted();
    return { poster, image: imageUrl, video: videoUrl, clips, photos, release };
  } catch (error) { release(); throw error; }
}
