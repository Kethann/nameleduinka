import * as THREE from 'three';

/**
 * Device orientation to camera rotation, for the turn-around room.
 * Same convention as three.js's former DeviceOrientationControls: with the
 * phone upright in portrait, the camera looks along -Z.
 */

const DEG = Math.PI / 180;
const Z_AXIS = new THREE.Vector3(0, 0, 1);
// Rotates the camera to look out of the back of the phone instead of the top.
const BACK_CAMERA = new THREE.Quaternion(-Math.sqrt(0.5), 0, 0, Math.sqrt(0.5));
const euler = new THREE.Euler();
const screenTurn = new THREE.Quaternion();
const forward = new THREE.Vector3();
const yawFix = new THREE.Quaternion();
const Y_AXIS = new THREE.Vector3(0, 1, 0);

/**
 * @param alpha compass-like rotation, degrees
 * @param beta front-back tilt, degrees
 * @param gamma left-right tilt, degrees
 * @param screenAngle screen rotation (0, 90, -90, 180), degrees
 */
export function deviceQuaternion(
  alpha: number,
  beta: number,
  gamma: number,
  screenAngle: number,
  out = new THREE.Quaternion(),
): THREE.Quaternion {
  euler.set(beta * DEG, alpha * DEG, -gamma * DEG, 'YXZ');
  out.setFromEuler(euler);
  out.multiply(BACK_CAMERA);
  out.multiply(screenTurn.setFromAxisAngle(Z_AXIS, -screenAngle * DEG));
  return out;
}

/** Heading of the camera around the vertical axis, radians. 0 = looking along -Z. */
export function yawOf(q: THREE.Quaternion): number {
  forward.set(0, 0, -1).applyQuaternion(q);
  return Math.atan2(-forward.x, -forward.z);
}

/** Turn the whole view so that `yaw` becomes straight ahead. */
export function applyYawOffset(q: THREE.Quaternion, yaw: number, out = new THREE.Quaternion()): THREE.Quaternion {
  yawFix.setFromAxisAngle(Y_AXIS, -yaw);
  return out.copy(yawFix).multiply(q);
}

export function screenAngle(): number {
  const a = screen.orientation?.angle;
  if (typeof a === 'number') return a;
  const legacy = (window as Window & { orientation?: number }).orientation;
  return typeof legacy === 'number' ? legacy : 0;
}

/** Position for a room item: azimuth positive = to the right, elevation positive = up. */
export function roomPosition(azimuthDeg: number, elevationDeg: number, distance: number, out = new THREE.Vector3()) {
  const az = azimuthDeg * DEG;
  const el = elevationDeg * DEG;
  return out.set(Math.sin(az) * Math.cos(el) * distance, Math.sin(el) * distance, -Math.cos(az) * Math.cos(el) * distance);
}
