/** Rough device class, used to cap particles and resolution on slower phones. */
export type PerfTier = 'low' | 'high';

export function perfTier(): PerfTier {
  const nav = navigator as Navigator & { deviceMemory?: number };
  const mem = nav.deviceMemory ?? 4;
  const cores = nav.hardwareConcurrency ?? 4;
  const forced = new URLSearchParams(location.search).get('tier');
  if (forced === 'low' || forced === 'high') return forced;
  // Safari hides the real hardware (no deviceMemory, and a small fixed core count), so every iPhone,
  // even a Pro Max, used to count as a slow phone and got blurry pictures. Recent iPhones and iPads are fast:
  // only small 2× screens (iPhone SE / 8 class) stay on the light settings. Slow frames still lower the
  // sharpness step by step while playing (adaptive quality), so this is safe on older models too.
  if (isIOS()) return iosIsSmallOld() ? 'low' : 'high';
  return mem <= 3 || cores <= 4 ? 'low' : 'high';
}

function iosIsSmallOld(): boolean {
  const dpr = window.devicePixelRatio || 1;
  const shortSide = Math.min(screen.width, screen.height);
  const iPad = !/iPhone|iPod/.test(navigator.userAgent);
  return !iPad && dpr < 2.5 && shortSide <= 375;
}

export const PARTICLE_BUDGET: Record<PerfTier, number> = { low: 600, high: 1800 };

export function pixelRatio(tier: PerfTier = perfTier()): number {
  // 2× at most: above that a large 3× phone screen draws 50% more pixels for little visible gain, and the
  // see-through layers, smoke and particles then cannot keep a smooth frame rate. Sharpness comes from the
  // full-resolution pictures; the gallery also measures the real phone while loading (see warmUp).
  return Math.min(window.devicePixelRatio || 1, tier === 'low' ? 1.5 : 2);
}

export function isIOS(): boolean {
  const ua = navigator.userAgent;
  // iPadOS reports itself as a Mac with touch.
  return /iPad|iPhone|iPod/.test(ua) || (ua.includes('Macintosh') && navigator.maxTouchPoints > 1);
}

type OrientationEventWithPermission = typeof DeviceOrientationEvent & {
  requestPermission?: () => Promise<'granted' | 'denied'>;
};

/**
 * iOS needs explicit permission for motion sensors, and the request must start
 * inside a tap. Call this synchronously from the tap handler (before any await)
 * and await the promise afterwards.
 */
export function requestMotionPermission(): Promise<boolean> {
  const DOE = (typeof DeviceOrientationEvent !== 'undefined' ? DeviceOrientationEvent : undefined) as
    | OrientationEventWithPermission
    | undefined;
  if (!DOE) return Promise.resolve(false);
  if (typeof DOE.requestPermission !== 'function') return Promise.resolve(true);
  return DOE.requestPermission()
    .then((r) => r === 'granted')
    .catch(() => false);
}

export function cameraProblem(): string | null {
  if (!window.isSecureContext) {
    return 'The camera only works on a secure (https) address. Open this page over https.';
  }
  if (!navigator.mediaDevices?.getUserMedia) {
    return 'This browser cannot use the camera. Try Safari on iPhone or Chrome on Android.';
  }
  return null;
}

export function describeCameraError(err: unknown): string {
  const name = (err as { name?: string })?.name;
  switch (name) {
    case 'NotAllowedError':
    case 'SecurityError':
      return 'Camera access was blocked. Allow the camera for this site in your browser settings, then try again.';
    case 'NotFoundError':
    case 'OverconstrainedError':
      return 'No suitable camera was found on this device.';
    case 'NotReadableError':
    case 'AbortError':
      return 'The camera is busy in another app or tab. Close it and try again.';
    default:
      return 'The camera could not start. ' + (err instanceof Error ? err.message : String(err ?? ''));
  }
}

/** Open the back camera into a video element that is ready to read frames. */
export async function openBackCamera(video: HTMLVideoElement): Promise<MediaStream> {
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: false,
    video: { facingMode: 'environment', width: { ideal: 1280 }, height: { ideal: 720 } },
  });
  video.setAttribute('playsinline', '');
  video.setAttribute('muted', '');
  video.muted = true;
  video.autoplay = true;
  video.srcObject = stream;
  try {
    await waitForMetadata(video);
    await video.play();
  } catch (e) {
    stream.getTracks().forEach((t) => t.stop());
    throw e;
  }
  return stream;
}

function waitForMetadata(video: HTMLVideoElement): Promise<void> {
  if (video.readyState >= 1 && video.videoWidth > 0) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const timer = window.setTimeout(() => reject(new Error('Camera did not start in time')), 15000);
    video.addEventListener(
      'loadedmetadata',
      () => {
        window.clearTimeout(timer);
        resolve();
      },
      { once: true },
    );
  });
}

export function stopStream(stream: MediaStream | null | undefined) {
  stream?.getTracks().forEach((t) => t.stop());
}

/** An open camera, handed between the scanner and the room so it never closes and reopens. */
export interface CameraHandle {
  video: HTMLVideoElement;
  stream: MediaStream;
}

/** Clear the inline sizing one view applied, so the next view can lay out the feed its own way. */
export function resetFeedStyle(video: HTMLVideoElement) {
  video.style.left = '';
  video.style.top = '';
  video.style.width = '';
  video.style.height = '';
}
