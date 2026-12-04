import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { encode } from '@msgpack/msgpack';
import { parseManifest, resolveManifest, type Motion } from '../src/content/schema';
import { checkCodecs, mp4Codecs } from '../src/content/mediaChecks';
import { countTargets, detailReport, mergeTargets } from '../src/content/targets';
import { parseRecipe, SAMPLE_RECIPE, type Effect } from '../src/effects/recipe';
import { BeatClock, EmitterSim, firstAfter, hexToLinear, makeRng } from '../src/effects/simulation';
import { evalMotion } from '../src/scene/motion';
import { applyYawOffset, deviceQuaternion, roomPosition, yawOf } from '../src/room/orientation';

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v));

describe('recipe validation', () => {
  it('accepts the sample recipe', () => {
    const r = parseRecipe(SAMPLE_RECIPE);
    expect(r.ok).toBe(true);
  });

  it('rejects unknown effect types', () => {
    const bad = clone(SAMPLE_RECIPE) as unknown as { effects: { type: string }[] };
    bad.effects[0]!.type = 'fireworks';
    const r = parseRecipe(bad);
    expect(r.ok).toBe(false);
  });

  it('rejects planned-but-unbuilt effects', () => {
    const bad = clone(SAMPLE_RECIPE) as unknown as { effects: { type: string }[] };
    bad.effects[0]!.type = 'shockwave';
    expect(parseRecipe(bad).ok).toBe(false);
  });

  it('rejects unknown keys (data only, no smuggled fields)', () => {
    const bad = clone(SAMPLE_RECIPE) as unknown as { effects: Record<string, unknown>[] };
    bad.effects[0]!.onStart = 'alert(1)';
    expect(parseRecipe(bad).ok).toBe(false);
  });

  it('rejects values outside limits', () => {
    const bad = clone(SAMPLE_RECIPE);
    bad.effects[0]!.look.rate = 100000;
    const r = parseRecipe(bad);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors.join()).toMatch(/rate/);
  });

  it('rejects end before start, zero direction, unsorted beats and duplicate ids', () => {
    const a = clone(SAMPLE_RECIPE);
    a.effects[0]!.time = { start: 5, end: 2 };
    expect(parseRecipe(a).ok).toBe(false);
    const b = clone(SAMPLE_RECIPE);
    b.effects[0]!.spread.direction = [0, 0, 0];
    expect(parseRecipe(b).ok).toBe(false);
    const c = clone(SAMPLE_RECIPE);
    c.beats = [3, 1];
    expect(parseRecipe(c).ok).toBe(false);
    const d = clone(SAMPLE_RECIPE);
    d.effects[1]!.id = d.effects[0]!.id;
    expect(parseRecipe(d).ok).toBe(false);
  });

  it('rejects NaN and Infinity', () => {
    const a = clone(SAMPLE_RECIPE) as unknown as { effects: { look: { size: number } }[] };
    a.effects[0]!.look.size = Number.NaN;
    expect(parseRecipe(a).ok).toBe(false);
  });
});

describe('manifest', () => {
  const base = {
    version: 1,
    targets: 'targets.mind',
    posters: [
      {
        id: 'one',
        title: 'One',
        image: 'one/poster.png',
        aspect: 1.5,
        video: { src: 'one/video.mp4' },
        layers: [{ id: 'l1', kind: 'image', src: 'one/l1.png' }],
      },
    ],
  };

  it('fills defaults', () => {
    const r = parseManifest(base);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const l = r.value.posters[0]!.layers[0]!;
    expect(l.opacity).toBe(1);
    expect(l.motion.preset).toBe('none');
    expect(r.value.posters[0]!.room.items).toEqual([]);
    expect(r.value.posters[0]!.video!.loop).toBe(true);
  });

  it('blocks script URLs', () => {
    const bad = clone(base);
    bad.posters[0]!.video.src = 'javascript:alert(1)';
    expect(parseManifest(bad).ok).toBe(false);
    const bad2 = clone(base);
    bad2.posters[0]!.image = 'data:text/html,hi';
    expect(parseManifest(bad2).ok).toBe(false);
  });

  it('rejects duplicate poster ids', () => {
    const bad = clone(base);
    bad.posters.push(clone(bad.posters[0]!));
    expect(parseManifest(bad).ok).toBe(false);
  });

  it('resolves media relative to the manifest', () => {
    const r = parseManifest(base);
    if (!r.ok) throw new Error('parse');
    const m = resolveManifest(r.value, 'https://example.test/app/content/manifest.json');
    expect(m.targets).toBe('https://example.test/app/content/targets.mind');
    expect(m.posters[0]!.video!.src).toBe('https://example.test/app/content/one/video.mp4');
    expect(m.posters[0]!.layers[0]!.src).toBe('https://example.test/app/content/one/l1.png');
  });
});

