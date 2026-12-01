import type { Effect } from './recipe';

/**
 * Particle simulation for one recipe effect. Plain typed arrays, no three.js,
 * so it can be unit tested. Units are poster widths and seconds.
 */

export interface Budget {
  max: number;
  used: number;
}

export type Rng = () => number;

/** Small deterministic generator (mulberry32) so tests are repeatable. */
export function makeRng(seed = 1): Rng {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** sRGB hex to linear RGB, matching three.js colour management. */
export function hexToLinear(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16);
  const c = (v: number) => {
    const s = v / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return [c((n >> 16) & 255), c((n >> 8) & 255), c(n & 255)];
}

export class EmitterSim {
  readonly effect: Effect;
  readonly capacity: number;
  count = 0;

  // Per particle state.
  readonly pos: Float32Array;
  readonly vel: Float32Array;
  readonly age: Float32Array;
  readonly life: Float32Array;
  readonly seed: Float32Array;

  // Per particle render outputs.
  readonly color: Float32Array;
  readonly size: Float32Array;
  readonly alpha: Float32Array;

  private readonly origin: [number, number, number];
  private readonly dir: [number, number, number];
  private readonly t1: [number, number, number];
  private readonly t2: [number, number, number];
  private readonly cosCone: number;
  private readonly colors: [number, number, number][];
  private readonly floorY: number;
  private readonly halfHeight: number;
  private emitCarry = 0;

  constructor(
    effect: Effect,
    /** Poster height / width. */
    aspect: number,
    private readonly budget: Budget,
    private readonly rng: Rng = Math.random,
  ) {
    this.effect = effect;
    const { look, physics, audio } = effect;
    const steady = Math.ceil(look.rate * physics.lifetime * 1.25);
    this.capacity = Math.max(1, Math.min(budget.max, steady + audio.burst * 3 + 8));

    const n = this.capacity;
    this.pos = new Float32Array(n * 3);
    this.vel = new Float32Array(n * 3);
    this.age = new Float32Array(n);
    this.life = new Float32Array(n);
    this.seed = new Float32Array(n);
    this.color = new Float32Array(n * 3);
    this.size = new Float32Array(n);
    this.alpha = new Float32Array(n);

    this.halfHeight = aspect / 2;
    this.floorY = -aspect / 2;
    this.origin = [effect.origin.u - 0.5, (0.5 - effect.origin.v) * aspect, 0.004];

    const [dx, dy, dz] = effect.spread.direction;
    const len = Math.hypot(dx, dy, dz) || 1;
    this.dir = [dx / len, dy / len, dz / len];
    // Two axes perpendicular to the direction, for sampling the cone.
    const helper: [number, number, number] = Math.abs(this.dir[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
    this.t1 = normalize(cross(this.dir, helper));
    this.t2 = cross(this.dir, this.t1);
    this.cosCone = Math.cos((effect.spread.cone * Math.PI) / 180);
    this.colors = look.colors.map(hexToLinear);
  }

  /** Remove every particle (on loop or seek). */
  clear() {
    this.budget.used -= this.count;
    this.count = 0;
    this.emitCarry = 0;
  }

  spawn(n: number, speedMul = 1) {
    const { physics, spread } = this.effect;
    const rng = this.rng;
    for (let k = 0; k < n; k++) {
      if (this.count >= this.capacity || this.budget.used >= this.budget.max) return;
      const i = this.count++;
      this.budget.used++;
      // Uniform direction inside the cone.
      const cosT = 1 - rng() * (1 - this.cosCone);
      const sinT = Math.sqrt(Math.max(0, 1 - cosT * cosT));
      const phi = rng() * Math.PI * 2;
      const a = sinT * Math.cos(phi);
      const b = sinT * Math.sin(phi);
      const speed = physics.speed * speedMul * (0.7 + 0.6 * rng());
      const i3 = i * 3;
      for (let c = 0; c < 3; c++) {
        this.vel[i3 + c] = (this.dir[c]! * cosT + this.t1[c]! * a + this.t2[c]! * b) * speed;
      }
      this.vel[i3 + 2]! *= spread.depth;
      // Small jitter so particles do not all start on one pixel.
      this.pos[i3] = this.origin[0] + (rng() - 0.5) * 0.02;
      this.pos[i3 + 1] = this.origin[1] + (rng() - 0.5) * 0.02;
      this.pos[i3 + 2] = this.origin[2];
      this.age[i] = 0;
      this.life[i] = physics.lifetime * (0.75 + 0.5 * rng());
      this.seed[i] = rng();
    }
  }

  /**
   * Advance the simulation.
   * @param dt real seconds since the last frame (0 while the video is paused)
   * @param active the video clock is inside this effect's time window
   * @param pulse 0..1, strength of the most recent beat
   * @param beat a beat was crossed this frame
   */
  step(dt: number, time: number, active: boolean, pulse: number, beat: boolean) {
    const { physics, look, audio, spread, type } = this.effect;

    if (active && dt > 0) {
      this.emitCarry += look.rate * dt;
      const whole = Math.floor(this.emitCarry);
      this.emitCarry -= whole;
      if (whole > 0) this.spawn(whole, 1 + audio.speedBoost * pulse);
    }
    if (active && beat && audio.burst > 0) this.spawn(audio.burst, 1 + audio.speedBoost);

    const drag = Math.exp(-physics.drag * dt);
    const turb = physics.turbulence;
    const maxDist = spread.distance;
    const [ox, oy, oz] = this.origin;
    const elastic = type === 'elastic' || type === 'droplets';
    const e = physics.elasticity;

    let i = 0;
    while (i < this.count) {
      const i3 = i * 3;
      this.age[i]! += dt;
      let x = this.pos[i3]!;
      let y = this.pos[i3 + 1]!;
      let z = this.pos[i3 + 2]!;
      const dist = Math.hypot(x - ox, y - oy, z - oz);
      if (this.age[i]! >= this.life[i]! || dist > maxDist * 1.15) {
        this.kill(i);
        continue; // the last particle moved into slot i
      }

      let vx = this.vel[i3]!;
      let vy = this.vel[i3 + 1]!;
      let vz = this.vel[i3 + 2]!;
      vy -= physics.gravity * dt;
      if (turb > 0 && dt > 0) {
        const s = this.seed[i]! * 6.283;
        vx += turb * dt * Math.sin(y * 7 + time * 1.3 + s);
        vy += turb * dt * Math.sin(z * 7 + time * 1.7 + s * 2);
        vz += turb * dt * Math.sin(x * 7 + time * 1.1 + s * 3) * spread.depth;
      }
      vx *= drag;
      vy *= drag;
      vz *= drag;
      x += vx * dt;
      y += vy * dt;
      z += vz * dt;

      if (elastic) {
        // Bounce on a floor level with the poster's bottom edge...
        if (y < this.floorY && vy < 0) {
          y = this.floorY;
          vy = -vy * e;
          vx *= 0.6 + 0.4 * e;
          vz *= 0.6 + 0.4 * e;
        }
        // ...and off the poster surface itself.
        if (z < 0 && vz < 0 && Math.abs(x) <= 0.5 && Math.abs(y) <= this.halfHeight) {
          z = 0;
          vz = -vz * e;
        }
      }

      this.pos[i3] = x;
      this.pos[i3 + 1] = y;
      this.pos[i3 + 2] = z;
      this.vel[i3] = vx;
      this.vel[i3 + 1] = vy;
      this.vel[i3 + 2] = vz;

      this.shade(i, Math.hypot(x - ox, y - oy, z - oz), pulse);
      i++;
    }
  }

  private shade(i: number, dist: number, pulse: number) {
    const { look, audio, spread, type } = this.effect;
    const f = Math.min(1, this.age[i]! / this.life[i]!);

    // Colour over lifetime.
    const cols = this.colors;
    const pos = f * (cols.length - 1);
    const k = Math.min(cols.length - 2, Math.floor(pos));
    const i3 = i * 3;
    if (cols.length === 1) {
      this.color.set(cols[0]!, i3);
    } else {
      const w = pos - Math.max(0, k);
      const c0 = cols[Math.max(0, k)]!;
      const c1 = cols[Math.max(0, k) + 1]!;
      this.color[i3] = c0[0] + (c1[0] - c0[0]) * w;
      this.color[i3 + 1] = c0[1] + (c1[1] - c0[1]) * w;
      this.color[i3 + 2] = c0[2] + (c1[2] - c0[2]) * w;
    }

    let a: number;
    let s = look.size;
    switch (type) {
      case 'embers': {
        const flicker = 0.75 + 0.25 * Math.sin(this.age[i]! * 22 + this.seed[i]! * 40);
        a = Math.min(1, f * 10) * (1 - f) ** 1.2 * flicker;
        s *= 1 - 0.5 * f;
        break;
      }
      case 'smoke':
        a = Math.sin(Math.PI * f);
        s *= 0.5 + 1.5 * f;
        break;
      case 'elastic':
      case 'droplets':
        a = f > 0.85 ? (1 - f) / 0.15 : 1;
        break;
      case 'paint':
        a = 0; // drawn by the fluid surface, never as particles
        break;
    }
    // Fade out as particles approach the edge of their allowed space.
    const edge = spread.distance;
    if (dist > edge * 0.8) a *= Math.max(0, 1 - (dist - edge * 0.8) / (edge * 0.35));

    this.alpha[i] = Math.max(0, Math.min(1, a * look.opacity));
    this.size[i] = s * (1 + audio.sizeBoost * pulse);
  }

  private kill(i: number) {
    const last = --this.count;
    this.budget.used--;
    if (i === last) return;
    const i3 = i * 3;
    const l3 = last * 3;
    this.pos.copyWithin(i3, l3, l3 + 3);
    this.vel.copyWithin(i3, l3, l3 + 3);
    this.color.copyWithin(i3, l3, l3 + 3);
    this.age[i] = this.age[last]!;
    this.life[i] = this.life[last]!;
    this.seed[i] = this.seed[last]!;
    this.size[i] = this.size[last]!;
    this.alpha[i] = this.alpha[last]!;
  }
}

/** Shared beat clock: works out beat crossings and the pulse from the video time. */
export class BeatClock {
  private idx = 0;
  private lastBeat = -Infinity;
  private lastT = 0;

  constructor(private readonly beats: readonly number[]) {}

  /** Returns whether a beat was crossed since the last call, and the current pulse (0..1). */
  advance(t: number): { beat: boolean; pulse: number; jumpedBack: boolean } {
    let jumpedBack = false;
    if (t < this.lastT - 0.25 || t > this.lastT + 1) {
      // Looped, or seeked: resynchronise without firing every skipped beat.
      jumpedBack = t < this.lastT;
      this.idx = firstAfter(this.beats, t);
      this.lastBeat = this.idx > 0 ? this.beats[this.idx - 1]! : -Infinity;
      this.lastT = t;
      return { beat: false, pulse: 0, jumpedBack };
    }
    let beat = false;
    while (this.idx < this.beats.length && this.beats[this.idx]! <= t) {
      beat = true;
      this.lastBeat = this.beats[this.idx]!;
      this.idx++;
    }
    this.lastT = t;
    const since = t - this.lastBeat;
    return { beat, pulse: since >= 0 && since < 1 ? Math.exp(-since * 8) : 0, jumpedBack };
  }
}

export function firstAfter(arr: readonly number[], t: number): number {
  let lo = 0;
  let hi = arr.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (arr[mid]! <= t) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

function cross(a: readonly number[], b: readonly number[]): [number, number, number] {
  return [a[1]! * b[2]! - a[2]! * b[1]!, a[2]! * b[0]! - a[0]! * b[2]!, a[0]! * b[1]! - a[1]! * b[0]!];
}

function normalize(v: [number, number, number]): [number, number, number] {
  const l = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / l, v[1] / l, v[2] / l];
}
