import * as THREE from 'three';
import { imagePalette } from '../analysis/imagePalette';
import { inkFinishes, inkStreamPoint, makeInkStreams, type FlowPoint, type InkFinish, type InkFlowMode, type InkStream } from '../effects/inkFlow';
import { studioEnvironment } from '../effects/player';

interface StreamView { spec: InkStream; mesh: THREE.Mesh<THREE.BufferGeometry, THREE.MeshPhysicalMaterial> }
const point = (): FlowPoint => ({ x: 0, y: 0, z: 0, radius: 0, flat: 1 });

/** Raised, lit liquid geometry, coloured by the still picture (never the UI or a moving video frame). */
export class InkFlow {
  readonly group = new THREE.Group();
  private streams: StreamView[] = [];
  private drops: THREE.InstancedMesh | null = null;
  private disposed = false;
  private environmentReady = false;
  private lastProgress = -1;
  private readonly segments: number;
  private readonly sides: number;
  private readonly dropsPerStream: number;
  private readonly a = point();
  private readonly b = point();
  private readonly tangent = new THREE.Vector3();
  private readonly normal = new THREE.Vector3();
  private readonly binormal = new THREE.Vector3();
  private readonly axis = new THREE.Vector3(0, 0, 1);
  private readonly dummy = new THREE.Object3D();
  private readonly up = new THREE.Vector3(0, 1, 0);

