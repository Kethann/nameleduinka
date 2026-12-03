import { useEffect, useRef, useState } from 'react';
import { ImageTracker } from '../../../ar/ImageTracker';
import { matchPicture } from '../../../ar/matchPicture';
import type { LoadedContent } from '../../../content/loader';
import { loadScanLibrary } from '../../../content/scanLibrary';
import { prepareGalleryExperience, type PreparedGalleryExperience } from '../../../content/prepareGalleryExperience';
import { describeCameraError, openBackCamera, stopStream } from '../../../lib/device';

type Stage = 'loading' | 'idle' | 'scanning' | 'matching' | 'preparing' | 'ready' | 'opening' | 'error';
interface Props { allowUpload: boolean; initialFile?: File; onPrepareScene: () => Promise<void>; onExperience: (prepared: PreparedGalleryExperience) => Promise<void>; onClose: () => void }

export function CameraScanOverlay({ allowUpload, initialFile, onPrepareScene, onExperience, onClose }: Props) {
  const dialog = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const previous = document.activeElement;
    dialog.current?.querySelector<HTMLButtonElement>('button')?.focus();
    return () => { if (previous instanceof HTMLElement && previous.isConnected) previous.focus(); };
  }, []);
  const initialUpload = useRef(false);
  const host = useRef<HTMLDivElement>(null), input = useRef<HTMLInputElement>(null);
  const library = useRef<LoadedContent | null>(null);
  const operation = useRef<AbortController | null>(null);
  const tracker = useRef<ImageTracker | null>(null), stream = useRef<MediaStream | null>(null);
  const prepared = useRef<PreparedGalleryExperience | null>(null), alive = useRef(true);
  const [stage, setStage] = useState<Stage>('loading');
  const [message, setMessage] = useState('Loading saved pictures…');
  const [title, setTitle] = useState('');
  const [preview, setPreview] = useState('');
  const [gift, setGift] = useState<{ message: string; from: string } | null>(null);
  const stopCamera = () => {
    tracker.current?.stop(); tracker.current = null;
    if (stream.current) stopStream(stream.current);
    stream.current = null; host.current?.replaceChildren();
  };
  useEffect(() => {
    alive.current = true;
    let disposed = false;
    void loadScanLibrary().then((pack) => {
      if (disposed) { pack.release?.(); return; }
      library.current = pack; setStage('idle');
      setMessage(allowUpload ? 'Use the camera or upload a picture to find a saved experience.' : 'Use the camera to find a saved experience.');
    }).catch((error: Error) => { if (!disposed) { setStage('error'); setMessage(error.message); } });
    return () => {
      disposed = true; alive.current = false; operation.current?.abort(); stopCamera();
      prepared.current?.release(); library.current?.release?.();
    };
  }, [allowUpload]);
  const begin = () => {
    setGift(null);
    operation.current?.abort(); stopCamera(); prepared.current?.release(); prepared.current = null; setTitle(''); setPreview('');
    const op = new AbortController(); operation.current = op; return op;
  };
  const current = (op: AbortController) => alive.current && !op.signal.aborted && operation.current === op;
  const fail = (op: AbortController, error: unknown) => {
    if (!current(op)) return;
    stopCamera(); setStage('error');
    setMessage(error instanceof Error ? error.message : 'Could not open the experience. Try again.');
  };
  const matched = async (index: number, op: AbortController) => {
    if (!current(op)) return;
    const poster = library.current?.manifest.posters[index];
    if (!poster) throw new Error('This picture has no saved experience.');
    stopCamera(); setStage('preparing'); setTitle(poster.title);
    setGift(poster.unlisted || poster.gift ? { message: poster.gift?.message ?? '', from: poster.gift?.from ?? '' } : null);
    setMessage('Match found. Downloading and checking the picture and video…');
    const result = await prepareGalleryExperience(poster, AbortSignal.any([op.signal, AbortSignal.timeout(90000)]));
    try { await onPrepareScene(); } catch (error) { result.release(); throw error; }
    if (!current(op)) { result.release(); return; }
    prepared.current = result; setPreview(result.image); setStage('ready'); setMessage('Picture and video loaded. Ready to experience.');
  };
  const camera = async () => {
    if (!library.current) return;
    const op = begin(); setStage('scanning'); setMessage('Opening camera…');
    try {
      const video = document.createElement('video'); video.className = 'lpv-scan-video';
      const feed = await openBackCamera(video);
      if (!current(op)) { stopStream(feed); return; }
      stream.current = feed; host.current?.appendChild(video);
      let accepted = false;
      tracker.current = new ImageTracker(library.current.targets, (index, matrix) => {
        if (accepted || !matrix || !current(op)) return;
        accepted = true;
        queueMicrotask(() => { void matched(index, op).catch((error) => fail(op, error)); });
      }, { warmupTolerance: 8, missTolerance: 4 });
      setMessage('Point at a saved printed picture. Hold steady for a match.');
      await tracker.current.start(video);
    } catch (error) { fail(op, new Error(describeCameraError(error))); }
  };
  const upload = async (file: File) => {
    if (!allowUpload || !library.current) return;
    const op = begin(); setStage('matching'); setMessage('Checking picture features against saved pictures…');
    try {
      if (file.size > 24 * 1024 * 1024) throw new Error('Please choose a picture smaller than 24 MB.');
      const index = await matchPicture(file, library.current.targets, library.current.manifest.posters.length,
        AbortSignal.any([op.signal, AbortSignal.timeout(60000)]));
      if (!current(op)) return;
      if (index === null) { setStage('idle'); setMessage('No match found. Try a clearer photo of a saved picture.'); return; }
      await matched(index, op);
    } catch (error) { fail(op, error); }
  };
  const enter = async () => {
    const ready = prepared.current; if (stage !== 'ready' || !ready) return;
    setStage('opening'); setMessage('Preparing the gallery…');
    try {
      await onExperience(ready); prepared.current = null; onClose();
    } catch (error) {
      if (alive.current) { setStage('error'); setMessage(error instanceof Error ? error.message : 'Could not open. Try again.'); }
    }
  };
  useEffect(() => {
    if (stage === 'idle' && initialFile && !initialUpload.current) {
      initialUpload.current = true; void upload(initialFile);
    }
  }, [stage, initialFile]);
  const busy = ['loading', 'matching', 'preparing', 'opening'].includes(stage);
  const giftIntro = gift !== null && stage === 'ready';
  return (
    <div className="lpv-scan-backdrop" role="dialog" aria-modal="true" aria-labelledby="scan-title"
      onDragOver={(event) => { event.preventDefault(); event.stopPropagation(); }}
      onDrop={(event) => {
        event.preventDefault(); event.stopPropagation();
        const file = event.dataTransfer.files[0];
        if (allowUpload && !busy && file?.type.startsWith('image/')) void upload(file);
      }}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && stage !== 'opening') onClose();
        if (event.key !== 'Tab') return;
        const focusable = Array.from(dialog.current?.querySelectorAll<HTMLElement>('button:not(:disabled), a[href], input:not([hidden]):not(:disabled)') ?? [])
          .filter((el) => el.offsetParent !== null);
        const first = focusable[0], last = focusable[focusable.length - 1];
        if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
        else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
      }}>
      <div ref={dialog} className="lpv-scan-card">
        <div className="lpv-scan-head">
          <h3 id="scan-title">{giftIntro ? 'A gift for you' : 'Find your experience'}</h3>
          <button type="button" className="lpv-btn-sm" disabled={stage === 'opening'} onClick={onClose}>Close</button>
        </div>
        <div className="lpv-btn-row" hidden={giftIntro}>
          <button type="button" className="lpv-btn-sm" disabled={busy || !library.current} onClick={() => { void camera(); }}>Use camera</button>
          {allowUpload && <><button type="button" className="lpv-btn-sm" disabled={busy || !library.current} onClick={() => input.current?.click()}>Upload picture</button>
          <input ref={input} type="file" accept="image/*" hidden aria-label="Picture to match" onChange={(event) => {
            const file = event.target.files?.[0]; event.target.value = ''; if (file) void upload(file);
          }} /></>}
        </div>
        <div className="lpv-scan-viewport">
          <div ref={host} className="lpv-scan-feed" />
          {preview ? <img className="lpv-scan-picture" src={preview} alt={`Matched picture: ${title}`} />
            : stage !== 'scanning' && <div className="lpv-scan-placeholder">{title || (allowUpload ? 'Camera or picture upload' : 'Scan your printed picture')}</div>}
          {stage === 'scanning' && <div className="lpv-scan-reticle" aria-hidden="true" />}
        </div>
        {title && <strong>{title}</strong>}
        {giftIntro && <div className="lpv-gift-intro" data-testid="matched-gift-intro">
          {gift.message && <p className="lpv-gift-message">{gift.message}</p>}
          {gift.from && <p>From {gift.from}</p>}
          <p>Your gift is ready. Open it when you are ready.</p>
        </div>}
        <p className="lpv-scan-status" role="status" aria-live="polite">{message}</p>
        <button type="button" className="lpv-btn-action" disabled={stage !== 'ready'} onClick={() => { void enter(); }}>
          {stage === 'opening' ? 'Opening…' : giftIntro ? 'Open gift' : 'Experience it'}
        </button>
        <small>Only pictures with a saved experience can open. Your upload is used for matching, not editing.</small>
      </div>
    </div>
  );
}
