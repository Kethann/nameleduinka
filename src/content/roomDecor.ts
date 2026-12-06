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

/** Frame build sizes, shared with the 3D frame so layouts know each frame's real outside size. */
export const DECOR_MAT = 0.07;
export const decorFrameBar = (frameWidth: number) => 0.018 + frameWidth * 0.09;

/** Outside size (scene units) of a framed picture at size 1, from the picture's width / height. */
export function frameFootprint(aspect: number, item: Pick<RoomDecor, 'mat' | 'frameWidth'>): { w: number; h: number } {
  const a = Number.isFinite(aspect) && aspect > 0 ? aspect : 1;
  const w = a >= 1 ? 1 : a;
  const h = a >= 1 ? 1 / a : 1;
  const edge = (item.mat === 'none' ? 0 : DECOR_MAT) + decorFrameBar(item.frameWidth);
  return { w: w + edge * 2, h: h + edge * 2 };
}

export const PHOTO_WALL_LAYOUTS = ['grid', 'salon', 'row', 'stairs'] as const;
export type PhotoWallLayout = typeof PHOTO_WALL_LAYOUTS[number];

/** Frame looks applied to every framed picture at once. */
export const FRAME_STYLE_PRESETS = {
  classic: { label: 'Classic black', frame: 'black', frameWidth: 0.35, mat: 'white', depth: 0.4 },
  modern: { label: 'Thin modern', frame: 'black', frameWidth: 0.05, mat: 'none', depth: 0.25 },
  gallery: { label: 'Gallery white', frame: 'white', frameWidth: 0.3, mat: 'white', depth: 0.5 },
  warm: { label: 'Warm wood', frame: 'wood', frameWidth: 0.45, mat: 'cream', depth: 0.45 },
  grand: { label: 'Grand gold', frame: 'gold', frameWidth: 0.85, mat: 'cream', depth: 0.7 },
} as const satisfies Record<string, Pick<RoomDecor, 'frame' | 'frameWidth' | 'mat' | 'depth'> & { label: string }>;
export type FrameStylePreset = keyof typeof FRAME_STYLE_PRESETS;

type Box = { cx: number; cy: number; w: number; h: number };

