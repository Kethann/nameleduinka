import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { PaintSurface } from './paint';
import type { Recipe } from './recipe';
import { BeatClock, EmitterSim, type Budget } from './simulation';

// ---------------------------------------------------------------------------
// Sprite particles (embers, smoke): camera-facing quads, one per particle,
// stretched along their motion on screen so fast embers leave real streaks.

const spriteVertex = /* glsl */ `
attribute vec3 iPos;
attribute vec3 iVel;
attribute vec3 iColor;
attribute float iSize;
attribute float iAlpha;
attribute float iSeed;
attribute float iAge;
uniform float uStretch;
uniform int uStyle;
varying vec2 vUv;
varying vec3 vColor;
varying float vAlpha;
varying float vSeed;
varying float vAge;
void main() {
  vec4 mv = modelViewMatrix * vec4(iPos, 1.0);
  float modelScale = length(modelViewMatrix[0].xyz);
  vec3 mvVel = (modelViewMatrix * vec4(iVel, 0.0)).xyz;
  float speed = length(mvVel.xy) / max(modelScale, 1e-6);
  vec2 dir = length(mvVel.xy) > 1e-6 ? normalize(mvVel.xy) : vec2(0.0, 1.0);
  if (uStyle == 1) {
    // Smoke: slow rotation instead of streaks.
    float a = iSeed * 6.283 + iAge * (iSeed - 0.5) * 1.2;
    dir = vec2(cos(a), sin(a));
    speed = 0.0;
  }
  vec2 side = vec2(-dir.y, dir.x);
  float w = iSize * modelScale;
  float len = w + speed * uStretch * modelScale;
  mv.xy += side * position.x * w + dir * position.y * len;
  gl_Position = projectionMatrix * mv;
  vUv = position.xy + 0.5;
  vColor = iColor;
  vAlpha = iAlpha;
  vSeed = iSeed;
  vAge = iAge;
}`;

const spriteFragment = /* glsl */ `
uniform float uGlow;
uniform int uStyle; // 0 embers, 1 smoke
varying vec2 vUv;
varying vec3 vColor;
varying float vAlpha;
varying float vSeed;
varying float vAge;

float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), u.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), u.x), u.y);
}
float fbm(vec2 p) {
  float v = 0.0, a = 0.5;
  for (int i = 0; i < 4; i++) { v += a * noise(p); p *= 2.03; a *= 0.5; }
  return v;
}

void main() {
  vec2 p = vUv - 0.5;
  float r = length(p) * 2.0;
  if (r > 1.0) discard;
  vec3 colour = vColor;
  float a;
  if (uStyle == 1) {
    // Wispy smoke: noise that slowly churns, soft edges.
    float n = fbm(vUv * 3.0 + vec2(vSeed * 17.0, vAge * 0.35));
    a = smoothstep(1.0, 0.15, r) * smoothstep(0.25, 0.75, n);
    colour *= 0.8 + 0.4 * n;
  } else {
    // Ember: hot white core fading to its colour, soft glow halo.
    float core = 1.0 - smoothstep(0.0, 0.45, r);
    float halo = pow(1.0 - r, 2.2);
    a = mix(1.0 - smoothstep(0.5, 1.0, r), halo, uGlow);
    colour = mix(colour, vec3(1.0, 0.95, 0.8), core * 0.6) * (1.0 + uGlow * 1.5 * core);
  }
  gl_FragColor = vec4(colour, a * vAlpha);
  #include <colorspace_fragment>
}`;

class SpriteView {
  readonly mesh: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial>;
  private readonly attrs: THREE.InstancedBufferAttribute[];

