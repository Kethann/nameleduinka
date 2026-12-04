import { timeoutSignal } from '../lib/signals';
import { parsePoster } from './schema';
import { mergeTargets, countTargets } from './targets';
import type { LoadedContent } from './loader';

/** Older/static deployments have no API. Never treat an Access login page as project JSON. */
export async function loadCloudLibrary(): Promise<LoadedContent | null> {
  const response = await fetch(new URL('/api/library', document.baseURI), { cache: 'no-store', signal: timeoutSignal(15000) });
  if (response.status === 404 || response.headers.get('Content-Type')?.includes('text/html')) return null;
  if (!response.ok) throw new Error('The online picture library is unavailable. Please try again.');
  const json = await response.json() as { version: unknown; projects?: { poster: unknown; target: string }[] };
  if (json.version !== 1 || !Array.isArray(json.projects) || json.projects.length > 10) throw new Error('The online picture library is invalid.');
  if (!json.projects.length) return null;
  const entries = await Promise.all(json.projects.map(async (item) => {
    const parsed = parsePoster(item.poster);
    if (!parsed.ok || parsed.value.unlisted) throw new Error('An online project is invalid.');
    const url = new URL(item.target, document.baseURI);
    if (url.origin !== new URL(document.baseURI).origin || !url.pathname.startsWith('/api/media/')) throw new Error('Invalid online scan target.');
    const res = await fetch(url, { cache: 'no-cache', signal: timeoutSignal(30000) });
    if (!res.ok) throw new Error('An online scan target could not be loaded. Try again.');
    const bytes = new Uint8Array(await res.arrayBuffer());
    if (countTargets(bytes) !== 1) throw new Error('An online scan target is invalid.');
    return { poster: parsed.value, target: bytes };
  }));
  const targets = mergeTargets(entries.map((e) => e.target));
  return { manifest: { version: 1, targets: 'blob:cloud-targets', posters: entries.map((e) => e.poster) },
    targets: targets.buffer.slice(targets.byteOffset, targets.byteOffset + targets.byteLength) as ArrayBuffer };
}
