import { describe, expect, it } from 'vitest';
import { pictureSignature, verifyPicture, VERIFY_SIZE } from '../src/ar/patchVerify';
import { MATCH_THRESHOLD, poseQuad } from '../src/ar/scanVerify';

const S = VERIFY_SIZE;
/** A busy test picture: shapes and gradients, so every part has its own content. */
function picture(seed: number, tweak?: (x: number, y: number, rgb: [number, number, number]) => [number, number, number]) {
  const out = new Uint8ClampedArray(S * S * 4);
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const i = (y * S + x) * 4;
    let r = 128 + 100 * Math.sin((x * (3 + seed)) / 17 + seed) * Math.cos((y * (2 + seed)) / 13);
    let g = 128 + 90 * Math.sin((x + y * (1 + seed * 0.3)) / 11);
    let b = ((x * 7 + y * (5 + seed)) % 97) * 2.4;
    if ((x - 50) ** 2 + (y - 60) ** 2 < 500) { r = 230; g = 40; b = 60; }
    if (x > 100 && x < 140 && y > 90 && y < 150) { r = 20; g = 30; b = 200 - seed * 10; }
    const c: [number, number, number] = tweak ? tweak(x, y, [r, g, b]) : [r, g, b];
    out[i] = c[0]; out[i + 1] = c[1]; out[i + 2] = c[2]; out[i + 3] = 255;
  }
  return pictureSignature(out);
}

describe('80% part-by-part match gate', () => {
  it('accepts the same picture under dimmer, warmer camera light', () => {
    const saved = picture(1);
    const scan = picture(1, (_x, _y, [r, g, b]) => [r * 0.7 + 12, g * 0.68 + 8, b * 0.6]);
    expect(verifyPicture(saved, scan, MATCH_THRESHOLD).ratio).toBeGreaterThanOrEqual(MATCH_THRESHOLD);
  });

  it('accepts the same picture with sensor noise', () => {
    let n = 7;
    const rand = () => ((n = (n * 16807) % 2147483647) / 2147483647 - 0.5) * 24;
    const saved = picture(2);
    const scan = picture(2, (_x, _y, [r, g, b]) => [r + rand(), g + rand(), b + rand()]);
    expect(verifyPicture(saved, scan, MATCH_THRESHOLD).ratio).toBeGreaterThanOrEqual(MATCH_THRESHOLD);
  });

  it('refuses a different picture', () => {
    expect(verifyPicture(picture(1), picture(4), MATCH_THRESHOLD).accepted).toBe(false);
  });

  it('refuses a picture where a large part is different (well under 80% alike)', () => {
    const saved = picture(3);
    const scan = picture(3, (x, y, rgb) => (x < S * 0.6 && y < S * 0.6 ? [255 - rgb[1], (x * 3) % 255, (y * 5) % 255] : rgb));
    const result = verifyPicture(saved, scan, MATCH_THRESHOLD);
    expect(result.ratio).toBeLessThan(MATCH_THRESHOLD);
    expect(result.accepted).toBe(false);
  });

  it('finds the picture corners exactly from the tracker pose', () => {
    // Identity view of a 100 x 50 picture 200 units in front, with a simple perspective projection (f = 2).
    const world = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -50, -25, -200, 1];
    const f = 2;
    const proj = [f, 0, 0, 0, 0, f, 0, 0, 0, 0, -1, -1, 0, 0, -0.2, 0];
    const quad = poseQuad(world, [100, 50], proj)!;
    expect(quad.tl.x).toBeCloseTo(0.5 - 0.25, 5); // x = -50 at z 200: ndc = 2 * -50 / 200 = -0.5
    expect(quad.tl.y).toBeCloseTo(0.5 - 0.125, 5); // top (y = +25) is above the centre
    expect(quad.br.x).toBeCloseTo(0.75, 5);
    expect(quad.br.y).toBeCloseTo(0.625, 5);
    // Behind the camera: no quad.
    expect(poseQuad([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 200, 1], [100, 50], proj)).toBeNull();
  });
});
