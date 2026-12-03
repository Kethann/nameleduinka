// Direct website entries; old hash bookmarks still work. No authentication implied.
export function resolveAppRoute(pathname: string, hash: string) {
  if (hash) return hash;
  const path = pathname.replace(/\/+$/, '') || '/';
  if (path === '/creator' || path === '/cretor') return '#/editor';
  if (path === '/creator/gallery') return '#/editor/gallery';
  return '#/';
}