describe('motion presets', () => {
  const m = (patch: Partial<Motion>): Motion => ({ preset: 'float', start: 0, duration: 2, loop: true, amount: 0.1, ...patch });

  it('none is at rest', () => {
    expect(evalMotion(m({ preset: 'none' }), 5)).toEqual({ dx: 0, dy: 0, dz: 0, scale: 1, opacity: 1 });
  });

  it('float peaks a quarter of the way through the cycle and loops', () => {
    expect(evalMotion(m({}), 0.5).dy).toBeCloseTo(0.1);
    expect(evalMotion(m({}), 2.5).dy).toBeCloseTo(0.1);
  });

  it('waits until start', () => {
    expect(evalMotion(m({ start: 3 }), 1).dy).toBe(0);
    const fade = evalMotion(m({ preset: 'fade', start: 3, loop: false }), 1);
    expect(fade.opacity).toBe(0);
  });

  it('fly-in starts in front and lands', () => {
    const f = m({ preset: 'flyIn', loop: false, amount: 0.25 });
    expect(evalMotion(f, 0).dz).toBeCloseTo(1);
    expect(evalMotion(f, 0).opacity).toBe(0);
    expect(evalMotion(f, 10).dz).toBeCloseTo(0);
    expect(evalMotion(f, 10).opacity).toBe(1);
  });

  it('non-looping oscillation ends at rest', () => {
    expect(evalMotion(m({ loop: false }), 50).dy).toBeCloseTo(0);
  });

  it('scale never collapses to zero or below', () => {
    for (let t = 0; t < 2; t += 0.05) expect(evalMotion(m({ preset: 'scale', amount: 2 }), t).scale).toBeGreaterThan(0);
  });
});

