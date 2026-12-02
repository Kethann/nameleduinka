import * as THREE from 'three';
import { inkField } from '../scene/ink';
import type { Effect } from './recipe';
import { hexToLinear, makeRng, type Rng } from './simulation';

/**
 * Wet-paint surface: a GPU fluid simulation on the poster.
 *
 * Three fields, all in poster texture space:
 * - velocity (poster widths per second)
 * - "source map": for each point, which pixel of the poster video it shows (rg)
 *   plus paint thickness (b). Advecting it makes the artwork itself flow, smear
 *   and swirl; it relaxes back to the identity so the poster heals afterwards.
 * - paint: fresh colour added by strokes (premultiplied rgba).
 *
 * The surface is drawn as a finely divided plane raised by the thickness, lit
 * with a glossy wet highlight, so the paint reads as real 3D relief.
 */

const quadVertex = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}`;

const neighbours = /* glsl */ `
uniform vec2 uTexel;
varying vec2 vUv;
vec2 uvL() { return vUv - vec2(uTexel.x, 0.0); }
vec2 uvR() { return vUv + vec2(uTexel.x, 0.0); }
vec2 uvB() { return vUv - vec2(0.0, uTexel.y); }
vec2 uvT() { return vUv + vec2(0.0, uTexel.y); }
`;

const SHADERS = {
  identity: /* glsl */ `
varying vec2 vUv;
void main() { gl_FragColor = vec4(vUv, 0.0, 1.0); }`,

  clear: /* glsl */ `
uniform sampler2D uSource;
uniform float uScale;
varying vec2 vUv;
void main() { gl_FragColor = texture2D(uSource, vUv) * uScale; }`,

  splat: /* glsl */ `
uniform sampler2D uTarget;
uniform vec2 uPoint;
uniform vec4 uValue;
uniform float uRadius;
uniform float uAspect;
uniform int uMode; // 0 velocity (add xy), 1 field (add thickness), 2 paint (add colour, premultiplied)
varying vec2 vUv;
void main() {
  vec2 d = vUv - uPoint;
  d.y *= uAspect;
  float g = exp(-dot(d, d) / (uRadius * uRadius));
  vec4 base = texture2D(uTarget, vUv);
  if (uMode == 0) {
    gl_FragColor = vec4(base.xy + uValue.xy * g, 0.0, 1.0);
  } else if (uMode == 1) {
    gl_FragColor = vec4(base.rg, min(base.b + uValue.x * g, 1.5), 1.0);
  } else {
    vec4 add = vec4(uValue.rgb, 1.0) * uValue.a * g;
    vec4 c = base + add * (1.0 - base.a * 0.6);
    c.a = min(c.a, 1.0);
    c.rgb = min(c.rgb, vec3(c.a));
    gl_FragColor = c;
  }
}`,

  curl: /* glsl */ `
uniform sampler2D uVelocity;
${neighbours}
void main() {
  float L = texture2D(uVelocity, uvL()).y;
  float R = texture2D(uVelocity, uvR()).y;
  float T = texture2D(uVelocity, uvT()).x;
  float B = texture2D(uVelocity, uvB()).x;
  gl_FragColor = vec4(0.5 * (R - L - T + B), 0.0, 0.0, 1.0);
}`,

  // Vorticity confinement (swirl) and gravity on thick paint (drips).
  forces: /* glsl */ `
uniform sampler2D uVelocity;
uniform sampler2D uCurl;
uniform sampler2D uField;
uniform float uCurlStrength;
uniform float uGravity;
uniform float uDt;
${neighbours}
void main() {
  float L = texture2D(uCurl, uvL()).x;
  float R = texture2D(uCurl, uvR()).x;
  float T = texture2D(uCurl, uvT()).x;
  float B = texture2D(uCurl, uvB()).x;
  float C = texture2D(uCurl, vUv).x;
  vec2 force = 0.5 * vec2(abs(T) - abs(B), abs(R) - abs(L));
  force /= length(force) + 0.0001;
  force *= uCurlStrength * C;
  force.y *= -1.0;
  vec2 vel = texture2D(uVelocity, vUv).xy + force * uDt;
  float h = texture2D(uField, vUv).b;
  vel.y -= uGravity * h * uDt;
  vel = clamp(vel, vec2(-4.0), vec2(4.0));
  gl_FragColor = vec4(vel, 0.0, 1.0);
}`,

  divergence: /* glsl */ `