/** Lay out n frames (outside sizes at size 1) in a box: returns each frame's centre and size. */
function layoutIn(kind: PhotoWallLayout, frames: Array<{ w: number; h: number }>, box: Box): Array<{ cx: number; cy: number; size: number }> {
  const n = frames.length;
  if (!n) return [];
  const fit = (f: { w: number; h: number }, cw: number, ch: number) => Math.max(0.2, Math.min(3, Math.min(cw / f.w, ch / f.h)));
  const out: Array<{ cx: number; cy: number; size: number }> = [];
  if (kind === 'row' || kind === 'stairs') {
    // One line (two for many pictures), all at the same height; stairs rise from left to right.
    const rows = kind === 'row' && n > 5 ? 2 : 1;
    const perRow = Math.ceil(n / rows);
    const rowH = (box.h / rows) * (kind === 'stairs' ? 0.55 : 0.8);
    for (let r = 0; r < rows; r++) {
      const items = frames.slice(r * perRow, (r + 1) * perRow);
      // Same height for all: widths follow each picture's shape; shrink the whole row if it is too wide.
      let size = items.map((f) => rowH / f.h);
      const gap = 0.16;
      const total = items.reduce((sum, f, i) => sum + f.w * size[i]!, 0) + gap * (items.length - 1);
      const k = Math.min(1, box.w / total);
      size = size.map((s) => Math.max(0.2, Math.min(3, s * k)));
      const used = items.reduce((sum, f, i) => sum + f.w * size[i]!, 0) + gap * k * (items.length - 1);
      let x = box.cx - used / 2;
      items.forEach((f, i) => {
        const w = f.w * size[i]!;
        const t = items.length > 1 ? i / (items.length - 1) : 0.5;
        const cy = kind === 'stairs' ? box.cy - box.h * 0.22 + t * box.h * 0.44 : box.cy + (rows === 2 ? (r === 0 ? 1 : -1) * box.h * 0.25 : 0);
        out.push({ cx: x + w / 2, cy, size: size[i]! });
        x += w + gap * k;
      });
    }
    return out;
  }
  if (kind === 'salon' && n >= 3) {
    // Like a hung gallery wall: the first picture large in the middle, the others in smaller pairs either side.
    const cols: number[][] = [[0]];
    let side = 1;
    for (let i = 1; i < n; i += 2) {
      const col = i + 1 < n ? [i, i + 1] : [i];
      if (side > 0) cols.push(col); else cols.unshift(col);
      side = -side;
    }
    const weight = cols.map((c) => (c.includes(0) ? 1.6 : 1));
    const unit = box.w / weight.reduce((a, b) => a + b, 0);
    let x = box.cx - box.w / 2;
    cols.forEach((col, ci) => {
      const cw = unit * weight[ci]!;
      const ch = col.length === 1 && col[0] === 0 ? box.h * 0.85 : (box.h * 0.88) / col.length;
      col.forEach((index, k) => {
        const cy = col.length === 1 ? box.cy : box.cy + (k === 0 ? 1 : -1) * (box.h * 0.88) / 4;
        out[index] = { cx: x + cw / 2, cy, size: fit(frames[index]!, cw * 0.8, ch * 0.8) };
      });
      x += cw;
    });
    return out;
  }
  // Grid: columns and rows to suit the box's shape; a short last row is centred.
  const cols = Math.max(1, Math.min(n, Math.round(Math.sqrt(n * (box.w / box.h)))));
  const rows = Math.ceil(n / cols);
  const cw = box.w / cols; const ch = box.h / rows;
  frames.forEach((f, i) => {
    const r = Math.floor(i / cols);
    const inRow = r === rows - 1 ? n - r * cols : cols;
    const c = i - r * cols;
    out.push({ cx: box.cx + (c - (inRow - 1) / 2) * cw, cy: box.cy + ((rows - 1) / 2 - r) * ch, size: fit(f, cw * 0.8, ch * 0.8) });
  });
  return out;
}

/**
 * Arrange every framed picture as a photo wall on one wall, in the chosen layout. The layout adapts to how
 * many pictures there are and to each picture's own shape. On the back wall they go either side of the main
 * picture. Other decoration is left where it is. `aspects[i]` is the width / height of decor picture i.
 */
export function arrangePhotoWall(decor: readonly RoomDecor[], aspects: readonly number[], layout: PhotoWallLayout, wall: RoomDecor['wall']): RoomDecor[] {
  const R = DECOR_ROOM;
  const indices = decor.map((d, i) => (d.kind === 'frame' && d.visible ? i : -1)).filter((i) => i >= 0);
  if (!indices.length) return [...decor];
  const out = decor.map((d) => ({ ...d }));
  const uy = R.height / 2 - 0.35;
  const place = (group: number[], box: Box, ux: number) => {
    const frames = group.map((i) => frameFootprint(aspects[decor[i]!.image ?? -1] ?? 1, decor[i]!));
    layoutIn(layout, frames, box).forEach((p, k) => {
      const i = group[k]!;
      out[i] = { ...out[i]!, wall, rotation: 0, size: Math.round(p.size * 100) / 100,
        x: Math.round(clamp1(p.cx / ux) * 1000) / 1000, y: Math.round(clamp1(p.cy / uy) * 1000) / 1000 };
    });
  };
  if (wall === 'back') {
    // Either side of the main picture (it hangs in the middle of the back wall).
    const ux = R.width / 2 - 0.45;
    const half = Math.ceil(indices.length / 2);
    const box = (side: number): Box => ({ cx: side * 2.95, cy: 0.2, w: 2.3, h: 3.4 });
    place(indices.slice(0, half), box(-1), ux);
    place(indices.slice(half), box(1), ux);
  } else {
    // Side walls: towards the back of the room, where it is seen from the usual viewing spot.
    const ux = R.depth / 2 - 0.6;
    // Across runs to the right as you face the wall: towards the back on the left wall, the front on the right.
    place(indices, { cx: wall === 'left' ? 1.5 : -1.5, cy: 0.25, w: 4.4, h: 3.0 }, ux);
  }
  return out;
}
