/// <reference types="vite/client" />

declare module 'mind-ar/dist/mindar-image.prod.js' {
  export interface MindUpdate {
    type: 'updateMatrix' | 'processDone';
    targetIndex?: number;
    worldMatrix?: number[] | null;
  }
  export class Controller {
    constructor(opts: {
      inputWidth: number;
      inputHeight: number;
      onUpdate?: ((data: MindUpdate) => void) | null;
      maxTrack?: number;
      filterMinCF?: number | null;
      filterBeta?: number | null;
      warmupTolerance?: number | null;
      missTolerance?: number | null;
    });
    inputWidth: number;
    inputHeight: number;
    worker: Worker;
    addImageTargetsFromBuffer(buffer: ArrayBuffer): { dimensions: [number, number][] };
    dummyRun(input: HTMLVideoElement): void;
    detect(input: HTMLCanvasElement): Promise<{ featurePoints: unknown[] }>;
    match(points: unknown[], targetIndex: number): Promise<{ modelViewTransform: number[][] | null }>;
    processVideo(input: HTMLVideoElement): void;
    stopProcessVideo(): void;
    dispose(): void;
    getProjectionMatrix(): number[];
    getWorldMatrix(modelViewTransform: number[][], targetIndex: number): number[];
  }
  export class Compiler {
    compileImageTargets(
      images: (HTMLImageElement | HTMLCanvasElement | ImageBitmap)[],
      progress: (percent: number) => void,
    ): Promise<unknown[]>;
    exportData(): Uint8Array;
  }
}