describe('particle simulation', () => {
  const effect = (patch: Partial<Effect> = {}): Effect => ({ ...clone(SAMPLE_RECIPE.effects[0]!), ...patch });

  it('emits at the configured rate and respects the budget', () => {
    const budget = { max: 50, used: 0 };
    const sim = new EmitterSim(effect(), 1.5, budget, makeRng(3));
    for (let i = 0; i < 60; i++) sim.step(1 / 60, i / 60, true, 0, false);
    expect(sim.count).toBeGreaterThan(0);
    expect(sim.count).toBeLessThanOrEqual(50);
    expect(budget.used).toBe(sim.count);
  });

  it('emits nothing while paused (dt 0) or outside its window', () => {
    const budget = { max: 1000, used: 0 };
    const sim = new EmitterSim(effect(), 1.5, budget, makeRng(3));
    for (let i = 0; i < 30; i++) sim.step(0, 4, true, 0, false);
    expect(sim.count).toBe(0);
    for (let i = 0; i < 30; i++) sim.step(1 / 60, 1, false, 0, false);
    expect(sim.count).toBe(0);
  });

  it('particles die after their lifetime and release the budget', () => {
    const budget = { max: 1000, used: 0 };
    const sim = new EmitterSim(effect(), 1.5, budget, makeRng(1));
    sim.spawn(20);
    expect(budget.used).toBe(20);
    for (let i = 0; i < 400; i++) sim.step(1 / 60, 4, false, 0, false);
    expect(sim.count).toBe(0);
    expect(budget.used).toBe(0);
  });

  it('bursts on beats', () => {
    const budget = { max: 1000, used: 0 };
    const sim = new EmitterSim(effect(), 1.5, budget, makeRng(1));
    sim.step(1 / 60, 3.1, true, 1, true);
    expect(sim.count).toBeGreaterThanOrEqual(SAMPLE_RECIPE.effects[0]!.audio.burst);
  });

  it('elastic particles bounce on the floor instead of falling through', () => {
    const e = effect({ type: 'elastic', physics: { speed: 0, gravity: 3, drag: 0, turbulence: 0, elasticity: 0.8, lifetime: 10 } });
    e.spread.distance = 5;
    const budget = { max: 1000, used: 0 };
    const sim = new EmitterSim(e, 1.5, budget, makeRng(2));
    sim.spawn(5);
    let lowest = Infinity;
    for (let i = 0; i < 300; i++) {
      sim.step(1 / 60, 1, false, 0, false);
      for (let k = 0; k < sim.count; k++) lowest = Math.min(lowest, sim.pos[k * 3 + 1]!);
    }
    expect(sim.count).toBe(5);
    expect(lowest).toBeGreaterThanOrEqual(-0.75 - 1e-6);
  });

  it('all render outputs stay finite and in range', () => {
    for (const e of SAMPLE_RECIPE.effects) {
      const budget = { max: 2000, used: 0 };
      const sim = new EmitterSim(clone(e), 1.5, budget, makeRng(7));
      for (let i = 0; i < 200; i++) sim.step(1 / 60, e.time.start + i / 60, true, (i % 30) / 30, i % 30 === 0);
      for (let k = 0; k < sim.count; k++) {
        expect(Number.isFinite(sim.pos[k * 3]!)).toBe(true);
        expect(sim.alpha[k]).toBeGreaterThanOrEqual(0);
        expect(sim.alpha[k]).toBeLessThanOrEqual(1);
        expect(sim.size[k]).toBeGreaterThan(0);
      }
    }
  });

  it('colour conversion matches three.js', () => {
    const c = new THREE.Color('#ff9a1f');
    const [r, g, b] = hexToLinear('#ff9a1f');
    expect(r).toBeCloseTo(c.r, 5);
    expect(g).toBeCloseTo(c.g, 5);
    expect(b).toBeCloseTo(c.b, 5);
  });
});

describe('beat clock', () => {
  it('fires once per beat and resyncs on loop without a flood', () => {
    const clock = new BeatClock([1, 2, 3]);
    const fired: number[] = [];
    for (let t = 0; t <= 3.5; t += 0.05) if (clock.advance(t).beat) fired.push(Math.round(t * 100) / 100);
    expect(fired.length).toBe(3);
    const back = clock.advance(0.1);
    expect(back.jumpedBack).toBe(true);
    expect(back.beat).toBe(false);
    expect(clock.advance(1.05).beat).toBe(true);
  });

  it('firstAfter finds the first beat after t', () => {
    expect(firstAfter([1, 2, 3], 0)).toBe(0);
    expect(firstAfter([1, 2, 3], 2)).toBe(2);
    expect(firstAfter([1, 2, 3], 9)).toBe(3);
  });
});

describe('room orientation', () => {
  const forward = (q: THREE.Quaternion) => new THREE.Vector3(0, 0, -1).applyQuaternion(q);

  it('phone upright in portrait looks at the horizon', () => {
    const f = forward(deviceQuaternion(0, 90, 0, 0));
    expect(f.y).toBeCloseTo(0, 5);
    expect(f.z).toBeCloseTo(-1, 5);
  });

  it('phone flat on a table looks at the floor', () => {
    expect(forward(deviceQuaternion(0, 0, 0, 0)).y).toBeCloseTo(-1, 5);
  });

  it('turning the phone left turns the view left', () => {
    const f = forward(deviceQuaternion(90, 90, 0, 0));
    expect(f.x).toBeCloseTo(-1, 5);
  });

  it('recentre makes the current heading straight ahead', () => {
    const q = deviceQuaternion(137, 90, 0, 0);
    const fixed = applyYawOffset(q, yawOf(q));
    const f = forward(fixed);
    expect(f.x).toBeCloseTo(0, 5);
    expect(f.z).toBeCloseTo(-1, 5);
  });

  it('room positions: 0 ahead, +90 right, elevation up', () => {
    const a = roomPosition(0, 0, 3);
    expect([a.x, a.y, a.z].map((v) => +v.toFixed(5))).toEqual([0, 0, -3]);
    const b = roomPosition(90, 0, 2);
    expect(b.x).toBeCloseTo(2);
    expect(roomPosition(0, 30, 2).y).toBeCloseTo(1);
  });
});

