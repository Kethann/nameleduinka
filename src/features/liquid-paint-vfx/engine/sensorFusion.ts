import * as THREE from 'three';

/**
 * Phone motion sensor → gallery camera, for any way the picture is placed.
 *
 * The sensor gives the phone's rotation in an Earth frame (Y = up, against
 * gravity). The gallery has its own frame (built around the picture). One
 * fixed rotation `map` links the two: galleryCamera = map × sensor. Because
 * the phone's turns are applied on the right (in the phone's own frame), the
 * result is right whether the picture hangs on a wall, lies on a table or the
 * floor, or is tilted, facing any direction.
 */

const forward = new THREE.Vector3();
const top = new THREE.Vector3();
const Y = new THREE.Vector3(0, 1, 0);
const inverse = new THREE.Quaternion();
const yawQ = new THREE.Quaternion();

/** Heading around the vertical axis (radians). Uses the top edge of the phone when it looks straight up or down. */
export function headingOf(q: THREE.Quaternion): number {
  forward.set(0, 0, -1).applyQuaternion(q);
  if (forward.x * forward.x + forward.z * forward.z > 0.02) return Math.atan2(-forward.x, -forward.z);
  top.set(0, 1, 0).applyQuaternion(q);
  // Looking down, the phone's top points ahead; looking up, it points behind.
  const sign = forward.y < 0 ? 1 : -1;
  return Math.atan2(-top.x * sign, -top.z * sign);
}

/** The map that makes the sensor reproduce a known camera pose exactly (from the tracked picture). */
export function poseMap(pose: THREE.Quaternion, sensor: THREE.Quaternion, out = new THREE.Quaternion()): THREE.Quaternion {
  return out.copy(pose).multiply(inverse.copy(sensor).invert()).normalize();
}

/**
 * A "level" map for when no picture has been seen: tilt comes straight from
 * gravity (like a spirit level: flat = looking down, upright = level), and only
 * the heading is matched to where the view already looks, so nothing jumps sideways.
 */
export function levelMap(view: THREE.Quaternion, sensor: THREE.Quaternion, out = new THREE.Quaternion()): THREE.Quaternion {
  return out.copy(yawQ.setFromAxisAngle(Y, headingOf(view) - headingOf(sensor)));
}

/** Phone tilt like a level: 0° lying flat (camera facing the floor), 90° held upright, 180° facing the ceiling. */
export function tiltDegrees(sensor: THREE.Quaternion): number {
  forward.set(0, 0, -1).applyQuaternion(sensor);
  return THREE.MathUtils.radToDeg(Math.acos(THREE.MathUtils.clamp(-forward.y, -1, 1)));
}

/**
 * One Euro filter for the tracked camera position (Casiez et al. 2012): it
 * smooths hard while the phone is still (no shake from tracker noise) and
 * opens up as it moves (no lag). Units: gallery units and seconds.
 */
export class OneEuroVec3 {
  private value: THREE.Vector3 | null = null;
  private readonly speed = new THREE.Vector3();
  private readonly raw = new THREE.Vector3();
  constructor(private readonly minCutoff = 1.0, private readonly beta = 1.5, private readonly speedCutoff = 1.0) {}

  reset(): void { this.value = null; this.speed.set(0, 0, 0); }

  filter(input: THREE.Vector3, dt: number, out = new THREE.Vector3()): THREE.Vector3 {
    if (!this.value || !(dt > 0)) { this.value = input.clone(); this.speed.set(0, 0, 0); return out.copy(input); }
    const alpha = (cutoff: number) => { const tau = 1 / (2 * Math.PI * cutoff); return 1 / (1 + tau / dt); };
    this.raw.copy(input).sub(this.value).divideScalar(dt);
    this.speed.lerp(this.raw, alpha(this.speedCutoff));
    this.value.lerp(input, alpha(this.minCutoff + this.beta * this.speed.length()));
    return out.copy(this.value);
  }
}

/** How close (gallery z) flying layers may come in Camera view: never nearer than 45% of the way to the phone, nor 0.6 units from the lens. */
export function cameraNearLimit(cameraDistance: number, closeness = 0): number {
  // closeness 0..1 (the creator's "bring closer"): layers may come right up to the phone, never into the lens.
  const k = Math.max(0, Math.min(1, closeness));
  return cameraDistance - Math.max(0.6 - 0.35 * k, cameraDistance * 0.45 * (1 - 0.65 * k));
}
