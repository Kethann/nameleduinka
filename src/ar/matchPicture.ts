import { loadMind } from './ImageTracker';
import { abortable } from '../lib/abortable';

/** The same feature/geometric matcher used by the camera; never filename or palette similarity. */
export async function matchPicture(file: File, targets: ArrayBuffer, count: number, signal: AbortSignal): Promise<number | null> {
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
    controller.addImageTargetsFromBuffer(targets.slice(0));
    const { featurePoints } = await abortable(controller.detect(canvas), signal);
    for (let i = 0; i < count; i++) {
      signal.throwIfAborted();
      const result = await abortable(controller.match(featurePoints, i), signal);
      if (result.modelViewTransform) return i;
    }
    return null;
  } finally {
    controller?.dispose(); controller?.worker.terminate(); URL.revokeObjectURL(url);
  }
}
