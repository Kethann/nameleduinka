import { useEffect, useRef, useState } from 'react';

/**
 * A progress value that glides towards its target instead of jumping between
 * steps, and keeps inching forward while a step is still running (so it never
 * looks stuck), without ever reaching the next step early.
 */
export function useSmoothProgress(target: number, creepTo = target): number {
  const [value, setValue] = useState(target);
  const shown = useRef(target);
  const goal = useRef({ target, creepTo, since: performance.now() });
  useEffect(() => { goal.current = { target, creepTo: Math.max(target, creepTo), since: performance.now() }; }, [target, creepTo]);
  useEffect(() => {
    let frame = 0;
    let last = performance.now();
    const tick = (now: number) => {
      const dt = Math.min(0.1, (now - last) / 1000); last = now;
      const g = goal.current;
      // Creep: approaches creepTo slowly while the step lasts (never passing it).
      const waited = (now - g.since) / 1000;
      const aim = g.target + (g.creepTo - g.target) * (1 - Math.exp(-waited / 6));
      // Going back (a new scan) is immediate; going forward eases.
      shown.current = aim < shown.current - 0.2 ? aim : shown.current + (aim - shown.current) * (1 - Math.exp(-dt * 3));
      setValue((v) => (Math.abs(v - shown.current) > 0.002 ? shown.current : v));
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, []);
  return value;
}
