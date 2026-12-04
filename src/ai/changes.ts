import { layerSchema, posterSchema, roomItemSchema, type Poster } from '../content/schema';
import { EFFECT_TYPES, parseRecipe, PLANNED_EFFECT_TYPES } from '../effects/recipe';

/**
 * What an AI (the in-app assistant, or Claude Code through the MCP server) may
 * change, and the checks every change passes before it is applied. AI output is
 * data only: unknown ids, unknown fields and out-of-range values are rejected,
 * and media files can never be added or swapped by an AI.
 */

export interface ProposedChanges {
  /** Full replacement effect recipe, or null/undefined to leave effects alone. */
  recipe?: unknown;
  /** Placement/motion edits for existing layers, by id. */
  layers?: unknown[];
  /** Placement/motion edits for existing room items, by id. */
  room?: unknown[];
}

const LAYER_FIELDS = ['x', 'y', 'z', 'width', 'rotation', 'opacity', 'motion'] as const;
const ROOM_FIELDS = ['azimuth', 'elevation', 'distance', 'width', 'opacity', 'sound', 'motion'] as const;

export interface ApplyResult {
  poster: Poster;
  applied: string[];
  rejected: string[];
}

export function applyChanges(poster: Poster, changes: ProposedChanges): ApplyResult {
  const applied: string[] = [];
  const rejected: string[] = [];
  let next: Poster = poster;

  if (changes.recipe !== undefined && changes.recipe !== null) {
    const r = parseRecipe(changes.recipe);
    if (r.ok) {
      next = { ...next, recipe: r.value };
      applied.push(`effects: ${r.value.effects.length} (${r.value.effects.map((e) => e.type).join(', ') || 'none'})`);
    } else {
      rejected.push(...r.errors.map((e) => `recipe ${e}`));
    }
  }

  if (Array.isArray(changes.layers)) {
    const layers = [...next.layers];
    for (const raw of changes.layers) {
      const patch = raw as Record<string, unknown> | null;
      const id = typeof patch?.id === 'string' ? patch.id : null;
      const i = id ? layers.findIndex((l) => l.id === id) : -1;
      if (!patch || i < 0) {
        rejected.push(`layer "${String(patch?.id)}" does not exist (AI can only move existing layers)`);
        continue;
      }
      const extra = Object.keys(patch).filter((k) => k !== 'id' && !(LAYER_FIELDS as readonly string[]).includes(k));
      if (extra.length) {
        rejected.push(`layer "${id}": cannot change ${extra.join(', ')}`);
        continue;
      }
      const merged = layerSchema.safeParse({ ...layers[i], ...patch, id, src: layers[i]!.src, kind: layers[i]!.kind });
      if (!merged.success) {
        rejected.push(`layer "${id}": ${merged.error.issues.map((x) => `${x.path.join('.')} ${x.message}`).join('; ')}`);
        continue;
      }
      layers[i] = merged.data;
      applied.push(`layer ${id}`);
    }
    next = { ...next, layers };
  }

  if (Array.isArray(changes.room)) {
    const items = [...next.room.items];
    for (const raw of changes.room) {
      const patch = raw as Record<string, unknown> | null;
      const id = typeof patch?.id === 'string' ? patch.id : null;
      const i = id ? items.findIndex((it) => it.id === id) : -1;
      if (!patch || i < 0) {
        rejected.push(`room item "${String(patch?.id)}" does not exist`);
        continue;
      }
      const extra = Object.keys(patch).filter((k) => k !== 'id' && !(ROOM_FIELDS as readonly string[]).includes(k));
      if (extra.length) {
        rejected.push(`room item "${id}": cannot change ${extra.join(', ')}`);
        continue;
      }
      const merged = roomItemSchema.safeParse({ ...items[i], ...patch, id, src: items[i]!.src, kind: items[i]!.kind });
      if (!merged.success) {
        rejected.push(`room item "${id}": ${merged.error.issues.map((x) => `${x.path.join('.')} ${x.message}`).join('; ')}`);
        continue;
      }
      items[i] = merged.data;
      applied.push(`room item ${id}`);
    }
    next = { ...next, room: { items } };
  }

  // Belt and braces: the whole poster must still be valid.
  const whole = posterSchema.safeParse(next);
  if (!whole.success) {
    return { poster, applied: [], rejected: [...rejected, 'result was not a valid poster; nothing applied'] };
  }
  return { poster: whole.data, applied, rejected };
}

