import { lazy, Suspense, useEffect, useState } from 'react';
import { LiquidPaintVfx } from './features/liquid-paint-vfx/LiquidPaintVfx';
import { Viewer } from './ui/Viewer';

// The creator tools are only loaded when someone opens them.
const Editor = lazy(() => import('./ui/editor/Editor'));

function useHashRoute() {
  const [hash, setHash] = useState(() => location.hash);
  useEffect(() => {
    const on = () => setHash(location.hash);
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  return hash;
}

export function App() {
  const hash = useHashRoute();
  if (hash.startsWith('#/editor')) {
    return (
      <Suspense fallback={<div className="panel center"><p>Loading the creator…</p></div>}>
        <Editor />
      </Suspense>
    );
  }
  const gift = /^#\/gift\/([a-z0-9-]{1,64})$/.exec(hash)?.[1];
  if (gift) return <Viewer key={'gift-' + gift} giftId={gift} />;
  return <LiquidPaintVfx />;
}
