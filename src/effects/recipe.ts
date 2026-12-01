import { z } from 'zod';

/**
 * Effect recipe format.
 *
 * A recipe is plain data: an AI (or a person) picks effects from our library
 * and sets their values; the player turns that data into particles in sync with
 * the poster video. Recipes never contain code. Every object is strict, so an
 * unknown effect type or an unexpected key is rejected, and every number has a
 * hard range so a bad value cannot overload a phone.
 *
 * Space: poster widths. The poster is 1 wide, centred on the origin, x to the
 * right, y up, z towards the viewer.
 */

/**
 * Effects that exist in the library today. Add a type here only once the player supports it.
 *
 * - embers: glowing sparks with motion-blur streaks
 * - smoke: soft, wispy, rotating puffs
 * - elastic: lit 3D balls that bounce off the floor and the poster
 * - droplets: lit 3D paint drops that stretch as they fly and splash down
 * - paint: GPU fluid on the poster surface. The artwork itself swirls and smears
 *   like wet paint (with raised, glossy relief), fresh paint is injected, it drips
 *   with gravity and heals back to the clean poster over `lifetime` seconds.
 *   Fields: origin = where strokes start, spread.direction/cone = stroke direction,
 *   look.size = brush radius, look.rate = strokes per second, look.opacity = how
 *   much new colour is added (0 = only move the artwork), physics.speed = stroke
 *   force, drag = how fast motion settles, turbulence = swirl, gravity = drips,
 *   spread.depth = relief height.
 */
export const EFFECT_TYPES = ['embers', 'smoke', 'elastic', 'droplets', 'paint'] as const;
export type EffectType = (typeof EFFECT_TYPES)[number];

/** Effects named in the plan that are not built yet. Listed so editors and AI prompts can say so. */
export const PLANNED_EFFECT_TYPES = [
  'sparks', 'dust', 'rain', 'ribbons', 'shards', 'light-burst', 'shockwave',
] as const;

const num = (min: number, max: number) => z.number().finite().min(min).max(max);
const hexColor = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Colour must look like #ff8800');

export const effectSchema = z
  .strictObject({
    id: z.string().min(1).max(64),
    type: z.enum(EFFECT_TYPES),
    /** Seconds on the video clock. */
    time: z
      .strictObject({ start: num(0, 600), end: num(0, 600) })
      .refine((t) => t.end > t.start, 'time.end must be after time.start'),
    /** Where it begins on the poster: u 0 = left edge, 1 = right; v 0 = top, 1 = bottom. */
    origin: z.strictObject({ u: num(0, 1), v: num(0, 1) }),
    spread: z.strictObject({
      /** Main direction, poster space. Normalised by the player; must not be all zero. */
      direction: z
        .tuple([num(-1, 1), num(-1, 1), num(-1, 1)])
        .refine((d) => Math.hypot(d[0], d[1], d[2]) > 0.01, 'direction must not be zero'),
      /** Half-angle of the emission cone, degrees. */
      cone: num(0, 180),
      /** Particles fade out past this distance from the origin (poster widths). */
      distance: num(0.05, 5),
      /** Multiplier on movement towards or away from the viewer (z). 0 keeps effects flat on the poster. */
      depth: num(0, 3),
    }),
    look: z.strictObject({
      /** Colour over lifetime: first is birth, last is death. */
      colors: z.array(hexColor).min(1).max(4),
      /** Particle size in poster widths. */
      size: num(0.002, 0.3),
      /** Particles emitted per second while active. */
      rate: num(0, 400),
      /** 0 = flat, 1 = bright soft glow. */
      glow: num(0, 1),
      opacity: num(0, 1),
    }),
    physics: z.strictObject({
      /** Starting speed, poster widths per second. */
      speed: num(0, 5),
      /** Downward pull. Negative values make particles rise (smoke). */
      gravity: num(-5, 5),
      /** Air resistance per second. */
      drag: num(0, 10),
      /** Random wandering strength. */
      turbulence: num(0, 5),
      /** Bounciness for elastic particles: 0 = stops dead, 1 = no energy lost. */
      elasticity: num(0, 1),
      /** Seconds each particle lives. */
      lifetime: num(0.1, 10),
    }),
    audio: z
      .strictObject({
        /** Size pulse on each beat: 0 = none, 1 = doubles briefly. */
        sizeBoost: num(0, 3),
        /** Extra launch speed for particles born right after a beat. */
        speedBoost: num(0, 3),
        /** Extra particles fired on each beat. */
        burst: z.number().int().min(0).max(200),
      })
      .default({ sizeBoost: 0, speedBoost: 0, burst: 0 }),
  });

