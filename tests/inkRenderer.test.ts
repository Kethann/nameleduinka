import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { imagePalette, type ImagePigment } from '../src/analysis/imagePalette';
import { InkFlow } from '../src/scene/InkFlow';

vi.mock('../src/analysis/imagePalette', () => ({ imagePalette: vi.fn() }));
const palette: ImagePigment[] = [{ rgb: [170, 30, 10], u: 0.2, v: 0.35, weight: 1,
  samples: [{ u: 0.2, v: 0.35, rgb: [170, 30, 10], nearby: [210, 80, 20] }] }];
beforeEach(() => vi.mocked(imagePalette).mockReset().mockResolvedValue(palette));

describe('picture ink renderer', () => {
  it('uses three bounded GPU batches with finite source data and clears at both endpoints', async () => {
    for (const low of [false, true]) {
      const flow = new InkFlow('picture.jpg', 1.25, 'mixed', 1.6, low);
      await Promise.resolve();
      expect(flow.group.children).toHaveLength(3);
      const splash = flow.group.getObjectByName('pigment-splash') as THREE.Mesh<THREE.InstancedBufferGeometry>;
      expect(splash.geometry.instanceCount).toBeLessThanOrEqual(low ? 28 : 64);
      expect(splash.geometry.getAttribute('position').count).toBeLessThanOrEqual(low ? 49 : 121);
      for (const t of [0.01, 0.15, 0.5, 0.7, 0.9, 0.959]) {
        flow.update(t, null);
        for (const mesh of flow.group.children as THREE.Mesh[]) {
          for (const name of ['position', 'aOrigin', 'aTravel', 'aPigment', 'aNearby', 'aParams']) {
            const attr = mesh.geometry.getAttribute(name);
            if (attr) expect(Array.from(attr.array).every(Number.isFinite)).toBe(true);
          }
        }
      }
      flow.update(1, null);
      expect(flow.group.visible).toBe(false);
      flow.update(0, null);
      expect(flow.group.visible).toBe(false);
      flow.dispose();
    }
  });
  it('keeps pause and replay deterministic, with local colour variation and the selected finish', async () => {
    const flow = new InkFlow('picture.jpg', 1, 'ribbon', 1, false, 'matte');
    await Promise.resolve();
    flow.update(0.4, null);
    const mesh = flow.group.getObjectByName('pigment-splash') as THREE.Mesh<THREE.BufferGeometry, THREE.MeshPhysicalMaterial>;
    const origins = mesh.geometry.getAttribute('aOrigin') as THREE.BufferAttribute;
    const saved = Array.from(origins.array), version = origins.version;
    flow.update(0.4, null);
    expect(origins.version).toBe(version);
    flow.update(0.8, null);
    flow.update(0.4, null);
    expect(Array.from(origins.array)).toEqual(saved);
    expect(mesh.material.userData.pigmentUniforms.uProgress.value).toBe(0.4);
    expect(mesh.geometry.getAttribute('aPigment').getX(0)).not.toBe(mesh.geometry.getAttribute('aNearby').getX(0));
    expect(mesh.material.roughness).toBe(0.78);
    expect(mesh.material.depthWrite).toBe(false);
    flow.dispose();
  });
  it('releases owned resources and ignores image analysis that finishes after disposal', async () => {
    const flow = new InkFlow('picture.jpg', 1, 'pour', 1, true);
    await Promise.resolve();
    const mesh = flow.group.children[0] as THREE.Mesh<THREE.BufferGeometry, THREE.Material>;
    const geometry = vi.spyOn(mesh.geometry, 'dispose'), material = vi.spyOn(mesh.material, 'dispose');
    flow.dispose();
    expect(geometry).toHaveBeenCalledOnce();
    expect(material).toHaveBeenCalledOnce();
    expect(flow.group.children).toHaveLength(0);
    let resolve!: (value: ImagePigment[]) => void;
    vi.mocked(imagePalette).mockReturnValueOnce(new Promise((r) => { resolve = r; }));
    const late = new InkFlow('slow.jpg', 1, 'pour', 1, true);
    late.dispose();
    resolve(palette);
    await Promise.resolve();
    late.update(0.5, null);
    expect(late.group.children).toHaveLength(0);
    expect(late.group.visible).toBe(false);
  });
});
