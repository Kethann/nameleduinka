import { describe, expect, it } from 'vitest';
import {
  cosineSimilarity,
  DEFAULT_ALIGNED_QUAD,
  detectFrameQuadFromRgba,
  extractCompactEmbedding,
  matchByEmbedding,
  normalize224Rgb,
  perspectiveWarpRgba,
  projectMatrixToQuad,
} from '../src/ar/visionScanner';

function makePatternRgba(width: number, height: number, warm: boolean): Uint8ClampedArray {
  const buf = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      const fx = x / width;
      const fy = y / height;
      buf[i] = warm ? Math.round(40 + fx * 200) : Math.round(20 + fy * 50);
      buf[i + 1] = warm ? Math.round(90 + fy * 110) : Math.round(120 + fx * 110);
      buf[i + 2] = warm ? Math.round(30 + (1 - fx) * 60) : Math.round(180 + fy * 70);
      buf[i + 3] = 255;
    }
  }
  return buf;
}

describe('visionScanner pipeline', () => {
  it('warps an angled quad into a 224x224 normalized tensor and L2 embedding', () => {
    const src = makePatternRgba(320, 240, true);
    const warped = perspectiveWarpRgba(src, 320, 240, DEFAULT_ALIGNED_QUAD, 224, 224);
    expect(warped.length).toBe(224 * 224 * 4);

    const norm = normalize224Rgb(warped);
    expect(norm.length).toBe(224 * 224 * 3);
    expect(Number.isFinite(norm[0])).toBe(true);

    const emb = extractCompactEmbedding(norm);
    expect(emb.length).toBe(128);
    let magSq = 0;
    for (const v of emb) magSq += v * v;
    expect(Math.sqrt(magSq)).toBeCloseTo(1, 3);
  });

  it('matches identical embeddings and distinguishes different artwork patterns via cosine similarity', () => {
    const warmWarp = perspectiveWarpRgba(makePatternRgba(240, 240, true), 240, 240, DEFAULT_ALIGNED_QUAD, 224, 224);
    const coolWarp = perspectiveWarpRgba(makePatternRgba(240, 240, false), 240, 240, DEFAULT_ALIGNED_QUAD, 224, 224);

    const warmEmb = extractCompactEmbedding(normalize224Rgb(warmWarp));
    const coolEmb = extractCompactEmbedding(normalize224Rgb(coolWarp));

    expect(cosineSimilarity(warmEmb, warmEmb)).toBeCloseTo(1, 4);
    expect(cosineSimilarity(warmEmb, coolEmb)).toBeLessThan(0.85);

    const match = matchByEmbedding(
      warmEmb,
      [
        { id: 'cool', title: 'Cool Sea', vector: coolEmb },
        { id: 'warm', title: 'Warm Sun', vector: warmEmb },
      ],
      0.85,
    );
    expect(match?.id).toBe('warm');
    expect(match?.similarity).toBeGreaterThan(0.99);
  });

  it('projects a 4x4 pose matrix into valid normalized quad corners', () => {
    // Column-major identity placed at z = -1.6
    const matrix = [
      1, 0, 0, 0,
      0, 1, 0, 0,
      0, 0, 1, 0,
      0, 0, -1.6, 1,
    ];
    const quad = projectMatrixToQuad(matrix, 0.8, 1.6);
    expect(quad).not.toBeNull();
    expect(quad!.tl.x).toBeGreaterThan(0.03);
    expect(quad!.tr.x).toBeGreaterThan(quad!.tl.x);
    expect(quad!.bl.y).toBeGreaterThan(quad!.tl.y);
  });

  it('detects high-contrast frame bounds from an RGBA image', () => {
    const w = 160;
    const h = 120;
    const buf = new Uint8ClampedArray(w * h * 4);
    // Draw a bright centered rectangle inside dark surroundings
    for (let y = 25; y < 95; y++) {
      for (let x = 35; x < 125; x++) {
        const i = (y * w + x) * 4;
        buf[i] = 240;
        buf[i + 1] = 220;
        buf[i + 2] = 180;
        buf[i + 3] = 255;
      }
    }
    const quad = detectFrameQuadFromRgba(buf, w, h);
    expect(quad.tl.x).toBeGreaterThan(0.15);
    expect(quad.tr.x).toBeLessThan(0.85);
  });
});
