import { describe, expect, it } from 'vitest';
import { encode } from '@msgpack/msgpack';
import { unzipSync, strFromU8 } from 'fflate';
import { cardLayout } from '../src/gift/card';
import { onlyPoster } from '../src/content/gift';
import { buildContentPack } from '../src/content/exportPack';
import { parseManifest, posterSchema } from '../src/content/schema';
import { countTargets } from '../src/content/targets';
import type { Draft } from '../src/content/drafts';

const entry = (w: number) => ({
  targetImage: { width: w, height: 100 },
  matchingData: [{ maximaPoints: [], minimaPoints: [] }],
  trackingData: [{ points: [] }],
});
const mind = (...ws: number[]) => encode({ v: 2, dataList: ws.map(entry) });

describe('gift card layout', () => {
  it('puts the video window inside the card, centred, above the message strip', () => {
    for (const va of [0.5625, 1, 1.5, 1.7778]) {
      const l = cardLayout(va);
      expect(l.rect.height / l.rect.width).toBeCloseTo(va, 3);
      // Window stays inside the card.
      expect(l.rect.y + l.rect.height / 2).toBeLessThanOrEqual(l.aspect / 2 + 1e-6);
      expect(l.rect.y - l.rect.height / 2).toBeGreaterThan(-l.aspect / 2);
      expect(Math.abs(l.rect.x)).toBe(0);
      // Drawing fractions agree with the poster-space rect.
      expect(l.window.height * l.aspect).toBeCloseTo(l.rect.height, 3);
      expect(l.strip.top + l.strip.height).toBeCloseTo(1, 6);
    }
  });

  it('is accepted by the schema', () => {
    const l = cardLayout(1.7778);
    const r = posterSchema.safeParse({
      id: 'gift-abc', title: 'For Sam', image: 'gift-abc/card.png', aspect: l.aspect,
      video: { src: 'gift-abc/video.mp4', rect: l.rect }, unlisted: true, gift: { message: 'Hi', from: 'Alex' },
    });
    expect(r.success).toBe(true);
  });
});

describe('opening one gift', () => {
  it('keeps only that poster and its own tracking target', () => {
    const p = (id: string) => posterSchema.parse({ id, title: id, image: `${id}.png`, aspect: 1, video: { src: `${id}.mp4` } });
    const data = mind(10, 20, 30);
    const content = { manifest: { version: 1 as const, targets: 't', posters: [p('a'), p('b'), p('c')] }, targets: data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer };
    const one = onlyPoster(content, 'b')!;
    expect(one.manifest.posters.map((x) => x.id)).toEqual(['b']);
    expect(countTargets(new Uint8Array(one.targets))).toBe(1);
    expect(onlyPoster(content, 'zzz')).toBeNull();
  });
});

describe('publishing gifts', () => {
  const draft = (id: string, unlisted: boolean): Draft => ({
    id,
    poster: posterSchema.parse({
      id, title: id, image: `${id}/card.png`, aspect: 1.5, unlisted,
      video: { src: `${id}/video.mp4` },
    }),
    files: { [`${id}/card.png`]: new Blob(['png']), [`${id}/video.mp4`]: new Blob(['mp4']) },
    target: mind(100),
    updatedAt: 0,
  });

  it('keeps gifts out of the public list, each in its own folder with working paths', async () => {
    const zip = await buildContentPack([draft('poster-one', false), draft('gift-secret12345', true)]);
    const files = unzipSync(new Uint8Array(await zip.arrayBuffer()));
    const pub = parseManifest(JSON.parse(strFromU8(files['content/manifest.json']!)));
    expect(pub.ok && pub.value.posters.map((x) => x.id)).toEqual(['poster-one']);
    const gift = parseManifest(JSON.parse(strFromU8(files['content/gifts/gift-secret12345/manifest.json']!)));
    expect(gift.ok).toBe(true);
    if (!gift.ok) return;
    const g = gift.value.posters[0]!;
    expect(g.video!.src).toBe('../../gift-secret12345/video.mp4');
    // The relative path resolves to where the media really is in the pack.
    const resolved = new URL(g.video!.src, 'https://x.test/content/gifts/gift-secret12345/manifest.json').pathname;
    expect(resolved).toBe('/content/gift-secret12345/video.mp4');
    expect(files['content/gift-secret12345/video.mp4']).toBeTruthy();
    expect(countTargets(files['content/gifts/gift-secret12345/targets.mind']!)).toBe(1);
    expect(countTargets(files['content/targets.mind']!)).toBe(1);
  });

  it('a pack of only gifts has no public manifest', async () => {
    const zip = await buildContentPack([draft('gift-onlyone12345', true)]);
    const files = unzipSync(new Uint8Array(await zip.arrayBuffer()));
    expect(files['content/manifest.json']).toBeUndefined();
    expect(files['content/gifts/gift-onlyone12345/manifest.json']).toBeTruthy();
  });
});
