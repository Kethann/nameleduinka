import * as THREE from 'three';

/**
 * The "experience detected" moment: when a poster is recognised, a scan line
 * sweeps down it, a fine grid lights up behind the line and the edges glow,
 * then everything fades as the video starts.
 */
const vertex = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

const fragment = /* glsl */ `
uniform float uProgress; // 0..1 over the whole reveal
uniform float uAspect;
uniform vec3 uColor;
varying vec2 vUv;
void main() {
  float sweep = uProgress * 1.35 - 0.15;       // scan line position, top to bottom
  float y = 1.0 - vUv.y;
  float line = exp(-pow((y - sweep) * 28.0, 2.0));
  float behind = step(y, sweep);                // area already scanned
  float fade = 1.0 - smoothstep(0.65, 1.0, uProgress);

  vec2 cell = vec2(vUv.x * 14.0, vUv.y * 14.0 * uAspect);
  vec2 g = abs(fract(cell) - 0.5);
  float grid = 1.0 - smoothstep(0.44, 0.5, max(g.x, g.y));
  grid = 1.0 - grid; // thin lines

  float edgeDist = min(min(vUv.x, 1.0 - vUv.x), min(vUv.y, 1.0 - vUv.y) * uAspect);
  float edge = exp(-edgeDist * 90.0);

  float a = line * 0.9 + behind * grid * 0.22 * fade + edge * 0.85 * smoothstep(0.0, 0.25, uProgress) * fade;
  gl_FragColor = vec4(uColor * (1.0 + line), clamp(a, 0.0, 1.0));
  #include <colorspace_fragment>
}`;

export class RevealEffect {
  readonly mesh: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;
  private start = -1;
  private readonly duration: number;

  constructor(aspect: number, durationSeconds = 1.1) {
    this.duration = durationSeconds;
    this.mesh = new THREE.Mesh(
      new THREE.PlaneGeometry(1, aspect),
      new THREE.ShaderMaterial({
        vertexShader: vertex,
        fragmentShader: fragment,
        uniforms: {
          uProgress: { value: 0 },
          uAspect: { value: aspect },
          uColor: { value: new THREE.Color('#8fe9ff') },
        },
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      }),
    );
    this.mesh.position.z = 0.006;
    this.mesh.renderOrder = 10;
    this.mesh.visible = false;
  }

  play(now: number) {
    this.start = now;
    this.mesh.visible = true;
  }

  get running() {
    return this.mesh.visible;
  }

  /** @param now seconds (performance clock) */
  update(now: number) {
    if (this.start < 0) return;
    const p = (now - this.start) / this.duration;
    if (p >= 1) {
      this.mesh.visible = false;
      this.start = -1;
      return;
    }
    this.mesh.material.uniforms.uProgress!.value = p;
  }

  dispose() {
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
    this.mesh.removeFromParent();
  }
}
