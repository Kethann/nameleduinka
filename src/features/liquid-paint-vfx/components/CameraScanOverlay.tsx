import { anySignal, timeoutSignal } from '../../../lib/signals';
import { useEffect, useRef, useState } from 'react';
import { ImageTracker } from '../../../ar/ImageTracker';
import { matchPictureDetailed } from '../../../ar/matchPicture';
import { MATCH_THRESHOLD, matchRatio, poseQuad, rgbaOf, savedSignature } from '../../../ar/scanVerify';
import {
  captureAndPreprocessFrame,
  DEFAULT_ALIGNED_QUAD,
  detectFrameQuadFromRgba,
  extractCompactEmbedding,
  lerpQuad,
  matchByEmbedding,
  normalize224Rgb,
  projectMatrixToQuad,
  type QuadCorners,
  type ReferenceEmbedding,
} from '../../../ar/visionScanner';
import type { LoadedContent } from '../../../content/loader';
import { loadScanLibrary } from '../../../content/scanLibrary';
import { prepareGalleryExperience, type PreparedGalleryExperience } from '../../../content/prepareGalleryExperience';
import { describeCameraError, openBackCamera, requestMotionPermission, stopStream } from '../../../lib/device';
import { InnerParticleField } from './InnerParticleField';
import { useSmoothProgress } from './useSmoothProgress';
import { Icon } from './Icon';
import { loadingWords } from '../../../lib/loadingWords';

type Stage = 'loading' | 'idle' | 'scanning' | 'matching' | 'preparing' | 'ready' | 'opening' | 'error';
interface Props {
  allowUpload: boolean;
  initialFile?: File;
  /** Opened from the start page's Scan image: go straight to the camera, no second choice. */
  autoCamera?: boolean;
  /**
   * Load everything for this experience before Experience it turns on. Returns true when the gallery has
   * taken the prepared media over (it then owns and releases it; this card must not).
   */
  onPrepareScene: (prepared: PreparedGalleryExperience) => Promise<boolean>;
  onExperience: (prepared: PreparedGalleryExperience) => Promise<void>;
  onClose: () => void;
}

function quadToBracketPaths(q: QuadCorners): string {
  const len = 0.065;
  const corner = (p: { x: number; y: number }, adj1: { x: number; y: number }, adj2: { x: number; y: number }) => {
    const dx1 = adj1.x - p.x;
    const dy1 = adj1.y - p.y;
    const d1 = Math.hypot(dx1, dy1) || 1;
    const dx2 = adj2.x - p.x;
    const dy2 = adj2.y - p.y;
    const d2 = Math.hypot(dx2, dy2) || 1;
    const p1x = (p.x + (dx1 / d1) * len) * 100;
    const p1y = (p.y + (dy1 / d1) * len) * 100;
    const px = p.x * 100;
    const py = p.y * 100;
    const p2x = (p.x + (dx2 / d2) * len) * 100;
    const p2y = (p.y + (dy2 / d2) * len) * 100;
    return `M ${p1x.toFixed(2)} ${p1y.toFixed(2)} L ${px.toFixed(2)} ${py.toFixed(2)} L ${p2x.toFixed(2)} ${p2y.toFixed(2)}`;
  };
  return [
    corner(q.tl, q.tr, q.bl),
    corner(q.tr, q.tl, q.br),
    corner(q.br, q.tr, q.bl),
    corner(q.bl, q.tl, q.br),
  ].join(' ');
}

const WHOLE = { tl: { x: 0, y: 0 }, tr: { x: 1, y: 0 }, br: { x: 1, y: 1 }, bl: { x: 0, y: 1 } };

const SCAN_STAGE_LABEL: Record<string, string> = {
  loading: 'Loading library', scanning: 'Looking', matching: 'Analysing', preparing: 'Preparing', ready: 'Ready', opening: 'Opening',
};

