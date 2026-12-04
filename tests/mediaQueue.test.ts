import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { layerOrder, MediaDepthQueue, wrapLayerText } from '../src/features/liquid-paint-vfx/engine/mediaQueue';
import { DEFAULT_MEDIA_PLACEMENT } from '../src/content/gallerySettings';

class Video extends EventTarget {
  src = ''; loop = false; muted = true; playsInline = true; preload = ''; crossOrigin = '';
  paused = true; readyState = 4; duration = 12; volume = 0; seeks = 0;
  get currentTime() { return 0; }
  set currentTime(_value: number) { this.seeks++; }
  play = vi.fn(async () => { this.paused = false; });
  pause = vi.fn(() => { this.paused = true; });
  removeAttribute = vi.fn(() => { this.src = ''; });
  load() { if (this.src) queueMicrotask(() => this.dispatchEvent(new Event('canplay'))); }
}
let videos: Video[];
let queue: MediaDepthQueue;
beforeEach(() => {
  videos = [];
  const context = { clearRect() {}, drawImage() {}, fillText() {}, measureText: (s: string) => ({ width: s.length * 40 }),
    getImageData: () => ({ data: new Uint8ClampedArray(16 * 16 * 4).fill(180) }) };
  vi.stubGlobal('document', { createElement: (tag: string) => {
    if (tag === 'video') { const video = new Video(); videos.push(video); return video; }
    return { width: 0, height: 0, getContext: () => context };
  } });
  queue = new MediaDepthQueue([]);
});
afterEach(() => { queue.dispose(); vi.unstubAllGlobals(); });
const clips = (count: number) => Array.from({ length: count }, (_, i) => ({ id: String(i), name: `Clip ${i}`, url: `blob:clip${i}`, duration: 12 }));

describe('gallery video workload', () => {
  it('creates only one decoder for one uploaded clip and shares it with the target frame', async () => {
    await queue.setVideoClips(clips(1));
    expect(videos).toHaveLength(1);
    expect(queue.getTargetVideoTexture()!.image).toBe(videos[0]);
    queue.update(0.02, 1, 1, true);
    expect(queue.group.children.every((mesh) => !mesh.visible)).toBe(true);
  });
  it('uses at most one decoder per distinct clip slot and releases it on replacement', async () => {
    await queue.setVideoClips(clips(4));
    const previous = [...videos];
    expect(previous).toHaveLength(4);
    await queue.setVideoClips(clips(1));
    expect(previous.every((video) => video.paused && video.src === '')).toBe(true);
    expect(videos.filter((video) => video.src)).toHaveLength(1);
  });
  it('does not seek videos when floating frames wrap, and layered copies share one decoder', async () => {
    await queue.setVideoClips(clips(1));
    for (let i = 0; i < 10; i++) queue.update(12, i * 12, 1);
    expect(videos[0]!.seeks).toBe(0);
    // One clip fills the air with three overlapping copies, all on the same decoder.
    expect(queue.group.children.filter((mesh) => mesh.visible)).toHaveLength(3);
    expect(videos).toHaveLength(1);
  });
  it('suspends decoding without losing the user pause state', async () => {
    await queue.setVideoClips(clips(1));
    expect(videos[0]!.paused).toBe(false);
    queue.setSuspended(true); expect(videos[0]!.paused).toBe(true);
    queue.setSuspended(false); expect(videos[0]!.paused).toBe(false);
    queue.setPlaying(false); queue.setSuspended(true); queue.setSuspended(false);
    expect(videos[0]!.paused).toBe(true);
    queue.setPlaying(true); expect(videos[0]!.paused).toBe(false);
  });
  it('does not start a late-loaded video while suspended', async () => {
    queue.setSuspended(true);
    await queue.setVideoClips(clips(1));
    expect(videos[0]!.play).not.toHaveBeenCalled();
    queue.setSuspended(false);
    expect(videos[0]!.play).toHaveBeenCalledOnce();
  });
  it('pauses hidden media instead of decoding or drawing invisible layers', async () => {
    await queue.setVideoClips(clips(1));
    queue.setPlacements([{ ...DEFAULT_MEDIA_PLACEMENT, visible: false }], []);
    queue.update(0.01, 1, 1);
    expect(videos[0]!.paused).toBe(true);
    expect(queue.group.children.every((mesh) => !mesh.visible)).toBe(true);
    queue.setPlacements([], []);
    expect(videos[0]!.paused).toBe(false);
  });
});

const photo = (id: string) => ({ id, name: `${id}.jpg`, url: `blob:${id}`, image: { naturalWidth: 1600, naturalHeight: 900 } as HTMLImageElement });
const visibleTextures = () => queue.group.children.filter((m) => m.visible)
  .map((m) => ((m as unknown as { material: { uniforms: { uTex: { value: unknown } } } }).material.uniforms.uTex.value));

