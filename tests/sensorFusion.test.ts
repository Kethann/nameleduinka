import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { headingOf, levelMap, poseMap, tiltDegrees } from '../src/features/liquid-paint-vfx/engine/sensorFusion';
import { deviceQuaternion } from '../src/room/orientation';

const q = (x: number, y: number, z: number, order: THREE.EulerOrder = 'YXZ') =>
  new THREE.Quaternion().setFromEuler(new THREE.Euler(THREE.MathUtils.degToRad(x), THREE.MathUtils.degToRad(y), THREE.MathUtils.degToRad(z), order));
const same = (a: THREE.Quaternion, b: THREE.Quaternion) => expect(Math.abs(a.dot(b))).toBeGreaterThan(1 - 1e-9);

describe('phone motion for any picture placement', () => {
  // How the picture sits in the real world: on a wall, flat on a table, on the floor turned, tilted on an easel.
  const placements = {
    wall: new THREE.Quaternion(),
    wallFacingEast: q(0, -90, 0),
    tableFlat: q(-90, 0, 0),
    floorTurned: q(-90, 37, 0),
    easelTilted: q(-20, 120, 8),
  };
  for (const [name, galleryFromEarth] of Object.entries(placements)) {
    it(`keeps the content fixed when the phone turns (${name})`, () => {
      // The real phone at the moment the picture was last tracked, and the matching gallery camera.
      const phone0 = q(-35, 20, 5);
      const camera0 = galleryFromEarth.clone().multiply(phone0);
      const map = poseMap(camera0, phone0);
      // The phone then turns and tilts any way: the gallery camera must follow exactly.
      for (const phone of [q(-10, 60, 0), q(-80, -30, 12), q(15, 170, -5)]) {
        same(map.clone().multiply(phone), galleryFromEarth.clone().multiply(phone));
      }
    });
  }

  it('reads tilt like a level: flat 0°, upright 90°, facing up 180°', () => {
    // deviceorientation beta: 0 = lying flat screen-up (back camera faces the floor), 90 = upright.
    expect(tiltDegrees(deviceQuaternion(0, 0, 0, 0))).toBeCloseTo(0, 5);
    expect(tiltDegrees(deviceQuaternion(0, 90, 0, 0))).toBeCloseTo(90, 5);
    expect(tiltDegrees(deviceQuaternion(130, 45, 0, 0))).toBeCloseTo(45, 5);
    expect(tiltDegrees(deviceQuaternion(0, 180, 0, 0))).toBeCloseTo(180, 5);
    // Holding it sideways (landscape) does not change the tilt.
    expect(tiltDegrees(deviceQuaternion(20, 90, 0, 90))).toBeCloseTo(90, 5);
  });

  it('with no picture seen, keeps real gravity and only matches the heading', () => {
    const view = q(0, 25, 0); // the view looks level, turned 25°
    const phone = deviceQuaternion(200, 60, 0, 0); // phone tilted 30° below level, any compass heading
    const camera = levelMap(view, phone).multiply(phone);
    expect(tiltDegrees(camera)).toBeCloseTo(tiltDegrees(phone), 6);
    expect(headingOf(camera)).toBeCloseTo(headingOf(view), 6);
  });

  it('has a stable heading even looking straight down at a picture on the floor', () => {
    const down = deviceQuaternion(40, 0.01, 0, 0);
    const downTurned = deviceQuaternion(70, 0.01, 0, 0);
    expect(Number.isFinite(headingOf(down))).toBe(true);
    expect(Math.abs(THREE.MathUtils.radToDeg(headingOf(downTurned) - headingOf(down)))).toBeCloseTo(30, 0);
  });
});