uniform sampler2D uVelocity;
${neighbours}
void main() {
  vec2 C = texture2D(uVelocity, vUv).xy;
  float L = texture2D(uVelocity, uvL()).x;
  float R = texture2D(uVelocity, uvR()).x;
  float T = texture2D(uVelocity, uvT()).y;
  float B = texture2D(uVelocity, uvB()).y;
  // Solid edges: the paint cannot flow off the poster.
  if (vUv.x - uTexel.x < 0.0) L = -C.x;
  if (vUv.x + uTexel.x > 1.0) R = -C.x;
  if (vUv.y + uTexel.y > 1.0) T = -C.y;
  if (vUv.y - uTexel.y < 0.0) B = -C.y;
  gl_FragColor = vec4(0.5 * (R - L + T - B), 0.0, 0.0, 1.0);
}`,

  pressure: /* glsl */ `
uniform sampler2D uPressure;
uniform sampler2D uDivergence;
${neighbours}
void main() {
  float L = texture2D(uPressure, uvL()).x;
  float R = texture2D(uPressure, uvR()).x;
  float T = texture2D(uPressure, uvT()).x;
  float B = texture2D(uPressure, uvB()).x;
  float div = texture2D(uDivergence, vUv).x;
  gl_FragColor = vec4((L + R + B + T - div) * 0.25, 0.0, 0.0, 1.0);
}`,

  gradient: /* glsl */ `
uniform sampler2D uPressure;
uniform sampler2D uVelocity;
${neighbours}
void main() {
  float L = texture2D(uPressure, uvL()).x;
  float R = texture2D(uPressure, uvR()).x;
  float T = texture2D(uPressure, uvT()).x;
  float B = texture2D(uPressure, uvB()).x;
  vec2 vel = texture2D(uVelocity, vUv).xy - vec2(R - L, T - B);
  gl_FragColor = vec4(vel, 0.0, 1.0);
}`,

  advectVelocity: /* glsl */ `
uniform sampler2D uVelocity;
uniform float uDt;
uniform float uAspect;
uniform float uKeep;
varying vec2 vUv;
void main() {
  vec2 v = texture2D(uVelocity, vUv).xy;
  vec2 from = vUv - uDt * vec2(v.x, v.y / uAspect);
  gl_FragColor = vec4(texture2D(uVelocity, from).xy * uKeep, 0.0, 1.0);
}`,

  advectField: /* glsl */ `
uniform sampler2D uVelocity;
uniform sampler2D uField;
uniform float uDt;
uniform float uAspect;
uniform float uRelax;
uniform float uThicknessKeep;
varying vec2 vUv;
void main() {
  vec2 v = texture2D(uVelocity, vUv).xy;
  vec2 from = clamp(vUv - uDt * vec2(v.x, v.y / uAspect), 0.0, 1.0);
  vec4 f = texture2D(uField, from);
  gl_FragColor = vec4(mix(f.rg, vUv, uRelax), f.b * uThicknessKeep, 1.0);
}`,

  advectPaint: /* glsl */ `
uniform sampler2D uVelocity;
uniform sampler2D uPaint;
uniform float uDt;
uniform float uAspect;
uniform float uKeep;
uniform float uKeepThin;
varying vec2 vUv;
void main() {
  vec2 v = texture2D(uVelocity, vUv).xy;
  vec2 from = clamp(vUv - uDt * vec2(v.x, v.y / uAspect), 0.0, 1.0);
  vec4 p = texture2D(uPaint, from);
  // Thin smears dry away quickly; thick strokes last. Keeps paint in distinct
  // strokes instead of a film over the whole poster.
  float keep = mix(uKeepThin, uKeep, smoothstep(0.1, 0.55, p.a));
  p *= keep;
  if (p.a < 0.02) p = vec4(0.0);
  gl_FragColor = p;
}`,
};

const surfaceVertex = /* glsl */ `
uniform sampler2D uField;
uniform sampler2D uPaint;
uniform sampler2D uDepth;
uniform float uDepthAmount;
uniform float uRelief;
varying vec2 vUv;
void main() {
  vUv = uv;
  float h = texture2D(uField, uv).b + texture2D(uPaint, uv).a * 0.5;
  // Follow the poster's own 3D relief (if any), then add the paint's thickness.
  float base = texture2D(uDepth, uv).r * uDepthAmount;
  vec3 p = position + vec3(0.0, 0.0, base + h * uRelief);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
}`;

const surfaceFragment = /* glsl */ `
uniform sampler2D uField;
uniform sampler2D uPaint;
uniform sampler2D uVideo;
uniform float uInkStyle;
uniform float uInkTime;
uniform vec2 uTexel;
uniform float uAspect;
uniform float uRelief;
varying vec2 vUv;