export const recipeSchema = z.strictObject({
  version: z.literal(1),
  /** Beat times in seconds, from audio analysis. Sorted ascending. */
  beats: z
    .array(num(0, 600))
    .max(4000)
    .default([])
    .refine((b) => b.every((t, i) => i === 0 || t >= b[i - 1]!), 'beats must be sorted ascending'),
  effects: z.array(effectSchema).max(32),
});

export type Effect = z.infer<typeof effectSchema>;
export type Recipe = z.infer<typeof recipeSchema>;

export type ParseResult<T> = { ok: true; value: T } | { ok: false; errors: string[] };

/** Validate untrusted recipe data (from an AI, a file or the editor). */
export function parseRecipe(input: unknown): ParseResult<Recipe> {
  const r = recipeSchema.safeParse(input);
  if (r.success) {
    const ids = new Set<string>();
    for (const e of r.data.effects) {
      if (ids.has(e.id)) return { ok: false, errors: [`effects: duplicate id "${e.id}"`] };
      ids.add(e.id);
    }
    return { ok: true, value: r.data };
  }
  return { ok: false, errors: formatIssues(r.error) };
}

export function formatIssues(error: z.ZodError): string[] {
  return error.issues.slice(0, 20).map((i) => {
    const path = i.path.length ? i.path.join('.') : '(root)';
    return `${path}: ${i.message}`;
  });
}

/** A hand-written example: a fire burst at 3 s becomes embers flying towards the viewer. */
export const SAMPLE_RECIPE: Recipe = {
  version: 1,
  beats: [1, 2, 3, 4, 5, 6, 7],
  effects: [
    {
      id: 'embers-burst',
      type: 'embers',
      time: { start: 3, end: 7.5 },
      origin: { u: 0.5, v: 0.62 },
      spread: { direction: [0, 0.6, 1], cone: 35, distance: 1.6, depth: 1 },
      look: { colors: ['#fff3b0', '#ff9a1f', '#d9310b', '#3a0a00'], size: 0.018, rate: 90, glow: 0.9, opacity: 1 },
      physics: { speed: 0.55, gravity: -0.05, drag: 0.6, turbulence: 0.6, elasticity: 0, lifetime: 2.4 },
      audio: { sizeBoost: 0.6, speedBoost: 0.4, burst: 25 },
    },
    {
      id: 'smoke-rise',
      type: 'smoke',
      time: { start: 3.5, end: 8 },
      origin: { u: 0.5, v: 0.55 },
      spread: { direction: [0, 1, 0.3], cone: 25, distance: 1.2, depth: 0.6 },
      look: { colors: ['#4a4744', '#1e1d1c'], size: 0.09, rate: 7, glow: 0, opacity: 0.2 },
      physics: { speed: 0.12, gravity: -0.08, drag: 0.4, turbulence: 0.25, elasticity: 0, lifetime: 3.5 },
      audio: { sizeBoost: 0, speedBoost: 0, burst: 0 },
    },
    {
      id: 'paint-swirl',
      type: 'paint',
      time: { start: 2.6, end: 6.5 },
      origin: { u: 0.5, v: 0.5 },
      spread: { direction: [0.3, 1, 0], cone: 120, distance: 1, depth: 1 },
      look: { colors: ['#ff7a18', '#ffd23f', '#d7263d'], size: 0.07, rate: 6, glow: 0, opacity: 0.35 },
      physics: { speed: 0.9, gravity: 0.4, drag: 1.2, turbulence: 1.2, elasticity: 0, lifetime: 2.5 },
      audio: { sizeBoost: 0.5, speedBoost: 0.6, burst: 3 },
    },
    {
      id: 'paint-drops',
      type: 'droplets',
      time: { start: 3, end: 6 },
      origin: { u: 0.5, v: 0.48 },
      spread: { direction: [0, 0.8, 1], cone: 50, distance: 2, depth: 1 },
      look: { colors: ['#ffb000', '#ff5a1f', '#b3001b'], size: 0.035, rate: 10, glow: 0, opacity: 1 },
      physics: { speed: 0.9, gravity: 1.6, drag: 0.2, turbulence: 0.1, elasticity: 0.25, lifetime: 2.2 },
      audio: { sizeBoost: 0.3, speedBoost: 0.5, burst: 8 },
    },
    {
      id: 'bouncy-drops',
      type: 'elastic',
      time: { start: 0.5, end: 3 },
      origin: { u: 0.5, v: 0.2 },
      spread: { direction: [0, 0.4, 1], cone: 40, distance: 2, depth: 0.8 },
      look: { colors: ['#7df9ff', '#3c6dff'], size: 0.03, rate: 14, glow: 0.3, opacity: 1 },
      physics: { speed: 0.6, gravity: 1.4, drag: 0.1, turbulence: 0, elasticity: 0.65, lifetime: 3 },
      audio: { sizeBoost: 0.3, speedBoost: 0, burst: 4 },
    },
  ],
};