describe('mixed layers', () => {
  it('keeps videos playing when pictures are added, and pictures when videos are added', async () => {
    await queue.setVideoClips(clips(1));
    queue.setPhotoFrames([photo('a')]);
    expect(videos[0]!.src).toBe('blob:clip0');
    expect(videos[0]!.paused).toBe(false);
    await queue.setVideoClips(clips(2));
    queue.update(0.02, 1, 1);
    expect(queue.getMode()).toBe('media');
    const kinds = new Set(visibleTextures().map((t) => (t as { isVideoTexture?: boolean }).isVideoTexture ? 'video' : 'picture'));
    expect(kinds).toEqual(new Set(['video', 'picture']));
  });
  it('plays a pictures-only or text-only stack without any video', () => {
    queue.setTexts([{ text: 'Hello there', style: 'title', color: '#ffffff' }]);
    queue.update(0.02, 1, 1);
    expect(queue.getMode()).toBe('media');
    expect(videos).toHaveLength(0);
    expect(queue.group.children.some((m) => m.visible)).toBe(true);
    queue.setTexts([]); queue.setPhotoFrames([photo('b')]);
    expect(queue.getMode()).toBe('media');
  });
  it('shows the preview reel only while nothing is uploaded', async () => {
    expect(queue.getMode()).toBe('demo');
    await queue.setVideoClips(clips(1));
    queue.update(0.02, 1, 1, true);
    // The only clip plays inside the target frame; the reel must not appear in its place.
    expect(queue.group.children.every((m) => !m.visible)).toBe(true);
  });
  it('draws no light streak and keeps the smoke tinted by the media without dropping out', async () => {
    await queue.setVideoClips(clips(2));
    queue.setPhotoFrames([photo('c')]);
    const strengths: number[] = [];
    for (let i = 0; i < 200; i++) { queue.update(0.05, i * 0.05, 1); strengths.push(queue.getHeroTint().strength); }
    expect(queue.overlay.children).toHaveLength(0);
    // After easing in, the tint stays steady between layers instead of flickering to zero.
    expect(Math.min(...strengths.slice(60))).toBeGreaterThan(0.9);
  });
  it('gives every layer 3D edge smoke coloured by that layer\'s own media', async () => {
    await queue.setVideoClips(clips(1));
    queue.setPhotoFrames([photo('d')]);
    queue.update(0.02, 1, 1);
    const shown = queue.group.children.filter((m) => m.visible) as unknown as { children: { material: { uniforms: Record<string, { value: unknown }> } }[]; material: { uniforms: Record<string, { value: unknown }> } }[];
    expect(shown.length).toBeGreaterThan(0);
    for (const layer of shown) {
      expect(layer.children).toHaveLength(1);
      expect(layer.children[0]!.material.uniforms.uTex!.value).toBe(layer.material.uniforms.uTex!.value);
      expect(layer.children[0]!.material.uniforms.uIsVideo!.value).toBe(layer.material.uniforms.uIsVideo!.value);
    }
  });
  it('interleaves kinds and leaves the on-frame clip to the target', () => {
    expect(layerOrder({ video: 2, photo: 2, text: 1 }, false).map((r) => `${r.kind[0]}${r.index}`)).toEqual(['v0', 'p0', 't0', 'v1', 'p1']);
    expect(layerOrder({ video: 2, photo: 1, text: 0 }, true).map((r) => `${r.kind[0]}${r.index}`)).toEqual(['p0', 'v1']);
    // The creator's dragged order wins.
    expect(layerOrder({ video: 2, photo: 1, text: 1 }, false, ['text:0', 'video:1']).map((r) => `${r.kind[0]}${r.index}`))
      .toEqual(['t0', 'v1', 'v0', 'p0']);
    expect(layerOrder({ video: 0, photo: 0, text: 0 }, true)).toEqual([]);
  });
  it('wraps text layers into readable lines', () => {
    expect(wrapLayerText('one two three four five', 9)).toEqual(['one two', 'three', 'four five']);
    expect(wrapLayerText('first\nsecond', 20)).toEqual(['first', 'second']);
    expect(wrapLayerText('abcdefghijkl', 5)).toEqual(['abcde', 'fghij', 'kl']);
  });
});

describe('smoke frame around each layer', () => {
  for (const count of [16, 34]) {
    it(`builds a full frame with more smoke at the bottom and a few wisps over the edge (${count} puffs)`, async () => {
      const { layerSmokeLayout } = await import('../src/features/liquid-paint-vfx/engine/shaders');
      const puffs = layerSmokeLayout(count);
      expect(puffs).toHaveLength(count);
      const perSide = [0, 1, 2, 3].map((side) => puffs.filter((p) => p.side === side).length);
      expect(Math.min(...perSide)).toBeGreaterThan(1); // every side has smoke
      expect(perSide[0]).toBe(Math.max(...perSide)); // the bottom pools the most
      const wisps = puffs.filter((p) => p.wisp);
      expect(wisps.length).toBeGreaterThan(0);
      expect(wisps.length).toBeLessThan(count * 0.4);
      // Wisps only creep in a little: the middle of the picture or video stays clear.
      for (const w of wisps) expect(w.out).toBeGreaterThanOrEqual(-0.08);
      for (const p of puffs.filter((x) => !x.wisp)) expect(p.out).toBeGreaterThan(0);
      for (const p of puffs) { expect(p.u).toBeGreaterThanOrEqual(0); expect(p.u).toBeLessThanOrEqual(1); expect(p.v).toBeGreaterThanOrEqual(0); expect(p.v).toBeLessThanOrEqual(1); }
    });
  }
});
