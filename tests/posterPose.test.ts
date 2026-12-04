import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { cameraFromPoster, liveFeedFov } from '../src/features/liquid-paint-vfx/engine/posterPose';

const CENTER = new THREE.Vector3(0, 0.25, 0);
const WIDTH = 2.6;

/** What MindAR would report for a real camera at `cam` looking at the picture. */
function trackerMatrix(cam: THREE.Object3D, dims: [number, number]): number[] {
  cam.updateMatrixWorld();
  const view = cam.matrixWorld.clone().invert();
  const galleryFromUnit = new THREE.Matrix4().makeTranslation(CENTER.x, CENTER.y, CENTER.z).multiply(new THREE.Matrix4().makeScale(WIDTH, WIDTH, WIDTH));
  const post = new THREE.Matrix4().compose(new THREE.Vector3(dims[0] / 2, dims[1] / 2, 0), new THREE.Quaternion(), new THREE.Vector3(dims[0], dims[0], dims[0]));
  return view.multiply(galleryFromUnit).multiply(post.invert()).toArray();
}

describe('real-world picture tracking', () => {
  it('puts the 3D camera exactly where the real camera is, for any viewing angle', () => {
    for (const [x, y, z] of [[0, 0.25, 4], [1.4, 0.9, 2.6], [-2, -0.4, 3.1]] as const) {
      const real = new THREE.PerspectiveCamera();
      real.position.set(x, y, z);
      real.lookAt(CENTER.clone().add(new THREE.Vector3(0.2, -0.1, 0)));
      const pos = new THREE.Vector3();
      const quat = new THREE.Quaternion();
      expect(cameraFromPoster(trackerMatrix(real, [800, 1000]), [800, 1000], CENTER, WIDTH, pos, quat)).toBe(true);
      expect(pos.distanceTo(real.position)).toBeLessThan(1e-6);
      expect(Math.abs(quat.dot(real.quaternion))).toBeGreaterThan(1 - 1e-9);
    }
  });
  it('keeps the canvas on the real picture on screen', () => {
    const real = new THREE.PerspectiveCamera(50, 0.5, 0.05, 50);
    real.position.set(0.8, 0.5, 3); real.lookAt(0, 0, 0);
    const pos = new THREE.Vector3(); const quat = new THREE.Quaternion();
    cameraFromPoster(trackerMatrix(real, [640, 640]), [640, 640], CENTER, WIDTH, pos, quat);
    const virtual = real.clone(); virtual.position.copy(pos); virtual.quaternion.copy(quat); virtual.updateMatrixWorld();
    real.updateMatrixWorld();
    for (const corner of [[-1.3, 1.55], [1.3, -1.05]]) {
      const p = new THREE.Vector3(corner[0], corner[1], 0);
      expect(p.clone().project(virtual).distanceTo(p.clone().project(real))).toBeLessThan(1e-6);
    }
  });
  it('rejects broken tracker data instead of jumping', () => {
    const pos = new THREE.Vector3(); const quat = new THREE.Quaternion();
    expect(cameraFromPoster([1, 2, 3], [100, 100], CENTER, WIDTH, pos, quat)).toBe(false);
    expect(cameraFromPoster(new Array(16).fill(0), [100, 100], CENTER, WIDTH, pos, quat)).toBe(false);
    expect(cameraFromPoster(new Array(16).fill(Number.NaN), [100, 100], CENTER, WIDTH, pos, quat)).toBe(false);
    expect(cameraFromPoster(new THREE.Matrix4().toArray(), [0, 100], CENTER, WIDTH, pos, quat)).toBe(false);
  });
  it('matches the field of view of the live camera as shown on screen', () => {
    // Portrait feed filling a portrait phone: the long side's ~64 degrees.
    expect(liveFeedFov(390, 844, 480, 640)).toBeCloseTo(64, 0);
    // Landscape feed cropped into a portrait screen: only its shorter side is vertical.
    expect(liveFeedFov(390, 844, 640, 480)).toBeCloseTo(50.2, 0);
    // With the tracker, its own focal length wins so poses and drawing agree.
    expect(liveFeedFov(480, 640, 480, 640, 1 / Math.tan(THREE.MathUtils.degToRad(22.5)))).toBeCloseTo(45, 5);
    expect(liveFeedFov(0, 844, 480, 640)).toBeNull();
  });
});
