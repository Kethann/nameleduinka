import * as THREE from 'three';

/**
 * Real-world tracking helpers for Camera view.
 *
 * MindAR reports the scanned picture's pose in camera space (camera at the
 * origin looking down -Z, as three.js). The gallery scene is built around its
 * own canvas, so instead of moving the whole scene we move the 3D camera: the
 * camera is placed where it must be for the gallery canvas to land exactly on
 * the real picture. Everything else (flying layers, smoke) keeps its depth
 * relative to the picture, so it stays glued to the real world.
 */

const post = new THREE.Matrix4();
const fit = new THREE.Matrix4();
const pose = new THREE.Matrix4();
const unitScale = new THREE.Vector3();
const ONE = new THREE.Quaternion();

/**
 * @param world MindAR worldMatrix (column-major) of the target, in target pixels
 * @param dims target width and height in pixels, as MindAR compiled it
 * @param canvasCenter gallery-world centre of the picture canvas
 * @param canvasWidth gallery-world width of the picture canvas
 * @returns false when the matrix is unusable
 */
export function cameraFromPoster(
  world: readonly number[],
  dims: readonly [number, number],
  canvasCenter: THREE.Vector3,
  canvasWidth: number,
  outPosition: THREE.Vector3,
  outQuaternion: THREE.Quaternion,
): boolean {
  if (world.length < 16 || !world.every(Number.isFinite) || !(canvasWidth > 0)) return false;
  const [w, h] = dims;
  if (!(w > 0) || !(h > 0)) return false;
  // Unit-width picture centred at its origin (same as the poster scanner's anchor).
  post.compose(unitScale.set(w / 2, h / 2, 0), ONE, new THREE.Vector3(w, w, w));
  // Gallery world -> unit picture: centre on the canvas and scale its width to 1.
  fit.makeScale(1 / canvasWidth, 1 / canvasWidth, 1 / canvasWidth)
    .multiply(new THREE.Matrix4().makeTranslation(-canvasCenter.x, -canvasCenter.y, -canvasCenter.z));
  pose.fromArray(world as number[]).multiply(post).multiply(fit);
  if (Math.abs(pose.determinant()) < 1e-12) return false;
  // Camera in gallery world is the inverse of gallery -> camera space.
  pose.invert().decompose(outPosition, outQuaternion, unitScale);
  return Number.isFinite(outPosition.x + outPosition.y + outPosition.z) && outQuaternion.lengthSq() > 0.5;
}

/** Typical phone main camera: about 64 degrees across the long side of the frame. */
const LONG_SIDE_HALF_TAN = Math.tan(THREE.MathUtils.degToRad(32));

/**
 * Vertical field of view (degrees) that matches the live camera feed as shown
 * with object-fit: cover, so rotating the phone moves 3D content at the same
 * rate as the real world behind it.
 * @param proj5 MindAR projection matrix element [5] when tracking (its exact focal); otherwise a typical lens is assumed
 */
export function liveFeedFov(viewW: number, viewH: number, feedW: number, feedH: number, proj5?: number): number | null {
  if (!(viewW > 0 && viewH > 0 && feedW > 0 && feedH > 0)) return null;
  const feedHalfTanV = proj5 && proj5 > 0 ? 1 / proj5 : LONG_SIDE_HALF_TAN * Math.min(1, feedH / feedW);
  // object-fit: cover crops the feed; only part of its height is on screen.
  const shownH = feedH * Math.max(viewW / feedW, viewH / feedH);
  return THREE.MathUtils.radToDeg(2 * Math.atan(feedHalfTanV * (viewH / shownH)));
}
