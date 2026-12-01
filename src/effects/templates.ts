import type { Effect, EffectType } from './recipe';

/**
 * Ready-made effects for one-tap adding in the creator. Each looks good as it
 * is; creators can still fine-tune them (or ask the AI assistant).
 */
export const EFFECT_TEMPLATES: Record<EffectType, { label: string; icon: string; make: () => Omit<Effect, 'id' | 'time'> }> = {
  embers: {
    label: 'Embers',
    icon: '🔥',
    make: () => ({
      type: 'embers',
      origin: { u: 0.5, v: 0.6 },
      spread: { direction: [0, 0.6, 1], cone: 40, distance: 1.6, depth: 1 },
      look: { colors: ['#fff3b0', '#ff9a1f', '#d9310b', '#3a0a00'], size: 0.016, rate: 70, glow: 0.9, opacity: 1 },
      physics: { speed: 0.5, gravity: -0.05, drag: 0.6, turbulence: 0.6, elasticity: 0, lifetime: 2.2 },
      audio: { sizeBoost: 0.6, speedBoost: 0.4, burst: 20 },
    }),
  },
  smoke: {
    label: 'Smoke',
    icon: '💨',
    make: () => ({
      type: 'smoke',
      origin: { u: 0.5, v: 0.55 },
      spread: { direction: [0, 1, 0.3], cone: 25, distance: 1.2, depth: 0.6 },
      look: { colors: ['#4a4744', '#1e1d1c'], size: 0.09, rate: 7, glow: 0, opacity: 0.2 },
      physics: { speed: 0.12, gravity: -0.08, drag: 0.4, turbulence: 0.25, elasticity: 0, lifetime: 3.5 },
      audio: { sizeBoost: 0, speedBoost: 0, burst: 0 },
    }),
  },
  elastic: {
    label: 'Bouncy balls',
    icon: '🫧',
    make: () => ({
      type: 'elastic',
      origin: { u: 0.5, v: 0.25 },
      spread: { direction: [0, 0.4, 1], cone: 40, distance: 2, depth: 0.8 },
      look: { colors: ['#7df9ff', '#3c6dff'], size: 0.03, rate: 10, glow: 0.3, opacity: 1 },
      physics: { speed: 0.6, gravity: 1.4, drag: 0.1, turbulence: 0, elasticity: 0.65, lifetime: 3 },
      audio: { sizeBoost: 0.3, speedBoost: 0, burst: 4 },
    }),
  },
  droplets: {
    label: 'Paint drops',
    icon: '💧',
    make: () => ({
      type: 'droplets',
      origin: { u: 0.5, v: 0.45 },
      spread: { direction: [0, 0.8, 1], cone: 50, distance: 2, depth: 1 },
      look: { colors: ['#ffb000', '#ff5a1f', '#b3001b'], size: 0.035, rate: 8, glow: 0, opacity: 1 },
      physics: { speed: 0.9, gravity: 1.6, drag: 0.2, turbulence: 0.1, elasticity: 0.25, lifetime: 2.2 },
      audio: { sizeBoost: 0.3, speedBoost: 0.5, burst: 8 },
    }),
  },
  paint: {
    label: 'Living paint',
    icon: '🎨',
    make: () => ({
      type: 'paint',
      origin: { u: 0.5, v: 0.5 },
      spread: { direction: [1, 0.3, 0], cone: 160, distance: 1, depth: 0.8 },
      look: { colors: ['#ff7a18', '#ffd23f', '#d7263d'], size: 0.08, rate: 4, glow: 0, opacity: 0.25 },
      physics: { speed: 0.7, gravity: 0.3, drag: 1, turbulence: 1.2, elasticity: 0, lifetime: 2.2 },
      audio: { sizeBoost: 0.4, speedBoost: 0.5, burst: 2 },
    }),
  },
};

/** A new effect of this kind across the whole video, with an id not already taken. */
export function newEffect(type: EffectType, duration: number, taken: { id: string }[]): Effect {
  let n = 1;
  while (taken.some((e) => e.id === `${type}-${n}`)) n++;
  const end = Math.max(0.5, Math.min(600, Number.isFinite(duration) && duration > 0 ? duration : 10));
  return { id: `${type}-${n}`, time: { start: 0, end: Math.round(end * 100) / 100 }, ...EFFECT_TEMPLATES[type].make() };
}