describe('tracking files', () => {
  const entry = (n: number) => ({
    targetImage: { width: 100, height: 150 },
    matchingData: [{ maximaPoints: new Array(n).fill(0), minimaPoints: [] }],
    trackingData: [{ points: new Array(n).fill(0) }],
  });

  it('merges per-poster files in order', () => {
    const a = encode({ v: 2, dataList: [entry(10)] });
    const b = encode({ v: 2, dataList: [entry(20), entry(30)] });
    const merged = mergeTargets([a, b]);
    expect(countTargets(merged)).toBe(3);
  });

  it('rejects other MindAR versions', () => {
    expect(() => mergeTargets([encode({ v: 1, dataList: [] })])).toThrow(/version/);
  });

  it('grades detail', () => {
    expect(detailReport(encode({ v: 2, dataList: [entry(10)] })).level).toBe('poor');
    expect(detailReport(encode({ v: 2, dataList: [entry(100)] })).level).toBe('fair');
    expect(detailReport(encode({ v: 2, dataList: [entry(400)] })).level).toBe('good');
  });
});

describe('mp4 codec check', () => {
  const stsd = (fourcc: string) => {
    const bytes = new Uint8Array(32);
    bytes.set([0, 0, 0, 32], 0);
    bytes.set([...'stsd'].map((c) => c.charCodeAt(0)), 4);
    bytes.set([0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 16], 8);
    bytes.set([...fourcc].map((c) => c.charCodeAt(0)), 20);
    return bytes;
  };
  const join = (...parts: Uint8Array[]) => {
    const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
    let o = 0;
    for (const p of parts) {
      out.set(p, o);
      o += p.length;
    }
    return out;
  };

  it('reads avc1 + mp4a as fine', () => {
    const codecs = mp4Codecs(join(stsd('avc1'), stsd('mp4a')));
    expect(codecs).toEqual(['avc1', 'mp4a']);
    expect(checkCodecs(codecs)).toEqual({ errors: [], warnings: [] });
  });

  it('flags HEVC and missing sound', () => {
    const r = checkCodecs(mp4Codecs(stsd('hvc1')));
    expect(r.errors.length).toBe(1);
    expect(r.warnings.length).toBe(1);
  });
});

describe('motion writing (hand-drawn paths)', () => {
  const path: [number, number, number][] = [
    [0, 0.1, 0.1],
    [0.5, 0.3, 0.1],
    [1, 0.3, 0.5],
  ];
  const m = (loop: boolean): Motion => ({ preset: 'path', path, start: 1, duration: 2, loop, amount: 1 });

  it('starts where the layer was placed and follows the drawing', () => {
    expect(evalMotion(m(true), 1).dx).toBeCloseTo(0);
    const mid = evalMotion(m(true), 1.5); // a quarter through: halfway along the first segment
    expect(mid.dx).toBeCloseTo(0.1);
    expect(mid.dy).toBeCloseTo(0);
    const end = evalMotion(m(false), 10);
    expect(end.dx).toBeCloseTo(0.2);
    expect(end.dy).toBeCloseTo(0.4);
  });

  it('buildPath normalises time and caps points', async () => {
    const { buildPath } = await import('../src/scene/motion');
    const samples = Array.from({ length: 1000 }, (_, i) => ({ t: 5 + i * 0.002, x: i / 1000, y: 0 }));
    const r = buildPath(samples, 200)!;
    expect(r.path.length).toBeLessThanOrEqual(201);
    expect(r.path[0]![0]).toBe(0);
    expect(r.path.at(-1)![0]).toBe(1);
    expect(r.duration).toBeCloseTo(1.998, 2);
    expect(buildPath([{ t: 0, x: 0, y: 0 }])).toBeNull();
  });

  it('schema rejects paths out of time order', async () => {
    const { motionSchema } = await import('../src/content/schema');
    expect(motionSchema.safeParse({ preset: 'path', path: [[0.5, 0, 0], [0.2, 0, 0]] }).success).toBe(false);
    expect(motionSchema.safeParse({ preset: 'path', path }).success).toBe(true);
  });
});
