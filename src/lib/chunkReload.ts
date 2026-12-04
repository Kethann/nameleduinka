/**
 * After a deploy the old build's code files are gone. A tab opened before the
 * deploy then fails to load a lazy part (MindAR, the editor), and the server
 * answers with the page instead ("MIME type text/html"). Reloading once picks
 * up the new build. A short time guard in sessionStorage makes sure a truly
 * broken file can never cause a reload loop.
 */
const KEY = 'arx-chunk-reload-at';
const GUARD_MS = 30_000;

interface Store { getItem(key: string): string | null; setItem(key: string, value: string): void }

/** Reloads unless one already happened in the last 30 s. Returns whether it reloaded. */
export function reloadForNewBuild(store: Store | null, reload: () => void, now = Date.now()): boolean {
  if (!store) return false; // No way to remember: never risk a loop.
  try {
    const last = Number(store.getItem(KEY) ?? 0);
    if (Number.isFinite(last) && now - last >= 0 && now - last < GUARD_MS) return false;
    store.setItem(KEY, String(now));
  } catch {
    return false;
  }
  reload();
  return true;
}

function sessionStore(): Store | null {
  try { return window.sessionStorage; } catch { return null; }
}

/** Call once at startup. Vite fires `vite:preloadError` when any lazy import fails. */
export function installChunkReload(target: Pick<Window, 'addEventListener'> = window, reload = () => window.location.reload()) {
  target.addEventListener('vite:preloadError', () => { reloadForNewBuild(sessionStore(), reload); });
}
