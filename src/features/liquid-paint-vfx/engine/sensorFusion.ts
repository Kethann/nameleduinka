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