  constructor(src: string, aspect: number, mode: InkFlowMode, size: number, low: boolean, private readonly finish: InkFinish = 'wet') {
    this.segments = low ? 26 : 40;
    this.sides = low ? 8 : 10;
    this.dropsPerStream = low ? 5 : 10;
    this.group.name = 'picture-palette-ink';
    this.group.visible = false;
    void imagePalette(src).then((palette) => {
      if (this.disposed) return;
      this.streams = makeInkStreams(palette, aspect, mode, size, low ? 6 : 12).map((spec) => {
        const geometry = new THREE.BufferGeometry();
        const vertices = (this.segments + 1) * this.sides;
        geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(vertices * 3), 3).setUsage(THREE.DynamicDrawUsage));
        geometry.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(vertices * 3), 3).setUsage(THREE.DynamicDrawUsage));
        // Subtle marbling from neighbouring picture pixels, stored once in linear colour space.
        const colour = new THREE.Color().setRGB(...spec.colour.map((c) => c / 255) as [number, number, number]).convertSRGBToLinear();
        const nearby = new THREE.Color().setRGB(...spec.nearby.map((c) => c / 255) as [number, number, number]).convertSRGBToLinear();
        const mixed = new THREE.Color();
        const colours = new THREE.BufferAttribute(new Float32Array(vertices * 3), 3);
        for (let r = 0; r <= this.segments; r++) for (let j = 0; j < this.sides; j++) {
          const marble = (0.5 + 0.5 * Math.sin(j / this.sides * Math.PI * 2 + r / this.segments * 7 + spec.seed)) * 0.28;
          mixed.copy(colour).lerp(nearby, marble);
          colours.setXYZ(r * this.sides + j, mixed.r, mixed.g, mixed.b);
        }
        geometry.setAttribute('color', colours);
        const indices: number[] = [];
        for (let r = 0; r < this.segments; r++) for (let j = 0; j < this.sides; j++) {
          const a = r * this.sides + j, b = r * this.sides + (j + 1) % this.sides;
          indices.push(a, a + this.sides, b, b, a + this.sides, b + this.sides);
        }
        geometry.setIndex(indices);
        const material = this.material();
        material.vertexColors = true;
        const mesh = new THREE.Mesh(geometry, material);
        mesh.frustumCulled = false;
        this.group.add(mesh);
        return { spec, mesh };
      });
      if (!this.streams.length) return;
      this.drops = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 10, 7), this.material(), this.streams.length * this.dropsPerStream);
      this.drops.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      this.drops.frustumCulled = false;
      for (let i = 0; i < this.streams.length; i++) for (let j = 0; j < this.dropsPerStream; j++) {
        this.drops.setColorAt(i * this.dropsPerStream + j,
          new THREE.Color().setRGB(...this.streams[i]!.spec.colour.map((c) => c / 255) as [number, number, number]).convertSRGBToLinear());
      }
      this.group.add(this.drops);
      this.lastProgress = -1;
    }).catch(() => {
      // Cross-origin images without CORS cannot be read. Do not invent a replacement palette.
      if (!this.disposed) console.warn('Picture colours could not be read; ink streams are unavailable for this image.');
    });
  }

  private material() {
    return new THREE.MeshPhysicalMaterial({ ...inkFinishes[this.finish], metalness: 0, side: THREE.DoubleSide });
  }

  update(progress: number, renderer: THREE.WebGLRenderer | null) {
    this.group.visible = progress > 0 && progress < 1 && this.streams.length > 0;
    if (!this.group.visible) return;
    if (!this.environmentReady && renderer) {
      const environment = studioEnvironment(renderer);
      for (const { mesh } of this.streams) { mesh.material.envMap = environment; mesh.material.needsUpdate = true; }
      const material = this.drops?.material as THREE.MeshPhysicalMaterial | undefined;
      if (material) { material.envMap = environment; material.needsUpdate = true; }
      this.environmentReady = true;
    }
    if (progress === this.lastProgress) return;
    this.lastProgress = progress;
    const { a, b, tangent, normal, binormal } = this;
    for (const [i, { spec, mesh }] of this.streams.entries()) {
      const positions = mesh.geometry.getAttribute('position') as THREE.BufferAttribute;
      for (let r = 0; r <= this.segments; r++) {
        const u = r / this.segments;
        inkStreamPoint(spec, u, progress, a);
        inkStreamPoint(spec, r === this.segments ? u - 0.002 : u + 0.002, progress, b);
        tangent.set(b.x - a.x, b.y - a.y, b.z - a.z);
        if (r === this.segments) tangent.negate();
        if (tangent.lengthSq() < 1e-12) tangent.set(spec.dx, spec.dy, 0.1);
        tangent.normalize();
        // Transport the frame down the spine instead of flipping it at a camera-facing tangent.
        if (r > 0) normal.addScaledVector(tangent, -normal.dot(tangent));
        if (r === 0 || normal.lengthSq() < 1e-8) {
          normal.crossVectors(tangent, Math.abs(tangent.z) > 0.9 ? this.up : this.axis);
        }
        normal.normalize();
        binormal.crossVectors(tangent, normal).normalize();
        const twist = u * Math.sin(spec.seed * 4.7) * 2.8 + Math.sin(progress * 4 + spec.seed) * u * 0.22;
        const ct = Math.cos(twist), st = Math.sin(twist);
        for (let j = 0; j < this.sides; j++) {
          const angle = j / this.sides * Math.PI * 2;
          // Uneven cross-sections read as liquid rather than perfect cables.
          const ripple = 1 + 0.28 * Math.sin(angle * 3 + u * 25 - progress * 13 + spec.seed);
          const lx = Math.cos(angle) * a.radius * ripple;
          const ly = Math.sin(angle) * a.radius * a.flat * ripple;
          const x = lx * ct - ly * st, y = lx * st + ly * ct;
          positions.setXYZ(r * this.sides + j,
            a.x + normal.x * x + binormal.x * y,
            a.y + normal.y * x + binormal.y * y,
            Math.max(0.002, a.z + normal.z * x + binormal.z * y));
        }
      }
      positions.needsUpdate = true;
      mesh.geometry.computeVertexNormals();
      for (let j = 0; j < this.dropsPerStream; j++) {
        const birth = 0.1 + j / this.dropsPerStream * 0.43 + (i % 3) * 0.035;
        const age = progress - birth;
        const alive = age > 0 && age < 0.36 && progress < 0.98;
        inkStreamPoint(spec, 0.82 + (j % 3) * 0.055, birth, a);
        const speed = (0.5 + (j % 4) * 0.27) * spec.speed;
        const fan = Math.sin(j * 8.3 + i) * 0.6;
        this.dummy.position.set(a.x + (spec.dx - spec.dy * fan) * age * speed,
          a.y + (spec.dy + spec.dx * fan) * age * speed - age * age * 1.1,
          a.z + age * (0.5 + (j % 3) * 0.4));
        const radius = alive ? spec.radius * (0.14 + (j % 4) * 0.11) * Math.sin(age / 0.36 * Math.PI) : 0;
        this.dummy.scale.set(radius, radius * (1.3 + speed * 0.5), radius);
        tangent.set(spec.dx, spec.dy - age * 2, 0.8).normalize();
        this.dummy.quaternion.setFromUnitVectors(this.up, tangent);
        this.dummy.updateMatrix();
        this.drops?.setMatrixAt(i * this.dropsPerStream + j, this.dummy.matrix);
      }
    }
    if (this.drops) this.drops.instanceMatrix.needsUpdate = true;
  }

  dispose() {
    this.disposed = true;
    for (const { mesh } of this.streams) { mesh.geometry.dispose(); mesh.material.dispose(); }
    this.streams = [];
    if (this.drops) { this.drops.geometry.dispose(); (this.drops.material as THREE.Material).dispose(); this.drops.dispose(); }
    this.group.clear();
    this.group.removeFromParent();
  }
}
