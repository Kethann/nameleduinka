import { describe, expect, it } from 'vitest';
import { roomDecorSchema, type RoomDecor } from '../src/content/gallerySettings';
import { arrangePhotoWall, DECOR_ROOM, FRAME_STYLE_PRESETS, frameFootprint, PHOTO_WALL_LAYOUTS } from '../src/content/roomDecor';

const R = DECOR_ROOM;
const aspectsFor = (n: number) => Array.from({ length: n }, (_, i) => [1.5, 0.67, 1, 0.8, 1.33, 0.56][i % 6]!);
const framesFor = (n: number): RoomDecor[] => Array.from({ length: n }, (_, i) => roomDecorSchema.parse({ kind: 'frame', image: i }));

function rects(decor: RoomDecor[], aspects: number[]) {
  return decor.filter((d) => d.kind === 'frame').map((d) => {
    const f = frameFootprint(aspects[d.image!]!, d);
    const ux = d.wall === 'back' ? R.width / 2 - 0.45 : R.depth / 2 - 0.6;
    const cx = d.x * ux; const cy = d.y * (R.height / 2 - 0.35);
    return { x0: cx - (f.w * d.size) / 2, x1: cx + (f.w * d.size) / 2, y0: cy - (f.h * d.size) / 2, y1: cy + (f.h * d.size) / 2, wall: d.wall };
  });
}

describe('photo wall layouts', () => {
  for (const layout of PHOTO_WALL_LAYOUTS) for (const wall of ['back', 'left', 'right'] as const) {
    it(`${layout} on the ${wall} wall: no overlaps, on the wall, clear of the main picture, for 1-14 photos`, () => {
      for (let n = 1; n <= 14; n++) {
        const aspects = aspectsFor(n);
        const out = arrangePhotoWall(framesFor(n), aspects, layout, wall);
        expect(out).toHaveLength(n);
        for (const d of out) {
          expect(d.wall).toBe(wall);
          expect(Math.abs(d.x)).toBeLessThanOrEqual(1);
          expect(Math.abs(d.y)).toBeLessThanOrEqual(1);
          expect(d.size).toBeGreaterThanOrEqual(0.2);
          expect(() => roomDecorSchema.parse(d)).not.toThrow();
        }
        const rs = rects(out, aspects);
        for (let a = 0; a < rs.length; a++) {
          for (let b = a + 1; b < rs.length; b++) {
            const p = rs[a]!; const q = rs[b]!;
            const overlap = p.x0 < q.x1 - 0.01 && q.x0 < p.x1 - 0.01 && p.y0 < q.y1 - 0.01 && q.y0 < p.y1 - 0.01;
            expect(overlap, `${layout} n=${n}: frames ${a} and ${b} overlap`).toBe(false);
          }
          // The main picture hangs in the middle of the back wall (about 1.5 units either side).
          if (wall === 'back') expect(Math.min(Math.abs(rs[a]!.x0), Math.abs(rs[a]!.x1)), `${layout} n=${n}`).toBeGreaterThan(1.5);
          // Within the wall's height.
          expect(rs[a]!.y1).toBeLessThanOrEqual(R.height / 2 + 0.01);
          expect(rs[a]!.y0).toBeGreaterThanOrEqual(-R.height / 2 - 0.01);
        }
      }
    });
  }

  it('leaves other decoration alone and keeps the frame look', () => {
    const decor = [roomDecorSchema.parse({ kind: 'text', text: 'Hi', x: 0.3, y: 0.4 }), ...framesFor(3).map((d) => ({ ...d, frame: 'gold' as const }))];
    const out = arrangePhotoWall(decor, aspectsFor(3), 'salon', 'left');
    expect(out[0]).toEqual(decor[0]);
    expect(out.slice(1).every((d) => d.frame === 'gold' && d.wall === 'left')).toBe(true);
  });

  it('frame style presets are valid frame settings', () => {
    for (const preset of Object.values(FRAME_STYLE_PRESETS)) {
      const { label: _label, ...look } = preset;
      expect(() => roomDecorSchema.parse({ kind: 'frame', ...look })).not.toThrow();
    }
  });
});
