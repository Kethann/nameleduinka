import { useEffect, useState } from 'react';

/**
 * True after `ms` without any touch, click, key or mouse movement; false again on the next one.
 *
 * Waking is deferred until a tap has finished. Growing the controls while a finger is still down
 * moves the button under it, and phones then drop the click: a tap on a shrunk Pause/Play did nothing.
 */
export function useIdle(ms = 3000): boolean {
  const [idle, setIdle] = useState(false);
  useEffect(() => {
    let timer = window.setTimeout(() => setIdle(true), ms);
    let pending = 0;
    const restart = () => { window.clearTimeout(timer); timer = window.setTimeout(() => setIdle(true), ms); };
    const wakeNow = () => { window.clearTimeout(pending); setIdle(false); restart(); };
    // A press only keeps the controls awake; their size changes once the tap (and its click) is done.
    const hold = () => restart();
    const wakeAfterTap = () => { window.clearTimeout(pending); restart(); pending = window.setTimeout(wakeNow, 320); };
    const move = (e: PointerEvent) => { if (e.pointerType === 'mouse' && !e.buttons) wakeNow(); else restart(); };
    const options = { passive: true, capture: true } as const;
    window.addEventListener('pointerdown', hold, options);
    window.addEventListener('pointerup', wakeAfterTap, options);
    window.addEventListener('pointercancel', wakeAfterTap, options);
    window.addEventListener('pointermove', move, options);
    window.addEventListener('keydown', wakeNow, options);
    window.addEventListener('wheel', wakeNow, options);
    return () => {
      window.clearTimeout(timer); window.clearTimeout(pending);
      window.removeEventListener('pointerdown', hold, options);
      window.removeEventListener('pointerup', wakeAfterTap, options);
      window.removeEventListener('pointercancel', wakeAfterTap, options);
      window.removeEventListener('pointermove', move, options);
      window.removeEventListener('keydown', wakeNow, options);
      window.removeEventListener('wheel', wakeNow, options);
    };
  }, [ms]);
  return idle;
}
