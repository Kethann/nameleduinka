import { useEffect, useState } from 'react';

/** True after `ms` without any touch, click, key or mouse movement; false again on the next one. */
export function useIdle(ms = 3000): boolean {
  const [idle, setIdle] = useState(false);
  useEffect(() => {
    let timer = window.setTimeout(() => setIdle(true), ms);
    const wake = () => {
      setIdle(false);
      window.clearTimeout(timer);
      timer = window.setTimeout(() => setIdle(true), ms);
    };
    const events = ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchstart', 'focusin'] as const;
    for (const e of events) window.addEventListener(e, wake, { passive: true, capture: true });
    return () => { window.clearTimeout(timer); for (const e of events) window.removeEventListener(e, wake, { capture: true }); };
  }, [ms]);
  return idle;
}