${inkField}

// Video textures reach custom shaders still sRGB-encoded (three.js decodes them
// only inside its built-in materials), so convert to linear before lighting.
vec3 videoToLinear(vec3 c) {
  return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(0.04045, c));
}

float heightAt(vec2 p) {
  return texture2D(uField, p).b + texture2D(uPaint, p).a * 0.5;
}

void main() {
  vec4 f = texture2D(uField, vUv);
  float coverage = uInkStyle > 0.5 ? inkCoverage(vUv, uInkStyle, 1.0, uInkTime) : 1.0;
  if (coverage < 0.01) discard;
  vec3 base = videoToLinear(texture2D(uVideo, clamp(f.rg, 0.0, 1.0)).rgb);
  vec4 paint = texture2D(uPaint, vUv);
  base = mix(base, paint.rgb / max(paint.a, 0.001), clamp(paint.a, 0.0, 1.0));

  // Surface normal from the paint's thickness.
  float hL = heightAt(vUv - vec2(uTexel.x, 0.0));
  float hR = heightAt(vUv + vec2(uTexel.x, 0.0));
  float hB = heightAt(vUv - vec2(0.0, uTexel.y));
  float hT = heightAt(vUv + vec2(0.0, uTexel.y));
  float k = uRelief * 60.0;
  vec3 n = normalize(vec3((hL - hR) * k, (hB - hT) * k / uAspect, 1.0));

  vec3 lightDir = normalize(vec3(-0.45, 0.65, 0.65));
  vec3 viewDir = vec3(0.0, 0.0, 1.0);
  float wet = clamp(f.b * 3.0 + paint.a, 0.0, 1.0);
  // Exactly 1.0 on a flat surface, so the untouched poster keeps its true colours.
  float diffuse = 1.0 + 0.45 * (dot(n, lightDir) / lightDir.z - 1.0);
  float spec = pow(max(dot(n, normalize(lightDir + viewDir)), 0.0), 70.0) * 0.55 * wet;
  // Soft shading in the creases between ridges of paint.
  float hC = heightAt(vUv);
  float ao = 1.0 - clamp(-(hL + hR + hB + hT - 4.0 * hC) * 2.0, 0.0, 0.25);
  gl_FragColor = vec4(base * diffuse * ao + vec3(spec), coverage);
  #include <colorspace_fragment>
}`;

class DoubleTarget {
  read: THREE.WebGLRenderTarget;
  write: THREE.WebGLRenderTarget;
  constructor(w: number, h: number, type: THREE.TextureDataType) {
    const opts = {
      type,
      format: THREE.RGBAFormat,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      wrapS: THREE.ClampToEdgeWrapping,
      wrapT: THREE.ClampToEdgeWrapping,
      depthBuffer: false,
      stencilBuffer: false,
    };
    this.read = new THREE.WebGLRenderTarget(w, h, opts);
    this.write = new THREE.WebGLRenderTarget(w, h, opts);
  }
  swap() {
    [this.read, this.write] = [this.write, this.read];
  }
  dispose() {
    this.read.dispose();
    this.write.dispose();
  }
}

interface Stroke {
  effect: Effect;
  colors: [number, number, number][];
  carry: number;
  colorIndex: number;
}

/** Whether this renderer can run the fluid (needs WebGL2 and half-float render targets). */
export function paintSupported(renderer: THREE.WebGLRenderer): boolean {
  return (
    renderer.capabilities.isWebGL2 &&
    (renderer.extensions.has('EXT_color_buffer_half_float') || renderer.extensions.has('EXT_color_buffer_float'))
  );
}

export class PaintSurface {
  readonly mesh: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;
  private readonly strokes: Stroke[];
  private readonly aspect: number;
  private readonly simW: number;
  private readonly simH: number;
  private readonly dyeW: number;
  private readonly dyeH: number;
  private readonly iterations: number;
  private readonly rng: Rng = makeRng(7);
  private ready = false;
  private failed = false;
  private needsReset = true;

  private velocity!: DoubleTarget;
  private pressure!: DoubleTarget;
  private field!: DoubleTarget;
  private paint!: DoubleTarget;
  private curl!: THREE.WebGLRenderTarget;
  private divergence!: THREE.WebGLRenderTarget;

  private readonly quadScene = new THREE.Scene();
  private readonly quadCamera = new THREE.Camera();
  private readonly quad: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;
  private readonly materials: Record<keyof typeof SHADERS, THREE.ShaderMaterial>;

  constructor(effects: Effect[], aspect: number, video: THREE.Texture, quality: 'low' | 'high') {
    this.aspect = aspect;
    this.strokes = effects.map((e) => ({ effect: e, colors: e.look.colors.map(hexToLinear), carry: 0, colorIndex: 0 }));
    this.simW = quality === 'high' ? 112 : 72;
    this.simH = Math.max(8, Math.round(this.simW * aspect));
    this.dyeW = quality === 'high' ? 320 : 200;
    this.dyeH = Math.max(8, Math.round(this.dyeW * aspect));
    this.iterations = quality === 'high' ? 20 : 12;

    const mk = (frag: string) =>
      new THREE.ShaderMaterial({
        vertexShader: quadVertex,
        fragmentShader: frag,
        uniforms: {},
        depthTest: false,
        depthWrite: false,
        blending: THREE.NoBlending,
      });
    this.materials = Object.fromEntries(Object.entries(SHADERS).map(([k, src]) => [k, mk(src)])) as Record<
      keyof typeof SHADERS,
      THREE.ShaderMaterial
    >;
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.materials.identity);
    this.quad.frustumCulled = false;
    this.quadScene.add(this.quad);

    const segX = quality === 'high' ? 120 : 64;
    const relief = Math.max(...effects.map((e) => e.spread.depth)) * 0.03;
    this.mesh = new THREE.Mesh(
      new THREE.PlaneGeometry(1, aspect, segX, Math.max(2, Math.round(segX * aspect))),
      new THREE.ShaderMaterial({
        vertexShader: surfaceVertex,
        fragmentShader: surfaceFragment,
        transparent: true,
        uniforms: {
          uField: { value: null },
          uPaint: { value: null },
          uVideo: { value: video },
          uInkStyle: { value: 0 },
          uInkTime: { value: 0 },
          uTexel: { value: new THREE.Vector2(1 / this.dyeW, 1 / this.dyeH) },
          uAspect: { value: aspect },
          uRelief: { value: relief },
          uDepth: { value: blackTexture() },
          uDepthAmount: { value: 0 },
        },
      }),
    );
    this.mesh.position.z = 0.002;
    this.mesh.renderOrder = 0;
    this.mesh.visible = false;
  }

  private init(renderer: THREE.WebGLRenderer) {
    if (!paintSupported(renderer)) {
      this.failed = true;
      console.warn('Paint effect needs WebGL2 half-float render targets; skipped on this device.');
      return;
    }
    const type = THREE.HalfFloatType;
    this.velocity = new DoubleTarget(this.simW, this.simH, type);
    this.pressure = new DoubleTarget(this.simW, this.simH, type);
    this.field = new DoubleTarget(this.dyeW, this.dyeH, type);
    this.paint = new DoubleTarget(this.dyeW, this.dyeH, type);
    const single = { type, depthBuffer: false, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter };
    this.curl = new THREE.WebGLRenderTarget(this.simW, this.simH, single);
    this.divergence = new THREE.WebGLRenderTarget(this.simW, this.simH, single);
    this.ready = true;
  }

  private run(renderer: THREE.WebGLRenderer, name: keyof typeof SHADERS, target: THREE.WebGLRenderTarget, uniforms: Record<string, unknown>) {
    const m = this.materials[name];
    for (const [k, v] of Object.entries(uniforms)) {
      if (m.uniforms[k]) m.uniforms[k]!.value = v;
      else m.uniforms[k] = { value: v };
    }
    this.quad.material = m;
    renderer.setRenderTarget(target);
    renderer.render(this.quadScene, this.quadCamera);
  }

  /** Sit on the poster's 3D relief. */
  setRelief(depth: THREE.Texture, amount: number) {
    const u = this.mesh.material.uniforms;
    u.uDepth!.value = depth;
    u.uDepthAmount!.value = amount;
  }

  reset() {
    this.needsReset = true;
    for (const s of this.strokes) s.carry = 0;
  }

  /**
   * Advance the paint. Call before rendering the frame.
   * @param dt real seconds since last frame (0 while paused)
   */
  update(renderer: THREE.WebGLRenderer, time: number, dt: number, pulse: number, beat: boolean) {
    this.mesh.material.uniforms.uInkTime!.value = time;
    if (this.failed) return;
    if (!this.ready) {
      this.init(renderer);
      if (this.failed) return;
    }
    const prevTarget = renderer.getRenderTarget();
    const prevAutoClear = renderer.autoClear;
    renderer.autoClear = false;
    try {
      if (this.needsReset) {
        this.clearAll(renderer);
        this.needsReset = false;
      }
      if (dt > 0) this.step(renderer, time, Math.min(dt, 1 / 30), pulse, beat);
    } finally {
      renderer.setRenderTarget(prevTarget);
      renderer.autoClear = prevAutoClear;
    }
    const u = this.mesh.material.uniforms;
    u.uField!.value = this.field.read.texture;
    u.uPaint!.value = this.paint.read.texture;
    this.mesh.visible = true;
  }

  private clearAll(renderer: THREE.WebGLRenderer) {
    const zero = { uScale: 0 };
    for (const t of [this.velocity, this.pressure, this.paint]) {
      this.run(renderer, 'clear', t.write, { uSource: t.read.texture, ...zero });
      t.swap();
      this.run(renderer, 'clear', t.write, { uSource: t.read.texture, ...zero });
      t.swap();
    }
    this.run(renderer, 'identity', this.field.write, {});
    this.field.swap();
    this.run(renderer, 'identity', this.field.write, {});
  }

  private step(renderer: THREE.WebGLRenderer, time: number, dt: number, pulse: number, beat: boolean) {
    const simTexel = new THREE.Vector2(1 / this.simW, 1 / this.simH);
    const aspect = this.aspect;

    // Strokes: velocity, thickness and colour splats.
    for (const s of this.strokes) {
      const e = s.effect;
      const active = time >= e.time.start && time < e.time.end;
      if (!active) continue;
      s.carry += e.look.rate * dt;
      let n = Math.floor(s.carry);
      s.carry -= n;
      let force = 1 + e.audio.speedBoost * pulse;
      if (beat && e.audio.burst > 0) {
        n += Math.min(e.audio.burst, 8);
        force = 1 + e.audio.speedBoost;
      }
      for (let i = 0; i < n; i++) this.splat(renderer, s, force, 1 + e.audio.sizeBoost * pulse);
    }

    const avg = (k: (e: Effect) => number) => this.strokes.reduce((a, s) => a + k(s.effect), 0) / this.strokes.length;
    const drag = avg((e) => e.physics.drag);
    const swirl = avg((e) => e.physics.turbulence) * 8;
    const gravity = avg((e) => e.physics.gravity) * 2;
    const lifetime = avg((e) => e.physics.lifetime);

    this.run(renderer, 'curl', this.curl, { uVelocity: this.velocity.read.texture, uTexel: simTexel });
    this.run(renderer, 'forces', this.velocity.write, {
      uVelocity: this.velocity.read.texture,
      uCurl: this.curl.texture,
      uField: this.field.read.texture,
      uCurlStrength: swirl,
      uGravity: gravity,
      uDt: dt,
      uTexel: simTexel,
    });
    this.velocity.swap();

    this.run(renderer, 'divergence', this.divergence, { uVelocity: this.velocity.read.texture, uTexel: simTexel });
    this.run(renderer, 'clear', this.pressure.write, { uSource: this.pressure.read.texture, uScale: 0.8 });
    this.pressure.swap();
    for (let i = 0; i < this.iterations; i++) {
      this.run(renderer, 'pressure', this.pressure.write, {
        uPressure: this.pressure.read.texture,
        uDivergence: this.divergence.texture,
        uTexel: simTexel,
      });
      this.pressure.swap();
    }
    this.run(renderer, 'gradient', this.velocity.write, {
      uPressure: this.pressure.read.texture,
      uVelocity: this.velocity.read.texture,
      uTexel: simTexel,
    });
    this.velocity.swap();

    this.run(renderer, 'advectVelocity', this.velocity.write, {
      uVelocity: this.velocity.read.texture,
      uDt: dt,
      uAspect: aspect,
      uKeep: Math.exp(-drag * dt),
    });
    this.velocity.swap();

    const heal = 1 - Math.exp(-dt / Math.max(0.2, lifetime));
    this.run(renderer, 'advectField', this.field.write, {
      uVelocity: this.velocity.read.texture,
      uField: this.field.read.texture,
      uDt: dt,
      uAspect: aspect,
      uRelax: heal * 0.6,
      uThicknessKeep: 1 - heal,
    });
    this.field.swap();

    this.run(renderer, 'advectPaint', this.paint.write, {
      uVelocity: this.velocity.read.texture,
      uPaint: this.paint.read.texture,
      uDt: dt,
      uAspect: aspect,
      uKeep: 1 - heal * 1.6,
      uKeepThin: Math.exp(-dt * 4),
    });
    this.paint.swap();
  }

  private splat(renderer: THREE.WebGLRenderer, s: Stroke, force: number, sizeMul: number) {
    const e = s.effect;
    const rng = this.rng;
    const radius = e.look.size * sizeMul;
    // Texture space: u right, v up (the poster's top is v = 1).
    const point = new THREE.Vector2(
      e.origin.u + (rng() - 0.5) * radius * 2,
      1 - e.origin.v + ((rng() - 0.5) * radius * 2) / this.aspect,
    );
    const [dx, dy] = e.spread.direction;
    const base = Math.atan2(dy, dx || (dy === 0 ? 1 : 0));
    const angle = base + (rng() - 0.5) * ((e.spread.cone * Math.PI) / 180) * 2;
    const speed = e.physics.speed * force * (0.6 + 0.8 * rng()) * 3;
    const vel = new THREE.Vector4(Math.cos(angle) * speed, Math.sin(angle) * speed, 0, 0);

    const common = { uPoint: point, uAspect: this.aspect, uRadius: radius };
    this.run(renderer, 'splat', this.velocity.write, { ...common, uTarget: this.velocity.read.texture, uValue: vel, uMode: 0 });
    this.velocity.swap();
    this.run(renderer, 'splat', this.field.write, {
      ...common,
      uTarget: this.field.read.texture,
      uValue: new THREE.Vector4(0.5, 0, 0, 0),
      uMode: 1,
    });
    this.field.swap();
    if (e.look.opacity > 0) {
      const c = s.colors[s.colorIndex++ % s.colors.length]!;
      this.run(renderer, 'splat', this.paint.write, {
        ...common,
        uRadius: radius * 0.55,
        uTarget: this.paint.read.texture,
        uValue: new THREE.Vector4(c[0], c[1], c[2], e.look.opacity),
        uMode: 2,
      });
      this.paint.swap();
    }
  }

  dispose() {
    if (this.ready) {
      this.velocity.dispose();
      this.pressure.dispose();
      this.field.dispose();
      this.paint.dispose();
      this.curl.dispose();
      this.divergence.dispose();
    }
    for (const m of Object.values(this.materials)) m.dispose();
    this.quad.geometry.dispose();
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
    this.mesh.removeFromParent();
  }
}

let black: THREE.DataTexture | null = null;
function blackTexture() {
  if (!black) {
    black = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1);
    black.needsUpdate = true;
  }
  return black;
}
