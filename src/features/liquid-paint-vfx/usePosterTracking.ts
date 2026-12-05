import { useEffect, type RefObject } from 'react';
import { ImageTracker } from '../../ar/ImageTracker';
import type { GalleryViewMode } from '../../content/gallerySettings';
import type { GalleryVfxController } from './engine/createGalleryVfx';

/**
 * Camera view: keep tracking the scanned picture on the live camera, so the
 * experience stays fixed on the real picture. Only the matched picture moves
 * the view; when it leaves the frame the engine falls back to the gyroscope.
 */
export function usePosterTracking(
  controller: RefObject<GalleryVfxController | null>,
  video: RefObject<HTMLVideoElement | null>,
  mode: GalleryViewMode,
  activeCamera: boolean,
  tracking: { targets: ArrayBuffer; index: number } | null,
) {
  useEffect(() => {
    const feed = video.current;
    controller.current?.setLiveFeed(mode === 'camera' && activeCamera ? feed : null);
    if (mode !== 'camera' || !activeCamera || !feed || !tracking) return;
    let tracker: ImageTracker | null = null;
    let disposed = false;
    const start = () => {
      if (disposed || !feed.videoWidth) return;
      tracker?.stop();
      const current: ImageTracker = new ImageTracker(tracking.targets, (index, matrix) => {
        if (disposed || tracker !== current || index !== tracking.index) return;
        const dims = current.dimensions[index] ?? null;
        controller.current?.setPosterPose(matrix, dims, current.projectionMatrix?.[5]);
      // Hold the lock through a few blurred frames (a quick hand move), so it does not drop and glide back in.
      // Favour a calm, continuous lock. The engine fuses this stable pose with
      // the gyroscope for quick intentional turns, so the tracker need not chase
      // every noisy camera frame.
      }, { warmupTolerance: 4, missTolerance: 14, filterMinCF: 0.0003, filterBeta: 600 });
      tracker = current;
      current.start(feed).catch(() => {
        // Tracking is an enhancement: without it the gyroscope and touch drag still work.
        if (tracker === current) tracker = null;
      });
    };
    // Restart when the camera's frame size changes (rotation), so poses stay correct.
    let size = '';
    const onResize = () => {
      const next = `${feed.videoWidth}x${feed.videoHeight}`;
      if (next !== size) { size = next; start(); }
    };
    feed.addEventListener('resize', onResize);
    if (feed.readyState >= 1) onResize(); else feed.addEventListener('loadedmetadata', onResize, { once: true });
    return () => {
      disposed = true;
      feed.removeEventListener('resize', onResize);
      feed.removeEventListener('loadedmetadata', onResize);
      tracker?.stop();
      controller.current?.setPosterPose(null, null);
    };
  }, [controller, video, mode, activeCamera, tracking]);
}
