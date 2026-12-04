import type { Entrance, Poster } from '../content/schema';

/** Old posters gain the ink entrance; card windows stay plain unless explicitly changed. */
export function entranceFor(poster: Pick<Poster, 'video'>): Entrance {
  return poster.video?.entrance ?? { style: poster.video?.rect ? 'none' : 'ink', duration: 1.8, lift: 0.06 };
}

const smooth = (x: number) => {
  const t = Math.min(1, Math.max(0, x));
  return t * t * (3 - 2 * t);
};

/** Pure animation state: pause/resume is controlled by the caller's playback clock. */
export function entranceAt(elapsed: number, settings: Entrance) {
  const progress = settings.style === 'none' ? 1 : Math.min(1, Math.max(0, elapsed / settings.duration));
  return {
    progress,
    lift: settings.style === 'none' ? 0 : settings.lift * smooth(progress),
    layers: smooth((progress - 0.12) / 0.78),
  };
}
