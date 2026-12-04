import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import type { GalleryViewMode } from '../../content/gallerySettings';
import { describeCameraError, openBackCamera, requestMotionPermission, stopStream } from '../../lib/device';
import type { GalleryVfxController } from './engine/createGalleryVfx';

/** One camera stream across mode changes; stale permission requests cannot reopen it. */
export function useGalleryView(controller: RefObject<GalleryVfxController | null>) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const stream = useRef<MediaStream | null>(null);
  const generation = useRef(0);
  const [mode, setMode] = useState<GalleryViewMode>('hand');
  const [busy, setBusy] = useState(false);
  const [activeCamera, setActiveCamera] = useState(false);
  const [notice, setNotice] = useState('Hand mode · simulated room. Drag to look around.');
  const choose = useCallback(async (next: GalleryViewMode) => {
    const token = ++generation.current;
    if (next === 'hand') {
      setBusy(false); setMode('hand'); controller.current?.setViewMode('hand');
      setNotice(stream.current ? 'Hand mode · simulated room. Camera stays on for quick return.' : 'Hand mode · simulated room. Drag to look around.');
      return;
    }
    // iOS only grants motion sensors from inside a tap: ask before the first await. Android needs no prompt.
    void requestMotionPermission();
    setBusy(true);
    let opening: MediaStream | null = null;
    try {
      if (!stream.current) {
        const video = videoRef.current;
        if (!video) throw new Error('Camera view is not ready.');
        // A late permission result must not replace a newer feed on the visible element.
        const probe = document.createElement('video');
        const feed = await openBackCamera(probe);
        probe.pause(); probe.srcObject = null;
        if (token !== generation.current) { stopStream(feed); return; }
        opening = feed;
        stream.current = feed; video.srcObject = feed;
        await video.play();
        if (token !== generation.current) {
          if (stream.current !== feed) stopStream(feed);
          return;
        }
        setActiveCamera(true);
        for (const track of feed.getVideoTracks()) track.addEventListener('ended', () => {
          if (stream.current !== feed) return;
          stream.current = null; setActiveCamera(false); setMode('hand');
          controller.current?.setViewMode('hand');
          setNotice('Camera disconnected. Hand mode is available.');
        }, { once: true });
      }
      if (token !== generation.current) return;
      controller.current?.setViewMode('camera'); setMode('camera');
      setNotice('Live camera · turn your phone to look around; the picture stays in place. Drag works too.');
    } catch (error) {
      if (token !== generation.current) return;
      if (opening && stream.current === opening) { stopStream(opening); stream.current = null; setActiveCamera(false); }
      controller.current?.setViewMode('hand'); setMode('hand');
      setNotice(`${describeCameraError(error)} Hand mode is available.`);
    } finally { if (token === generation.current) setBusy(false); }
  }, [controller]);
  const stop = useCallback(() => {
    ++generation.current;
    if (stream.current) stopStream(stream.current);
    stream.current = null; setActiveCamera(false); setBusy(false); setMode('hand');
    controller.current?.setViewMode('hand');
    setNotice('Hand mode · simulated room. Drag to look around.');
  }, [controller]);
  useEffect(() => () => {
    ++generation.current; if (stream.current) stopStream(stream.current);
  }, []);
  return { videoRef, mode, busy, notice, activeCamera, choose, stop };
}
