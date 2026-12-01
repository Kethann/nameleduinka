import { describe, expect, it } from 'vitest';
import { applyChanges, extractJson, posterForAi } from '../src/ai/changes';
import { posterSchema, type Poster } from '../src/content/schema';
import { SAMPLE_RECIPE } from '../src/effects/recipe';

const poster: Poster = posterSchema.parse({
  id: 'p',
  title: 'P',
  image: 'p/poster.png',
  aspect: 1.5,
  video: { src: 'p/video.mp4' },
  layers: [{ id: 'star', kind: 'image', src: 'p/star.png', z: 0.2 }],
  room: { items: [{ id: 'card', kind: 'image', src: 'p/card.png' }] },
});

describe('AI changes are checked before they apply', () => {
  it('applies valid placement, motion and recipe changes', () => {
    const r = applyChanges(poster, {
      recipe: SAMPLE_RECIPE,
      layers: [{ id: 'star', x: 0.3, z: 0.5, motion: { preset: 'float', duration: 3 } }],
      room: [{ id: 'card', azimuth: 90 }],
    });
    expect(r.rejected).toEqual([]);
    expect(r.poster.layers[0]!.x).toBe(0.3);
    expect(r.poster.layers[0]!.motion.preset).toBe('float');
    expect(r.poster.room.items[0]!.azimuth).toBe(90);
    expect(r.poster.recipe?.effects.length).toBe(SAMPLE_RECIPE.effects.length);
  });

  it('never lets the AI swap media, invent layers or go out of range', () => {
    const r = applyChanges(poster, {
      layers: [
        { id: 'star', src: 'https://evil.example/x.png' },
        { id: 'ghost', x: 1 },
        { id: 'star', z: 99 },
      ],
      room: [{ id: 'card', kind: 'video' }],
      recipe: { version: 1, effects: [{ id: 'x', type: 'fireworks' }] },
    });
    expect(r.applied).toEqual([]);
    expect(r.rejected.length).toBeGreaterThanOrEqual(5);
    expect(r.poster).toEqual(poster);
  });

  it('pulls JSON out of chatty or fenced replies', () => {
    expect(extractJson('Sure!\n```json\n{"reply":"ok"}\n```')).toEqual({ reply: 'ok' });
    expect(extractJson('here {"a":{"b":1}} done')).toEqual({ a: { b: 1 } });
    expect(() => extractJson('no json here')).toThrow();
  });

  it('shows the AI no media URLs', () => {
    expect(JSON.stringify(posterForAi(poster))).not.toMatch(/\.png|\.mp4/);
  });
});