/** Pull the first JSON object out of a model reply (tolerates code fences and chatter around it). */
export function extractJson(text: string): unknown {
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(text)?.[1];
  const candidate = fenced ?? text;
  const start = candidate.indexOf('{');
  const end = candidate.lastIndexOf('}');
  if (start < 0 || end <= start) throw new Error('The AI did not reply with JSON.');
  return JSON.parse(candidate.slice(start, end + 1));
}

/** The poster as the AI sees it: no media URLs, just ids, kinds and placement. */
export function posterForAi(p: Poster) {
  return {
    id: p.id,
    title: p.title,
    aspect: p.aspect,
    video: { loop: p.video?.loop ?? true },
    depth3d: p.depth ? { amount: p.depth.amount } : null,
    layers: p.layers.map(({ src: _src, ...rest }) => rest),
    recipe: p.recipe ?? null,
    room: p.room.items.map(({ src: _src, ...rest }) => rest),
  };
}

/** Plain-language description of the library and units, shared by the assistant and the MCP server. */
export const LIBRARY_SPEC = `
SPACE AND UNITS
- Poster space: the poster is 1 unit wide, centred at 0,0. x right, y up, z towards the viewer.
  Height = aspect (height/width). Top edge y = +aspect/2, bottom y = -aspect/2.
- Layers: x, y (-5..5), z depth (-5..5; positive = in front of the poster, negative = behind),
  width (0.01..10, in poster widths), rotation (-360..360 degrees), opacity (0..1).
- Room items (shown around the viewer after "Enter experience"): azimuth -180..180 degrees
  (0 = straight ahead where the poster was, positive = right), elevation -80..80, distance 0.5..20 m,
  width 0.1..20 m, opacity 0..1, sound true/false (only the first sound video plays with sound).
- Motion (layers and room items): {"preset": "none"|"float"|"drift"|"scale"|"fade"|"flyIn"|"path",
  "start": seconds 0..600 on the video clock, "duration": 0.1..60, "loop": bool, "amount": 0..2,
  "path": optional [[t 0..1, x, y], ...] for preset "path" (offsets in poster widths, t ascending)}.

EFFECT RECIPE (replaces all effects): {"version": 1, "beats": [seconds ascending], "effects": [...]}
Each effect has exactly these keys (all required except audio):
{"id": "unique-name", "type": one of ${EFFECT_TYPES.map((t) => `"${t}"`).join(', ')},
 "time": {"start": s, "end": s (> start, both 0..600)},
 "origin": {"u": 0..1 left->right, "v": 0..1 top->bottom},
 "spread": {"direction": [x,y,z each -1..1, not all 0], "cone": 0..180 degrees, "distance": 0.05..5, "depth": 0..3},
 "look": {"colors": ["#rrggbb", 1-4 colours, birth->death], "size": 0.002..0.3, "rate": 0..400 per second, "glow": 0..1, "opacity": 0..1},
 "physics": {"speed": 0..5, "gravity": -5..5 (negative rises), "drag": 0..10, "turbulence": 0..5, "elasticity": 0..1, "lifetime": 0.1..10},
 "audio": {"sizeBoost": 0..3, "speedBoost": 0..3, "burst": integer 0..200}}
Effect types:
- embers: glowing sparks with motion streaks (fire, magic). Typical: size 0.012-0.02, rate 40-100, glow 0.8-1, gravity slightly negative.
- smoke: soft wispy puffs. Keep subtle: size 0.06-0.1, rate 4-8, opacity 0.15-0.25, gravity negative.
- elastic: glossy 3D balls that bounce. size 0.02-0.04, gravity 1-2, elasticity 0.5-0.8.
- droplets: glossy 3D paint drops that stretch as they fly. size 0.025-0.04, gravity 1-2.
- paint: the poster itself flows like wet paint; adds colour where look.opacity > 0 (keep 0-0.4).
  size = brush radius 0.05-0.1, rate = strokes/s 2-8, turbulence = swirl 0.8-1.6, lifetime = how long until it heals.
Not available yet (never use): ${PLANNED_EFFECT_TYPES.join(', ')}.
Max 32 effects. Fewer, well-timed effects look better than many.
`.trim();

export const RESPONSE_FORMAT = `
Reply with ONE JSON object and nothing else:
{"reply": "short plain-language answer for the creator",
 "recipe": <full recipe object to replace the effects, or null to keep them>,
 "layers": [{"id": "<existing layer id>", ...only the fields to change...}],
 "room": [{"id": "<existing room item id>", ...only the fields to change...}]}
You can only change existing layers and room items (by id) and the recipe. You cannot add media files.
If the request needs something you cannot do, say so in "reply" and change nothing.
`.trim();
