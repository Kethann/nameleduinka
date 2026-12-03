import type { MediaPlacement } from './gallerySettings';

/** Layer offsets compose with the queue animation, not the viewer camera. */
export function placeMedia(base: { x: number; y: number; z: number; scale: number }, placement: MediaPlacement) {
  const size = base.scale * placement.scale;
  return {
    x: base.x + placement.x, y: base.y + placement.y, z: base.z + placement.z,
    rotation: placement.rotation * Math.PI / 180,
    width: size * placement.width, height: size * placement.height, size,
  };
}
