import { DECOR_WITH_IMAGE, roomDecorSchema, type RoomDecor, type RoomDecorKind } from './gallerySettings';

/** Free spots beside the picture on the back wall, nearest first, alternating sides. */
const SLOTS: ReadonlyArray<[number, number]> = [
  [0.62, 0.18], [-0.62, 0.18], [0.62, -0.32], [-0.62, -0.32], [0.86, 0.5], [-0.86, 0.5],
  [0.86, -0.12], [-0.86, -0.12], [0.62, 0.62], [-0.62, 0.62], [0.86, -0.55], [-0.86, -0.55],
];

/** A new decoration with sensible defaults, on the first free spot so items never stack on each other. */
export function newDecor(kind: RoomDecorKind, existing: readonly RoomDecor[], extra: Partial<RoomDecor> = {}): RoomDecor {
  const onBack = existing.filter((d) => d.wall === 'back' && d.visible);
  const floorStanding = kind === 'plant';
  const taken = (x: number, y: number) => onBack.some((d) => Math.abs(d.x - x) < 0.18 && (floorStanding || d.kind === 'plant'
    ? d.kind === 'plant' && floorStanding : Math.abs(d.y - y) < 0.25));
  // When every spot is used, step along the wall so the newest item is still visible on its own.
  const free = SLOTS.find(([x, y]) => !taken(x, floorStanding ? -0.78 : y))
    ?? [((existing.length * 0.37) % 1.6) - 0.8 >= 0 ? 0.9 : -0.9, 0.8 - ((existing.length * 0.23) % 1.5)] as [number, number];
  return roomDecorSchema.parse({
    kind,
    x: free[0],
    y: floorStanding ? -0.78 : free[1],
    size: kind === 'text' ? 0.9 : kind === 'neon' ? 0.8 : 1,
    text: kind === 'text' ? 'Your words' : '',
    ...extra,
  });
}

/**
 * Keep only the decor pictures still in use, in a compact order, and point each item at its new
 * index. Items whose picture is missing are dropped, so a saved project can never reference a gap.
 */
export function compactDecor<T>(decor: readonly RoomDecor[], images: readonly T[]): { decor: RoomDecor[]; images: T[] } {
  const remap = new Map<number, number>();
  const kept: T[] = [];
  const out: RoomDecor[] = [];
  for (const item of decor) {
    if (!DECOR_WITH_IMAGE.includes(item.kind)) { out.push({ ...item, image: undefined }); continue; }
    const index = item.image;
    if (index === undefined || !images[index]) continue;
    if (!remap.has(index)) { remap.set(index, kept.length); kept.push(images[index]!); }
    out.push({ ...item, image: remap.get(index)! });
  }
  return { decor: out, images: kept };
}

/** Room size shared by the 3D room and the decor placement (scene units). */
export const DECOR_ROOM = { width: 9.2, height: 5.4, depth: 8.6, floorY: -2.15, backZ: -0.14 } as const;

/**
 * Where a decoration sits: on the back wall beside the picture, or on a side wall.
 * Returns a world position and the Y rotation that faces it into the room.
 */
export function decorPose(item: Pick<RoomDecor, 'wall' | 'x' | 'y' | 'kind'>): { x: number; y: number; z: number; rotY: number } {
  const R = DECOR_ROOM;
  const centreY = R.floorY + R.height / 2;
  const y = centreY + item.y * (R.height / 2 - 0.35);
  // Plants stand out from the wall on the floor; everything else hangs flush.
  const off = item.kind === 'plant' ? 0.45 : item.kind === 'shelf' || item.kind === 'lamp' ? 0.02 : 0.035;
  if (item.wall === 'back') return { x: item.x * (R.width / 2 - 0.45), y, z: R.backZ + off, rotY: 0 };
  const midZ = R.backZ + R.depth / 2;
  const along = item.x * (R.depth / 2 - 0.6);
  // Facing the left wall, the back of the room is on your right; facing the right wall, on your left.
  if (item.wall === 'left') return { x: -R.width / 2 + off, y, z: midZ - along, rotY: Math.PI / 2 };
  return { x: R.width / 2 - off, y, z: midZ + along, rotY: -Math.PI / 2 };
}

const clamp1 = (v: number) => Math.max(-1, Math.min(1, v));
const round = (v: number) => Math.round(v * 1000) / 1000;

/** The opposite of decorPose: which spot on a wall a world point is (for dragging decor in 3D). */
export function decorFromPoint(wall: RoomDecor['wall'], point: { x: number; y: number; z: number }): { x: number; y: number } {
  const R = DECOR_ROOM;
  const centreY = R.floorY + R.height / 2;
  const y = round(clamp1((point.y - centreY) / (R.height / 2 - 0.35)));
  const midZ = R.backZ + R.depth / 2;
  if (wall === 'back') return { x: round(clamp1(point.x / (R.width / 2 - 0.45))), y };
  const along = wall === 'left' ? midZ - point.z : point.z - midZ;
  return { x: round(clamp1(along / (R.depth / 2 - 0.6))), y };
}

/** Which wall a world point is nearest to (walls are the back, left and right planes of the room). */
export function nearestWall(point: { x: number; z: number }): RoomDecor['wall'] {
  const R = DECOR_ROOM;
  const toBack = Math.abs(point.z - R.backZ);
  const toLeft = Math.abs(point.x + R.width / 2);
  const toRight = Math.abs(point.x - R.width / 2);
  return toBack <= toLeft && toBack <= toRight ? 'back' : toLeft <= toRight ? 'left' : 'right';
}