  constructor(readonly sim: EmitterSim) {
    const g = new THREE.InstancedBufferGeometry();
    const quad = new THREE.PlaneGeometry(1, 1);
    g.index = quad.index;
    g.setAttribute('position', quad.getAttribute('position'));
    const mk = (arr: Float32Array, size: number) =>
      new THREE.InstancedBufferAttribute(arr, size).setUsage(THREE.DynamicDrawUsage);
    this.attrs = [
      mk(sim.pos, 3),
      mk(sim.vel, 3),
      mk(sim.color, 3),
      mk(sim.size, 1),
      mk(sim.alpha, 1),
      mk(sim.seed, 1),
      mk(sim.age, 1),
    ];
    ['iPos', 'iVel', 'iColor', 'iSize', 'iAlpha', 'iSeed', 'iAge'].forEach((n, i) => g.setAttribute(n, this.attrs[i]!));
    g.instanceCount = 0;
    const smoke = sim.effect.type === 'smoke';
    const material = new THREE.ShaderMaterial({
      uniforms: {
        uGlow: { value: sim.effect.look.glow },
        uStyle: { value: smoke ? 1 : 0 },
        uStretch: { value: smoke ? 0 : 0.045 },
      },
      vertexShader: spriteVertex,
      fragmentShader: spriteFragment,
      transparent: true,
      depthWrite: false,
      blending: smoke ? THREE.NormalBlending : THREE.AdditiveBlending,
    });
    this.mesh = new THREE.Mesh(g, material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = smoke ? 1 : 3;
  }

  sync() {
    const n = this.sim.count;
    this.mesh.geometry.instanceCount = n;
    this.mesh.visible = n > 0;
    if (n === 0) return;
    for (const a of this.attrs) {
      a.clearUpdateRanges();
      a.addUpdateRange(0, n * a.itemSize);
      a.needsUpdate = true;
    }
  }

  dispose() {
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
    this.mesh.removeFromParent();
  }
}

// ---------------------------------------------------------------------------
// Solid particles (elastic balls, paint droplets): real lit 3D meshes with
// glossy, clear-coated reflections. Droplets stretch along their motion.

const envCache = new WeakMap<THREE.WebGLRenderer, THREE.Texture>();
/** A soft studio environment for reflections, made once per renderer. */
export function studioEnvironment(renderer: THREE.WebGLRenderer): THREE.Texture {
  let env = envCache.get(renderer);
  if (!env) {
    const pmrem = new THREE.PMREMGenerator(renderer);
    const room = new RoomEnvironment();
    env = pmrem.fromScene(room, 0.04).texture;
    room.traverse((o) => {
      const m = o as THREE.Mesh;
      m.geometry?.dispose();
      (m.material as THREE.Material | undefined)?.dispose?.();
    });
    pmrem.dispose();
    envCache.set(renderer, env);
  }
  return env;
}

const UP = new THREE.Vector3(0, 1, 0);

class SolidView {
  readonly mesh: THREE.InstancedMesh<THREE.SphereGeometry, THREE.MeshPhysicalMaterial>;
  private readonly m = new THREE.Matrix4();
  private readonly q = new THREE.Quaternion();
  private readonly p = new THREE.Vector3();
  private readonly s = new THREE.Vector3();
  private readonly v = new THREE.Vector3();
  private readonly c = new THREE.Color();
  private readonly droplet: boolean;

  constructor(readonly sim: EmitterSim) {
    this.droplet = sim.effect.type === 'droplets';
    const material = new THREE.MeshPhysicalMaterial({
      color: 0xffffff,
      roughness: this.droplet ? 0.12 : 0.22,
      metalness: 0,
      clearcoat: 1,
      clearcoatRoughness: 0.08,
      envMapIntensity: 1.1,
      emissive: new THREE.Color(0x000000),
    });
    this.mesh = new THREE.InstancedMesh(new THREE.SphereGeometry(0.5, 16, 12), material, sim.capacity);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.count = 0;
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 2;
    // Create the colour buffer up front.
    this.mesh.setColorAt(0, this.c.setRGB(1, 1, 1));
  }

  attachEnvironment(renderer: THREE.WebGLRenderer) {
    if (!this.mesh.material.envMap) {
      this.mesh.material.envMap = studioEnvironment(renderer);
      this.mesh.material.needsUpdate = true;
    }
  }

  sync() {
    const sim = this.sim;
    const n = sim.count;
    for (let i = 0; i < n; i++) {
      const i3 = i * 3;
      this.p.set(sim.pos[i3]!, sim.pos[i3 + 1]!, sim.pos[i3 + 2]!);
      // Shrink as they fade (drops evaporate) rather than turning see-through.
      const r = sim.size[i]! * Math.sqrt(sim.alpha[i]!);
      if (this.droplet) {
        this.v.set(sim.vel[i3]!, sim.vel[i3 + 1]!, sim.vel[i3 + 2]!);
        const speed = this.v.length();
        const stretch = 1 + Math.min(0.9, speed * 0.6);
        if (speed > 1e-4) this.q.setFromUnitVectors(UP, this.v.divideScalar(speed));
        else this.q.identity();
        this.s.set(r / Math.sqrt(stretch), r * stretch, r / Math.sqrt(stretch));
      } else {
        this.q.identity();
        this.s.set(r, r, r);
      }
      this.m.compose(this.p, this.q, this.s);
      this.mesh.setMatrixAt(i, this.m);
      this.mesh.setColorAt(i, this.c.setRGB(sim.color[i3]!, sim.color[i3 + 1]!, sim.color[i3 + 2]!));
    }
    this.mesh.count = n;
    this.mesh.visible = n > 0;
    if (n > 0) {
      this.mesh.instanceMatrix.clearUpdateRanges();
      this.mesh.instanceMatrix.addUpdateRange(0, n * 16);
      this.mesh.instanceMatrix.needsUpdate = true;
      if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
    }
  }

