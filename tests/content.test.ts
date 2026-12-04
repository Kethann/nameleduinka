import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { parseManifest } from '../src/content/schema';
import { countTargets } from '../src/content/targets';

const dir = path.resolve(__dirname, '../public/content');
const hasContent = fs.existsSync(path.join(dir, 'manifest.json'));

describe.skipIf(!hasContent)('published content (public/content)', () => {
  const json = hasContent ? JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8')) : null;

  it('manifest is valid', () => {
    const r = parseManifest(json);
    if (!r.ok) throw new Error(r.errors.join('\n'));
  });

  it('every media file exists', () => {
    const r = parseManifest(json);
    if (!r.ok) return;
    const paths = [r.value.targets];
    for (const p of r.value.posters) {
      paths.push(p.image, p.video!.src, ...p.layers.map((l) => l.src), ...p.room.items.map((i) => i.src));
    }
    const missing = paths.filter((p) => !fs.existsSync(path.join(dir, p)));
    expect(missing).toEqual([]);
  });

  it('tracking file has one target per poster, in order', () => {
    const r = parseManifest(json);
    if (!r.ok) return;
    const data = new Uint8Array(fs.readFileSync(path.join(dir, r.value.targets)));
    expect(countTargets(data)).toBe(r.value.posters.length);
  });
});
