import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MediaDepthQueue } from '../src/features/liquid-paint-vfx/engine/mediaQueue';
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
  const context = { clearRect() {}, drawImage() {}, getImageData: () => ({ data: new Uint8ClampedArray(16 * 16 * 4).fill(180) }) };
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
  it('does not seek videos when floating frames wrap', async () => {
    await queue.setVideoClips(clips(1));
    for (let i = 0; i < 10; i++) queue.update(12, i * 12, 1);
    expect(videos[0]!.seeks).toBe(0);
    expect(queue.group.children.filter((mesh) => mesh.visible)).toHaveLength(1);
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
