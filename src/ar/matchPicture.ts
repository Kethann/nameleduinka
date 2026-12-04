import { loadMind } from './ImageTracker';
import { abortable } from '../lib/abortable';
import { poseQuad, rgbaOf } from './scanVerify';
import type { QuadCorners } from './visionScanner';

/** A feature match plus where the picture sits in the photo, for the part-by-part check. */
export interface PictureMatch { index: number; quad: QuadCorners | null; frame: { data: Uint8ClampedArray; width: number; height: number } }

/** The same feature/geometric matcher used by the camera; never filename or palette similarity. */
export async function matchPicture(file: File, targets: ArrayBuffer, count: number, signal: AbortSignal): Promise<number | null> {
  return (await matchPictureDetailed(file, targets, count, signal))?.index ?? null;
}

export async function matchPictureDetailed(file: File, targets: ArrayBuffer, count: number, signal: AbortSignal): Promise<PictureMatch | null> {
  const url = URL.createObjectURL(file);
  let controller: InstanceType<Awaited<ReturnType<typeof loadMind>>['Controller']> | null = null;
  try {
    const image = new Image(); image.src = url; await abortable(image.decode(), signal);
    signal.throwIfAborted();
    const scale = Math.min(1, 1000 / Math.max(image.naturalWidth, image.naturalHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
    canvas.getContext('2d')!.drawImage(image, 0, 0, canvas.width, canvas.height);
    const { Controller } = await abortable(loadMind(), signal); signal.throwIfAborted();
    controller = new Controller({ inputWidth: canvas.width, inputHeight: canvas.height });
    const { dimensions } = controller.addImageTargetsFromBuffer(targets.slice(0));
    const { featurePoints } = await abortable(controller.detect(canvas), signal);
    for (let i = 0; i < count; i++) {
      signal.throwIfAborted();
      const result = await abortable(controller.match(featurePoints, i), signal);
      if (result.modelViewTransform) {
        const dims = dimensions[i];
        const quad = dims ? poseQuad(controller.getWorldMatrix(result.modelViewTransform, i), dims, controller.getProjectionMatrix()) : null;
        return { index: i, quad, frame: rgbaOf(canvas, canvas.width, canvas.height) };
      }
    }
    return null;
  } finally {
    controller?.dispose(); controller?.worker.terminate(); URL.revokeObjectURL(url);
  }
}