  dispose() {
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
    this.mesh.dispose();
    this.mesh.removeFromParent();
  }
}

type View = SpriteView | SolidView;

/**
 * Plays a recipe in poster space. The video clock decides what is active and
 * when beats land; real frame time drives the motion, so particles stay smooth
 * even where a browser updates `currentTime` in coarse steps.
 */
export class RecipePlayer {
  readonly group = new THREE.Group();
  private readonly views: View[] = [];
  private readonly paint: PaintSurface | null = null;
  private readonly clock: BeatClock;
  private readonly budget: Budget;
  private lit = false;

  constructor(
    recipe: Recipe,
    aspect: number,
    particleBudget: number,
    /** The poster video, which the paint surface pushes around like wet paint. */
    videoTexture: THREE.Texture | null,
    quality: 'low' | 'high',
    /** Where the video sits on the print (gift cards); paint flows only there. */
    videoRect?: { x: number; y: number; width: number; height: number },
  ) {
    this.budget = { max: particleBudget, used: 0 };
    this.clock = new BeatClock(recipe.beats);
    for (const e of recipe.effects) {
      if (e.type === 'paint') continue;
      const sim = new EmitterSim(e, aspect, this.budget);
      const view = e.type === 'elastic' || e.type === 'droplets' ? new SolidView(sim) : new SpriteView(sim);
      this.views.push(view);
      this.group.add(view.mesh);
      if (view instanceof SolidView) this.lit = true;
    }
    const paintEffects = recipe.effects.filter((e) => e.type === 'paint');
    if (paintEffects.length > 0 && videoTexture) {
      const paintAspect = videoRect ? videoRect.height / videoRect.width : aspect;
      this.paint = new PaintSurface(paintEffects, paintAspect, videoTexture, quality);
      if (videoRect) {
        this.paint.mesh.position.x = videoRect.x;
        this.paint.mesh.position.y = videoRect.y;
        this.paint.mesh.scale.set(videoRect.width, videoRect.width, 1);
      }
      this.group.add(this.paint.mesh);
    }
    if (this.lit) {
      // Lights for the solid particles, travelling with the poster.
      const hemi = new THREE.HemisphereLight(0xffffff, 0x3a3440, 0.9);
      const key = new THREE.DirectionalLight(0xffffff, 1.6);
      key.position.set(-0.6, 1.2, 1.4);
      this.group.add(hemi, key);
    }
  }

  get particleCount() {
    return this.budget.used;
  }

  /** True when the paint surface is drawing over the main video. */
  get paintVisible() {
    return !!this.paint && this.paint.mesh.visible;
  }

  /**
   * @param videoTime current time on the video clock (s)
   * @param dt real seconds since last frame; pass 0 while paused
   * @param renderer needed by the paint simulation and reflections
   */
  update(videoTime: number, dt: number, renderer: THREE.WebGLRenderer | null, showPaint: boolean) {
    const step = Math.min(Math.max(dt, 0), 0.05);
    const { beat, pulse, jumpedBack } = this.clock.advance(videoTime);
    if (jumpedBack) this.reset();
    for (const v of this.views) {
      const { start, end } = v.sim.effect.time;
      const active = videoTime >= start && videoTime < end;
      v.sim.step(step, videoTime, active, pulse, beat);
      if (renderer && v instanceof SolidView) v.attachEnvironment(renderer);
      v.sync();
    }
    if (this.paint) {
      if (renderer && showPaint) this.paint.update(renderer, videoTime, step, pulse, beat);
      else this.paint.mesh.visible = false;
    }
  }

  /** The poster has 3D relief: the paint surface sits on it. */
  setRelief(depth: THREE.Texture, amount: number) {
    this.paint?.setRelief(depth, amount);
  }

  setInkStyle(style: 'ink' | 'brush' | 'none') {
    if (this.paint) this.paint.mesh.material.uniforms.uInkStyle!.value = style === 'ink' ? 1 : style === 'brush' ? 2 : 0;
  }

  reset() {
    for (const v of this.views) {
      v.sim.clear();
      v.sync();
    }
    this.paint?.reset();
  }

  dispose() {
    for (const v of this.views) v.dispose();
    this.paint?.dispose();
    this.group.removeFromParent();
  }
}
