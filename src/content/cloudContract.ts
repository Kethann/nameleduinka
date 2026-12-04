import type { Poster } from './schema';

export const CLOUD_API = '/creator/api';
export const MAX_CLOUD_FILE = 24 * 1024 * 1024;
export const MAX_CLOUD_PROJECT = 48 * 1024 * 1024;
export const MAX_CLOUD_TARGET = 2 * 1024 * 1024;
export const MAX_CLOUD_PROJECTS = 10;
/** The online library's own space: every project slot at its full size. */
export const CLOUD_CAPACITY = MAX_CLOUD_PROJECTS * (MAX_CLOUD_PROJECT + MAX_CLOUD_TARGET);
/** Measured online storage, from the files actually stored. */
export interface CloudStorage {
  used: number;
  capacity: number;
  projectLimit: number;
  projects: { id: string; title: string; bytes: number; previousBytes: number }[];
  /** Unfinished uploads waiting for automatic cleanup. */
  other: number;
  /** False when the storage could not be listed (sizes unknown). */
  measured: boolean;
}
export interface CloudProject {
  id: string;
  title: string;
  revision: string;
  updatedAt: number;
}

export function posterPaths(p: Poster): string[] {
  return [...new Set([p.image, ...(p.video ? [p.video.src] : []), ...(p.depth ? [p.depth.src] : []),
    ...p.layers.map((l) => l.src), ...p.room.items.map((l) => l.src),
    ...(p.gallery?.clips ?? []).map((l) => l.src), ...(p.gallery?.photos ?? []).map((l) => l.src)])];
}

/** Cloud projects own every file; external URLs, dot segments and nested paths are not accepted. */
export function cloudPath(id: string, path: string): boolean {
  return path.startsWith(`${id}/`) && /^[a-zA-Z0-9_-]+\.[a-zA-Z0-9]{2,5}$/.test(path.slice(id.length + 1));
}

export function cloudMediaType(path: string): string | undefined {
  const ext = path.split('.').pop()?.toLowerCase();
  return ({ png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp',
    avif: 'image/avif', gif: 'image/gif', mp4: 'video/mp4', m4v: 'video/mp4',
    webm: 'video/webm', mov: 'video/quicktime' } as Record<string, string>)[ext ?? ''];
}