export function CameraScanOverlay({ allowUpload, initialFile, autoCamera = false, onPrepareScene, onExperience, onClose }: Props) {
  const dialog = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const previous = document.activeElement;
    dialog.current?.querySelector<HTMLButtonElement>('button')?.focus();
    return () => {
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus();
    };
  }, []);

  const initialUpload = useRef(false);
  const host = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const library = useRef<LoadedContent | null>(null);
  const refEmbeddings = useRef<ReferenceEmbedding[]>([]);
  const operation = useRef<AbortController | null>(null);
  const tracker = useRef<ImageTracker | null>(null);
  const stream = useRef<MediaStream | null>(null);
  const prepared = useRef<PreparedGalleryExperience | null>(null);
  const alive = useRef(true);
  const bracketPathRef = useRef<SVGPathElement>(null);

  const [stage, setStage] = useState<Stage>('loading');
  const [message, setMessage] = useState('Loading saved pictures…');
  const [title, setTitle] = useState('');
  const [preview, setPreview] = useState('');
  /** How closely the scanned picture matches the saved one (0..1), shown beside the progress bar. */
  const [accuracy, setAccuracy] = useState<number | null>(null);
  const [croppedRgba, setCroppedRgba] = useState<Uint8ClampedArray | null>(null);
  const [quad, setQuad] = useState<QuadCorners>(DEFAULT_ALIGNED_QUAD);
  const [locked, setLocked] = useState(false);
  const [gift, setGift] = useState<{ message: string; from: string } | null>(null);
  // The camera/upload choice was already made on the start page; show it again only if that path fails.
  const [choices, setChoices] = useState(!autoCamera && !initialFile);
  const uploadUrl = useRef('');
  const autoStarted = useRef(false);
  const [word, setWord] = useState('');

  const stopCamera = () => {
    tracker.current?.stop();
    tracker.current = null;
    if (stream.current) stopStream(stream.current);
    stream.current = null;
    host.current?.replaceChildren();
  };

  useEffect(() => {
    alive.current = true;
    let disposed = false;
    void loadScanLibrary()
      .then((pack) => {
        if (disposed) {
          pack.release?.();
          return;
        }
        library.current = pack;
        setStage('idle');
        setMessage(
          allowUpload
            ? 'Use the camera or upload your picture.'
            : 'Use the camera to scan your picture.',
        );

        // Pre-index 224x224 reference artwork embeddings in the background for cosine-similarity matching
        void Promise.all(
          pack.manifest.posters.map(
            (poster) =>
              new Promise<ReferenceEmbedding | null>((resolve) => {
                const img = new Image();
                img.crossOrigin = 'anonymous';
                img.onload = () => {
                  const c = document.createElement('canvas');
                  c.width = 224;
                  c.height = 224;
                  const ctx = c.getContext('2d', { willReadFrequently: true });
                  if (!ctx) return resolve(null);
                  ctx.drawImage(img, 0, 0, 224, 224);
                  const vec = extractCompactEmbedding(normalize224Rgb(ctx.getImageData(0, 0, 224, 224).data));
                  resolve({ id: poster.id, title: poster.title, vector: vec });
                };
                img.onerror = () => resolve(null);
                img.src = poster.image;
              }),
          ),
        ).then((list) => {
          if (!disposed) refEmbeddings.current = list.filter((x): x is ReferenceEmbedding => x !== null);
        });
      })
      .catch((error: Error) => {
        if (!disposed) {
          setStage('error');
          setMessage(error.message);
        }
      });
    return () => {
      disposed = true;
      alive.current = false;
      operation.current?.abort();
      stopCamera();
      prepared.current?.release();
      library.current?.release?.();
      if (uploadUrl.current) URL.revokeObjectURL(uploadUrl.current);
    };
  }, [allowUpload]);

  const begin = () => {
    setGift(null);
    setAccuracy(null);
    setLocked(false);
    setCroppedRgba(null);
    setQuad(DEFAULT_ALIGNED_QUAD);
    operation.current?.abort();
    stopCamera();
    prepared.current?.release();
    prepared.current = null;
    setTitle('');
    setPreview('');
    if (uploadUrl.current) URL.revokeObjectURL(uploadUrl.current);
    uploadUrl.current = '';
    const op = new AbortController();
    operation.current = op;
    return op;
  };

  const current = (op: AbortController) => alive.current && !op.signal.aborted && operation.current === op;
  const fail = (op: AbortController, error: unknown) => {
    if (!current(op)) return;
    stopCamera();
    setChoices(true);
    setStage('error');
    setMessage(error instanceof Error ? error.message : 'Could not open the experience. Try again.');
  };

  const matched = async (index: number, op: AbortController) => {
    if (!current(op)) return;
    const poster = library.current?.manifest.posters[index];
    if (!poster) throw new Error('This picture has no saved experience.');
    stopCamera();
    // The card now shows the straightened picture, so the corners frame it (never a squashed camera quad).
    setQuad(DEFAULT_ALIGNED_QUAD);
    setLocked(true);
    setStage('preparing');
    setTitle(poster.title);
    setGift(
      poster.unlisted || poster.gift
        ? { message: poster.gift?.message ?? '', from: poster.gift?.from ?? '' }
        : null,
    );
    setMessage('Match found. Downloading and checking the picture and video.');
    const result = await prepareGalleryExperience(
      poster,
      anySignal([op.signal, timeoutSignal(90000)]),
    );
    if (library.current) result.tracking = { targets: library.current.targets, index };
    let adopted = false;
    try {
      adopted = await onPrepareScene(result);
    } catch (error) {
      result.release();
      throw error;
    }
    // Once the gallery has it, it frees the media itself: this card keeps a copy that frees nothing.
    const owned: PreparedGalleryExperience = adopted ? { ...result, release: () => undefined } : result;
    if (!current(op)) {
      owned.release();
      return;
    }
    prepared.current = owned;
    setPreview(result.image);
    setStage('ready');
    setMessage('Ready to experience.');
  };

  const camera = async () => {
    if (!library.current) return;
    const op = begin();
    setStage('scanning');
    setMessage('Point your camera at the picture.');
    try {
      const video = document.createElement('video');
      video.className = 'lpv-scan-video';
      const feed = await openBackCamera(video);
      if (!current(op)) {
        stopStream(feed);
        return;
      }
      stream.current = feed;
      host.current?.appendChild(video);

      // Lightweight edge-quad detector loop while aligning
      const probeCanvas = document.createElement('canvas');
      probeCanvas.width = 160;
      probeCanvas.height = 120;
      const probeCtx = probeCanvas.getContext('2d', { willReadFrequently: true });
      let lastProbe = 0;
      let latestQuad = DEFAULT_ALIGNED_QUAD;
      let accepted = false;
      let checking = false;
      let lastCheck = 0;

      const probeLoop = (now: number) => {
        if (!current(op) || accepted) return;
        if (now - lastProbe > 160 && probeCtx && video.readyState >= 2) {
          lastProbe = now;
          probeCtx.drawImage(video, 0, 0, 160, 120);
          const detected = detectFrameQuadFromRgba(probeCtx.getImageData(0, 0, 160, 120).data, 160, 120);
          latestQuad = lerpQuad(latestQuad, detected, 0.35);
          bracketPathRef.current?.setAttribute('d', quadToBracketPaths(latestQuad));
        }
        requestAnimationFrame(probeLoop);
      };
      requestAnimationFrame(probeLoop);

      tracker.current = new ImageTracker(
        library.current.targets,
        (index, matrix) => {
          // The tracker only proposes a picture; it opens only when 80% of its parts really match.
          if (accepted || checking || !matrix || !current(op)) return;
          const now = performance.now();
          if (now - lastCheck < 300) return;
          const dims = tracker.current?.dimensions[index];
          const proj = tracker.current?.projectionMatrix;
          const poster = library.current?.manifest.posters[index];
          const exact = dims && proj ? poseQuad(matrix, dims, proj) : null;
          if (!exact || !poster) return;
          checking = true; lastCheck = now;
          const frame = rgbaOf(video, video.videoWidth, video.videoHeight);
          void savedSignature(poster.image).then((saved) => {
            checking = false;
            if (accepted || !current(op)) return;
            const ratio = matchRatio(saved, frame, exact);
            setAccuracy(ratio);
            if (ratio < MATCH_THRESHOLD) {
              setMessage(`Checking the picture: ${Math.round(ratio * 100)}% matches. Hold it flat, well lit and fully in view.`);
              return;
            }
            accepted = true;
            const snapped = projectMatrixToQuad(matrix) ?? latestQuad;
            setQuad(snapped);
            setLocked(true);
            try {
              const { canvas224, rgba224 } = captureAndPreprocessFrame(video, exact);
              setCroppedRgba(rgba224);
              setPreview(canvas224.toDataURL('image/jpeg', 0.9));
            } catch {
              /* fallback to prepared poster image */
            }
            void matched(index, op).catch((error) => fail(op, error));
          }).catch(() => { checking = false; });
        },
        { warmupTolerance: 8, missTolerance: 4 },
      );
      await tracker.current.start(video);
    } catch (error) {
      fail(op, new Error(describeCameraError(error)));
    }
  };

  const upload = async (file: File) => {
    if (!allowUpload || !library.current) return;
    const op = begin();
    setStage('matching');
    setMessage('Checking your picture.');
    // Show the picture itself under the dot scan while it is checked.
    if (file.type.startsWith('image/')) { uploadUrl.current = URL.createObjectURL(file); setPreview(uploadUrl.current); }
    try {
      if (file.size > 24 * 1024 * 1024) throw new Error('Please choose a picture smaller than 24 MB.');
      const found = await matchPictureDetailed(
        file,
        library.current.targets,
        library.current.manifest.posters.length,
        anySignal([op.signal, timeoutSignal(60000)]),
      );
      if (!current(op)) return;
      let index = found?.index ?? null;
      let frame = found?.frame ?? null;
      if (index === null && refEmbeddings.current.length > 0) {
        // Fallback: a whole-picture look-up, still subject to the part-by-part check below.
        const url = URL.createObjectURL(file);
        try {
          const img = new Image();
          img.src = url;
          await img.decode();
          const c = document.createElement('canvas');
          c.width = 224;
          c.height = 224;
          c.getContext('2d')!.drawImage(img, 0, 0, 224, 224);
          const { embedding } = captureAndPreprocessFrame(c, WHOLE);
          const best = matchByEmbedding(embedding, refEmbeddings.current, 0.90);
          const idx = best ? library.current.manifest.posters.findIndex((p) => p.id === best.id) : -1;
          if (idx >= 0) { index = idx; frame = rgbaOf(img, img.naturalWidth, img.naturalHeight); }
        } finally {
          URL.revokeObjectURL(url);
        }
      }
      if (!current(op)) return;
      // Only a real match opens: at least 80% of the picture's parts must match the saved picture.
      let ratio = 0;
      const poster = index === null ? undefined : library.current.manifest.posters[index];
      if (poster && frame) {
        const saved = await savedSignature(poster.image);
        if (!current(op)) return;
        ratio = Math.max(found?.quad ? matchRatio(saved, frame, found.quad) : 0, matchRatio(saved, frame, WHOLE));
        setAccuracy(ratio);
      }
      if (index === null || ratio < MATCH_THRESHOLD) {
        setStage('idle');
        setPreview('');
        setChoices(true);
        setMessage(index === null
          ? 'No match found. Try a clearer photo of a saved picture.'
          : `Not a match: only ${Math.round(ratio * 100)}% of the picture matches (80% needed). Try a clearer, straight photo of the saved picture.`);
        return;
      }
      await matched(index, op);
    } catch (error) {
      fail(op, error);
    }
  };

  const enter = async () => {
    const ready = prepared.current;
    if (stage !== 'ready' || !ready) return;
    setStage('opening');
    setMessage('Opening the gallery.');
    try {
      await onExperience(ready);
      prepared.current = null;
      onClose();
    } catch (error) {
      if (alive.current) {
        setStage('error');
        setMessage(error instanceof Error ? error.message : 'Could not open. Try again.');
      }
    }
  };

  useEffect(() => {
    if (stage === 'idle' && initialFile && !initialUpload.current) {
      initialUpload.current = true;
      void upload(initialFile);
    }
  }, [stage, initialFile]);

  useEffect(() => {
    if (stage === 'idle' && autoCamera && !initialFile && !autoStarted.current) {
      autoStarted.current = true;
      void camera();
    }
  }, [stage, autoCamera, initialFile]);

  const busy = ['loading', 'matching', 'preparing', 'opening'].includes(stage);
  const giftIntro = gift !== null && stage === 'ready';
  const showParticles = Boolean(preview) && (stage === 'matching' || stage === 'preparing' || stage === 'ready' || stage === 'opening');
  // While something loads, the line under the picture cycles through art words; the real status stays for screen readers.
  // Smooth scan progress: each stage has a floor, and the bar keeps easing forward inside it.
  const [progressFloor, progressCreep] = ({ loading: [0.04, 0.16], idle: [0, 0], scanning: [0.18, 0.18], matching: [0.55, 0.72],
    preparing: [0.75, 0.94], ready: [1, 1], opening: [1, 1], error: [0, 0] } as Record<Stage, [number, number]>)[stage];
  // While looking, the bar only moves with the real match result, never on its own.
  const live = stage === 'scanning' ? 0.18 + 0.32 * Math.min(1, (accuracy ?? 0) / MATCH_THRESHOLD) : 0;
  const progress = useSmoothProgress(stage === 'scanning' ? live : progressFloor, stage === 'scanning' ? live : progressCreep);
  const loadingNow = stage === 'loading' || stage === 'matching' || stage === 'preparing' || stage === 'opening';
  useEffect(() => {
    if (!loadingNow) { setWord(''); return; }
    const words = loadingWords();
    setWord(words.take());
    const timer = window.setInterval(() => setWord(words.take()), 1400);
    return () => window.clearInterval(timer);
  }, [loadingNow]);

  return (
    <div
      className="lpv-scan-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="scan-title"
      onDragOver={(event) => {
        event.preventDefault();
        event.stopPropagation();
      }}
      onDrop={(event) => {
        event.preventDefault();
        event.stopPropagation();
        const file = event.dataTransfer.files[0];
        if (allowUpload && !busy && file?.type.startsWith('image/')) void upload(file);
      }}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && stage !== 'opening') onClose();
        if (event.key !== 'Tab') return;
        const focusable = Array.from(
          dialog.current?.querySelectorAll<HTMLElement>(
            'button:not(:disabled), a[href], input:not([hidden]):not(:disabled)',
          ) ?? [],
        ).filter((el) => el.offsetParent !== null);
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last?.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first?.focus();
        }
      }}
    >
      <div ref={dialog} className="lpv-scan-card">
        <div className="lpv-scan-head">
          <h3 id="scan-title">{giftIntro ? 'A gift for you' : 'Scan your picture'}</h3>
          <button type="button" className="lpv-icon-btn" disabled={stage === 'opening'} onClick={onClose} title="Close">
            <Icon name="close" /><span className="lpv-sr">Close</span>
          </button>
        </div>

        <div className="lpv-btn-row" hidden={giftIntro || !choices}>
          <button
            type="button"
            className="lpv-btn-sm"
            disabled={busy || !library.current}
            onClick={() => {
              void camera();
            }}
          >
            <Icon name="camera" /> Use camera
          </button>
          {allowUpload && (
            <>
              <button
                type="button"
                className="lpv-btn-sm"
                disabled={busy || !library.current}
                onClick={() => input.current?.click()}
              >
                <Icon name="upload" /> Upload picture
              </button>
              <input
                ref={input}
                type="file"
                accept="image/*"
                hidden
                aria-label="Picture to match"
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  event.target.value = '';
                  if (file) void upload(file);
                }}
              />
            </>
          )}
        </div>

        <div className={`lpv-scan-viewport${stage === 'ready' ? ' is-ready' : ''}`}>
          <div ref={host} className="lpv-scan-feed" />
          {preview ? (
            <div className="lpv-scan-aligned-frame">
              <img className="lpv-scan-picture" src={preview} alt={`Matched picture: ${title}`} />
              <InnerParticleField imageUrl={preview} rgba224={croppedRgba} active={showParticles} />
            </div>
          ) : (
            stage !== 'scanning' && (
              <div className="lpv-scan-placeholder">
                {title || <Icon name="scan" size={40} />}
              </div>
            )
          )}

          {(stage === 'scanning' || locked) && (
            <>
              <svg
                className={`lpv-qr-brackets ${locked ? 'locked' : ''}`}
                viewBox="0 0 100 100"
                preserveAspectRatio="none"
                aria-hidden="true"
              >
                <path ref={bracketPathRef} d={quadToBracketPaths(quad)} />
              </svg>
            </>
          )}
        </div>

        {title && <strong>{title}</strong>}
        {giftIntro && (
          <div className="lpv-gift-intro" data-testid="matched-gift-intro">
            {gift.message && <p className="lpv-gift-message">{gift.message}</p>}
            {gift.from && <p>From {gift.from}</p>}
            <p>Your gift is ready.</p>
          </div>
        )}
        <div className="lpv-scan-progress" role="progressbar" aria-label="Scan progress" aria-valuemin={0} aria-valuemax={100}
          aria-valuenow={Math.round(progress * 100)} hidden={stage === 'idle' || stage === 'error'}>
          <span style={{ transform: `scaleX(${progress})` }} />
        </div>
        {stage !== 'idle' && stage !== 'error' && <div className="lpv-scan-meter" aria-hidden="true" data-match={accuracy === null ? undefined : accuracy.toFixed(3)}>
          <span>{SCAN_STAGE_LABEL[stage]}</span>
          <span>{accuracy !== null && <b title="Share of the picture's parts that match the saved picture (80% needed)">match {Math.round(accuracy * 100)}%</b>}
            {stage === 'scanning' ? (accuracy === null ? 'waiting for the picture' : '') : `${stage === 'ready' || stage === 'opening' ? 100 : Math.round(progress * 100)}%`}</span>
        </div>}
        <p className={`lpv-scan-status${loadingNow ? ' is-loading' : ''}`} role="status" aria-live="polite">
          {loadingNow ? <><span className="lpv-sr">{message}</span><span className="lpv-scan-word" key={word} aria-hidden="true">{word}…</span></> : message}
        </p>
        <button
          type="button"
          className={`lpv-btn-action lpv-experience-btn${stage === 'ready' ? ' is-ready' : ''}`}
          disabled={stage !== 'ready'}
          onClick={() => {
            // iPhones grant motion sensors only inside a tap: ask now, before the experience opens the camera.
            void requestMotionPermission();
            void enter();
          }}
        >
          {stage === 'opening' ? 'Opening…' : giftIntro ? 'Open gift' : 'Experience it'}
        </button>
        <small>Only saved pictures can open.</small>
      </div>
    </div>
  );
}
