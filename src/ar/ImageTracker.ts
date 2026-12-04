import type { Controller as MindController } from 'mind-ar/dist/mindar-image.prod.js';

/**
 * Thin wrapper over MindAR's image-tracking controller.
 *
 * We use MindAR's core controller (not its ready-made three.js wrapper, which
 * targets an older three.js) and keep all scene code ours. Tracking stays
 * replaceable: everything else only sees "target i found at this matrix" and
 * "target i lost".
 */

export interface TrackerOptions {
  /** Lower = steadier but laggier. MindAR default 0.001. */
  filterMinCF?: number;
  /** Higher = less lag on fast moves. MindAR default 1000. */
  filterBeta?: number;
  /** Frames a target must be seen before it counts as a verified match. */
  warmupTolerance?: number;
  /** Frames a verified target may be missed before it counts as lost. */
  missTolerance?: number;
}

export type TrackerUpdate = (targetIndex: number, worldMatrix: number[] | null) => void;

let mindModule: Promise<typeof import('mind-ar/dist/mindar-image.prod.js')> | null = null;

/** MindAR is ~2 MB; load it only when scanning or compiling starts. */
export function loadMind() {
  // A failed load is not cached, so a later try (or the reload after a deploy) can succeed.
  mindModule ??= import('mind-ar/dist/mindar-image.prod.js').catch((error: unknown) => { mindModule = null; throw error; });
  return mindModule;
}

export class ImageTracker {
  private controller: MindController | null = null;
  private stopped = false;
  private readonly showing = new Set<number>();
  /** Width and height (pixels of the compiled image) of each target. */
  dimensions: [number, number][] = [];

  constructor(
    private readonly targets: ArrayBuffer,
    private readonly onUpdate: TrackerUpdate,
    private readonly options: TrackerOptions = {},
  ) {}

  /** Start tracking frames from a playing camera video. */
  async start(video: HTMLVideoElement): Promise<void> {
    const { Controller } = await loadMind();
    if (this.stopped) return;
    const w = video.videoWidth;
    const h = video.videoHeight;
    // MindAR reads the element's width/height attributes as the input size.
    video.width = w;
    video.height = h;

    const controller = new Controller({
      inputWidth: w,
      inputHeight: h,
      maxTrack: 1,
      filterMinCF: this.options.filterMinCF ?? null,
      filterBeta: this.options.filterBeta ?? null,
      // Do not react to one accidental look-alike frame. A poster must match
      // across several camera frames before the experience is allowed to run.
      // These may still be overridden by the debug URL options.
      warmupTolerance: this.options.warmupTolerance ?? 8,
      missTolerance: this.options.missTolerance ?? 4,
      onUpdate: (data) => {
        if (this.stopped || data.type !== 'updateMatrix' || data.targetIndex === undefined) return;
        const m = data.worldMatrix ?? null;
        if (m) this.showing.add(data.targetIndex);
        else this.showing.delete(data.targetIndex);
        this.onUpdate(data.targetIndex, m);
      },
    });
    this.controller = controller;
    // Copy: the controller keeps references into the decoded data.
    const { dimensions } = controller.addImageTargetsFromBuffer(this.targets.slice(0));
    if (dimensions.length === 0) throw new Error('The tracking file is empty or from an incompatible MindAR version.');
    this.dimensions = dimensions;
    controller.dummyRun(video); // builds GPU kernels up front so the first detection is quick
    if (this.stopped) return;
    controller.processVideo(video);
  }

  get projectionMatrix(): number[] | null {
    return this.controller?.getProjectionMatrix() ?? null;
  }

  get inputSize(): [number, number] | null {
    return this.controller ? [this.controller.inputWidth, this.controller.inputHeight] : null;
  }

  stop() {
    if (this.stopped) return;
    this.stopped = true;
    // Report anything still showing as lost so callers can pause playback.
    for (const i of this.showing) this.onUpdate(i, null);
    this.showing.clear();
    if (this.controller) {
      this.controller.stopProcessVideo();
      this.controller.worker.terminate();
      this.controller = null;
    }
  }
}
