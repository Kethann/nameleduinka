import * as THREE from 'three';
import { imagePalette } from '../analysis/imagePalette';
import { makePigmentMotes, type PigmentKind, type PigmentMote } from '../effects/pigment';
import { pigmentFragment, pigmentVertex, pigmentSurfaceVertexHeader, pigmentSurfaceNormal, pigmentSurfacePosition,
  pigmentSurfaceFragmentHeader, pigmentSurfaceColour } from '../effects/pigmentShaders';
import { inkFinishes, type InkFinish, type InkFlowMode } from '../effects/inkFlow';
import { studioEnvironment } from '../effects/player';
type BatchMaterial = THREE.ShaderMaterial | THREE.MeshPhysicalMaterial;
type Batch = THREE.Mesh<THREE.InstancedBufferGeometry, BatchMaterial> | THREE.Points<THREE.BufferGeometry, THREE.ShaderMaterial>;

/** Curved splash sheets, billowing pigment and fine spray in three GPU batches. */
export class InkFlow {
  readonly group = new THREE.Group();
  private batches: Batch[] = [];
  private disposed = false;
  private lastProgress = -1;
  private environmentReady = false;
  constructor(src: string, aspect: number, mode: InkFlowMode, size: number, low: boolean, finish: InkFinish = 'wet') {
    this.group.name = 'picture-palette-ink';
    this.group.visible = false;
    void imagePalette(src).then((palette) => {
      if (this.disposed || !palette.length) return;
      for (const kind of ['smoke', 'splash', 'mist'] as const) {
        const batch = this.makeBatch(makePigmentMotes(palette, aspect, mode, size, kind, low), kind, low, finish);
        this.batches.push(batch); this.group.add(batch);
      }
      this.lastProgress = -1;
    }).catch(() => {
      if (!this.disposed) console.warn('Picture colours could not be read; ink is unavailable for this image.');
    });
  }
  private makeBatch(motes: PigmentMote[], kind: PigmentKind, low: boolean, finish: InkFinish): Batch {
    const mist = kind === 'mist';
    const geometry = mist ? new THREE.BufferGeometry() : new THREE.InstancedBufferGeometry();
    if (!mist) {
      const segments = kind === 'splash' ? (low ? 6 : 10) : 1;
      const plane = new THREE.PlaneGeometry(1, 1, segments, segments);
      geometry.setIndex(plane.index!.clone());
      geometry.setAttribute('position', plane.getAttribute('position').clone());
      geometry.setAttribute('uv', plane.getAttribute('uv').clone());
      geometry.setAttribute('normal', plane.getAttribute('normal').clone());
      plane.dispose();
      (geometry as THREE.InstancedBufferGeometry).instanceCount = motes.length;
    } else {
      geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(motes.length * 3), 3));
      geometry.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(motes.length * 2), 2));
    }
    const attribute = (name: string, width: number, values: number[]) => {
      geometry.setAttribute(name, mist ? new THREE.BufferAttribute(new Float32Array(values), width)
        : new THREE.InstancedBufferAttribute(new Float32Array(values), width));
    };
    const linear = (rgb: [number, number, number]) => new THREE.Color().setRGB(rgb[0] / 255, rgb[1] / 255, rgb[2] / 255).convertSRGBToLinear().toArray();
    attribute('aOrigin', 3, motes.flatMap((m) => m.origin));
    attribute('aTravel', 3, motes.flatMap((m) => m.travel));
    attribute('aPigment', 3, motes.flatMap((m) => linear(m.colour)));
    attribute('aNearby', 3, motes.flatMap((m) => linear(m.nearby)));
    attribute('aParams', 4, motes.flatMap((m) => [m.seed, m.size, m.form, m.aspect]));
    const uniforms = { uProgress: { value: 0 }, uKind: { value: mist ? 2 : kind === 'smoke' ? 1 : 0 },
      uGloss: { value: finish === 'wet' ? 1 : finish === 'satin' ? 0.5 : 0.08 }, uPixelRatio: { value: 1 } };
    let material: BatchMaterial;
    if (kind === 'splash') {
      material = new THREE.MeshPhysicalMaterial({ ...inkFinishes[finish], metalness: 0, side: THREE.DoubleSide,
        transparent: true, depthWrite: false });
      material.onBeforeCompile = (shader) => {
        Object.assign(shader.uniforms, uniforms);
        shader.vertexShader = pigmentSurfaceVertexHeader + shader.vertexShader
          .replace('#include <beginnormal_vertex>', pigmentSurfaceNormal)
          .replace('#include <begin_vertex>', pigmentSurfacePosition);
        shader.fragmentShader = pigmentSurfaceFragmentHeader + shader.fragmentShader
          .replace('#include <color_fragment>', pigmentSurfaceColour);
      };
      material.customProgramCacheKey = () => 'pigment-liquid-sheet-v1';
    } else material = new THREE.ShaderMaterial({ vertexShader: pigmentVertex, fragmentShader: pigmentFragment,
      transparent: true, depthWrite: false, side: THREE.DoubleSide,
      uniforms });
    material.userData.pigmentUniforms = uniforms;
    const batch = mist ? new THREE.Points(geometry, material as THREE.ShaderMaterial) : new THREE.Mesh(geometry as THREE.InstancedBufferGeometry, material);
    batch.name = `pigment-${kind}`; batch.frustumCulled = false;
    batch.renderOrder = kind === 'smoke' ? 1 : 2;
    return batch;
  }
  update(progress: number, renderer: THREE.WebGLRenderer | null) {
    this.group.visible = !this.disposed && progress > 0 && progress < 1 && this.batches.length > 0;
    if (!this.group.visible || progress === this.lastProgress) return;
    if (!this.environmentReady && renderer) {
      for (const batch of this.batches) if (batch.material instanceof THREE.MeshPhysicalMaterial) {
        batch.material.envMap = studioEnvironment(renderer); batch.material.needsUpdate = true;
      }
      this.environmentReady = true;
    }
    this.lastProgress = progress;
    for (const batch of this.batches) {
      const uniforms = batch.material.userData.pigmentUniforms;
      uniforms.uProgress.value = progress;
      uniforms.uPixelRatio.value = renderer?.getPixelRatio() ?? 1;
    }
  }
  dispose() {
    this.disposed = true;
    for (const batch of this.batches) { batch.geometry.dispose(); batch.material.dispose(); }
    this.batches = []; this.group.clear(); this.group.removeFromParent();
  }
}
