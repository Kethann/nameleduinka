import { useCallback, useEffect, useRef, useState } from 'react';
import { ScannerEngine } from '../ar/ScannerEngine';
import type { TrackerOptions } from '../ar/ImageTracker';
import { draftsToManifest, listDrafts, saveRoomLayout } from '../content/drafts';
import { loadPublished, type LoadedContent } from '../content/loader';
import { loadGift } from '../content/gift';
import { roomItemSchema, type RoomItem } from '../content/schema';
import type { Poster } from '../content/schema';
import { cameraProblem, describeCameraError, requestMotionPermission, type CameraHandle } from '../lib/device';
import { RoomEngine, prepareRoomVideos, type LookMode, type RoomViewMode } from '../room/RoomEngine';
import { createVideoElement, parkInDom } from '../scene/media';

type Source = 'published' | 'drafts';

type Phase =
  | { kind: 'loading' }
  | { kind: 'ready' }
  | { kind: 'starting' }
  | { kind: 'scanning' }
  | { kind: 'room'; poster: Poster }
  | { kind: 'error'; message: string };

function needsMotionPrompt(): boolean {
  const DOE = typeof DeviceOrientationEvent === 'undefined' ? undefined : DeviceOrientationEvent;
  return typeof (DOE as unknown as { requestPermission?: unknown } | undefined)?.requestPermission === 'function';
}

function trackerOptionsFromUrl(): TrackerOptions {
  const q = new URLSearchParams(location.search);
  const n = (k: string) => {
    const v = q.get(k);
    return v !== null && v !== '' && Number.isFinite(Number(v)) ? Number(v) : undefined;
  };
  return { filterMinCF: n('minCF'), filterBeta: n('beta'), warmupTolerance: n('warmup'), missTolerance: n('miss') };
}

const vibrate = (ms: number) => {
  try {
    navigator.vibrate?.(ms);
  } catch {
    /* not supported */
  }
};

/** What the room shows for a poster. A gift always has its own video in front, with sound. */
function roomItemsFor(poster: Poster): RoomItem[] {
  if (!poster.unlisted) return poster.room.items;
  const giftVideo = roomItemSchema.parse({
    id: 'gift-video',
    kind: 'video',
    src: poster.video.src,
    azimuth: 0,
    elevation: 0,
    distance: 2.2,
    width: 1.3,
    sound: true,
  });
  return [giftVideo, ...poster.room.items.filter((it) => it.id !== 'gift-video')];
}

export function Viewer({ giftId }: { giftId?: string } = {}) {
  const stageRef = useRef<HTMLDivElement>(null);
  const scannerRef = useRef<ScannerEngine | null>(null);
  const roomRef = useRef<RoomEngine | null>(null);
  const mainVideoRef = useRef<HTMLVideoElement | null>(null);
  const contentRef = useRef<LoadedContent | null>(null);

  const [phase, setPhase] = useState<Phase>({ kind: 'loading' });
  const [source, setSource] = useState<Source>('published');
  const [draftCount, setDraftCount] = useState(0);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [current, setCurrent] = useState<Poster | null>(null);
  const [lastPoster, setLastPoster] = useState<Poster | null>(null);
  const [detected, setDetected] = useState<Poster | null>(null);
  const [soundBlocked, setSoundBlocked] = useState(false);
  const [lookMode, setLookMode] = useState<LookMode>('drag');
  const [roomView, setRoomView] = useState<RoomViewMode>('camera');
  const [roomCameraReady, setRoomCameraReady] = useState(false);
  const [arranging, setArranging] = useState(false);
  const [held, setHeld] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [fadeKey, setFadeKey] = useState(0);
  const [debug] = useState(() => new URLSearchParams(location.search).has('debug'));
  const [stats, setStats] = useState('');

  const flash = useCallback(() => setFadeKey((k) => k + 1), []);
  const showToast = useCallback((text: string) => {
    setToast(text);
    window.setTimeout(() => setToast((t) => (t === text ? null : t)), 2200);
  }, []);

  // ---- content -----------------------------------------------------------

  const loadSource = useCallback(async (src: Source) => {
    setPhase({ kind: 'loading' });
    setLoadError(null);
    contentRef.current?.release?.();
    contentRef.current = null;
    try {
      if (giftId) {
        contentRef.current = await loadGift(giftId);
      } else if (src === 'drafts') {
        const built = draftsToManifest(await listDrafts());
        if (!built) throw new Error('None of your drafts is ready yet. Finish one in Create.');
        contentRef.current = built;
      } else {
        contentRef.current = await loadPublished();
      }
    } catch (e) {
      setLoadError(e instanceof Error ? e.message : String(e));
    }
    setPhase({ kind: 'ready' });
  }, [giftId]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      if (giftId) {
        await loadSource('published');
        return;
      }
      let drafts = 0;
      try {
        drafts = (await listDrafts()).length;
      } catch {
        /* storage unavailable: published only */
      }
      if (cancelled) return;
      setDraftCount(drafts);
      const s: Source = new URLSearchParams(location.search).get('source') === 'drafts' && drafts > 0 ? 'drafts' : 'published';
      setSource(s);
      await loadSource(s);
    })();
    return () => {
      cancelled = true;
    };
  }, [loadSource, giftId]);

  useEffect(
    () => () => {
      scannerRef.current?.dispose();
      roomRef.current?.dispose();
      contentRef.current?.release?.();
      mainVideoRef.current?.pause();
    },
    [],
  );

  useEffect(() => {
    if (!debug) return;
    const id = window.setInterval(() => {
      const s = scannerRef.current?.stats();
      if (s) setStats(`particles ${s.particles}/${s.budget} · active ${s.active}`);
    }, 500);
    return () => window.clearInterval(id);
  }, [debug]);

  // ---- scanning ----------------------------------------------------------

  /** Called from a tap: unlocks sound (and on iPhone, motion) for later. */
  const startScanner = useCallback((camera: CameraHandle | null = null) => {
    const content = contentRef.current;
    const stage = stageRef.current;
    if (!content || !stage) return;
    const problem = cameraProblem();
    if (problem) {
      setPhase({ kind: 'error', message: problem });
      return;
    }

    // Everything that needs the tap happens before the first await.
    const motion = requestMotionPermission();
    let v = mainVideoRef.current;
    if (!v) {
      v = createVideoElement(null, { loop: true, muted: true });
      parkInDom(v);
      mainVideoRef.current = v;
    }
    const mainVideo = v;
    if (!camera) {
      const firstVideo = content.manifest.posters[0]!.video.src;
      if (mainVideo.src !== firstVideo) mainVideo.src = firstVideo;
      mainVideo.muted = true;
      mainVideo
        .play()
        .then(() => {
          // Primed. Pause unless a poster has already claimed it.
          if ((scannerRef.current?.stats().active ?? -1) === -1) mainVideo.pause();
        })
        .catch(() => undefined);
    } else {
      mainVideo.pause();
    }

    setPhase(camera ? { kind: 'scanning' } : { kind: 'starting' });
    setCurrent(null);
    setDetected(null);
    setSoundBlocked(false);

    const engine = new ScannerEngine(
      stage,
      content.manifest,
      content.targets,
      mainVideo,
      {
        onDetected: (poster) => {
          setDetected(poster);
          vibrate(35);
          window.setTimeout(() => setDetected((d) => (d === poster ? null : d)), 1400);
        },
        onFound: (poster, blocked) => {
          setCurrent(poster);
          setLastPoster(poster);
          setSoundBlocked(blocked);
        },
        onLost: () => {
          setCurrent(null);
          setDetected(null);
          setSoundBlocked(false);
        },
      },
      trackerOptionsFromUrl(),
      camera,
    );
    scannerRef.current = engine;

    (async () => {
      await motion;
      await engine.start();
      if (scannerRef.current === engine) setPhase({ kind: 'scanning' });
    })().catch((e) => {
      engine.dispose();
      if (scannerRef.current === engine) scannerRef.current = null;
      const name = (e as { name?: string })?.name;
      const isCamera = name && /NotAllowed|NotFound|NotReadable|Overconstrained|Security|Abort/.test(name);
      setPhase({
        kind: 'error',
        message: isCamera ? describeCameraError(e) : 'The scanner could not start. ' + (e instanceof Error ? e.message : String(e)),
      });
    });
  }, []);

  const stopScanner = useCallback(() => {
    scannerRef.current?.dispose();
    scannerRef.current = null;
    setCurrent(null);
    setLastPoster(null);
    setDetected(null);
    setPhase({ kind: 'ready' });
  }, []);

  // ---- room --------------------------------------------------------------

  /** Where Exit goes: back to scanning, or back to the gift screen (opened without a card). */
  const roomOrigin = useRef<'scanner' | 'here'>('scanner');

  const openRoom = useCallback((poster: Poster, origin: 'scanner' | 'here') => {
    const stage = stageRef.current;
    if (!stage) return;
    roomOrigin.current = origin;
    const items = roomItemsFor(poster);
    flash();
    // Start the room's videos inside this tap so they may play with sound. The
    // poster's own video carries straight on if the room shows it too.
    const main = mainVideoRef.current;
    const videos = prepareRoomVideos(items, main && origin === 'scanner' ? { src: poster.video.src, video: main } : undefined);
    void requestMotionPermission();
    const camera = scannerRef.current?.handOff() ?? null;
    scannerRef.current = null;
    setCurrent(null);
    setDetected(null);
    setArranging(false);
    setHeld(null);

    try {
      const room = new RoomEngine(stage, items, videos, camera);
      roomRef.current = room;
      setLookMode(room.mode);
      setRoomView(room.viewMode);
      setRoomCameraReady(!!camera?.stream.active);
      room.onModeChange = setLookMode;
      room.onViewChange = setRoomView;
      room.onHeldChange = setHeld;
      room.onLayoutChange = (placed) => {
        if (source !== 'drafts' || giftId) return;
        void saveRoomLayout(poster.id, placed)
          .then((ok) => ok && showToast('Saved'))
          .catch(() => showToast('Could not save'));
      };
      setPhase({ kind: 'room', poster });
      void room.start().then(({ camera: ok }) => {
        if (roomRef.current !== room) return;
        setRoomCameraReady(ok);
        if (!ok) showToast('Camera unavailable. Hand mode is ready.');
      });
    } catch (e) {
      console.error(e);
      setPhase({ kind: 'error', message: 'The room could not open on this device.' });
    }
  }, [flash, source, showToast, giftId]);

  const enterRoom = useCallback(() => {
    if (lastPoster) openRoom(lastPoster, 'scanner');
  }, [lastPoster, openRoom]);

  const exitRoom = useCallback(() => {
    flash();
    setLastPoster(null);
    setArranging(false);
    setHeld(null);
    if (roomOrigin.current === 'here') {
      roomRef.current?.dispose();
      roomRef.current = null;
      setPhase({ kind: 'ready' });
      return;
    }
    const camera = roomRef.current?.handOff() ?? null;
    roomRef.current = null;
    startScanner(camera);
  }, [startScanner, flash]);

  // ---- render ------------------------------------------------------------

  const posters = contentRef.current?.manifest.posters ?? [];
  const canEnter = !!lastPoster && roomItemsFor(lastPoster).length > 0;
  const giftPoster = giftId ? posters[0] : undefined;

  return (
    <div className="viewer">
      <div ref={stageRef} className="stage" />
      {fadeKey > 0 && <div key={fadeKey} className="fade-flash" aria-hidden />}

      {giftId && (phase.kind === 'loading' || phase.kind === 'ready') && (
        <div className="panel center gift-intro">
          <div className="gift-emoji" aria-hidden>
            🎁
          </div>
          <h1 className="riso" data-text="A gift for you">
            A gift for you
          </h1>
          {phase.kind === 'loading' && <p className="muted">Opening…</p>}
          {phase.kind === 'ready' && loadError && <p className="error-text">{loadError}</p>}
          {phase.kind === 'ready' && giftPoster && (
            <>
              {giftPoster.gift?.message && <p className="lead">“{giftPoster.gift.message}”</p>}
              {giftPoster.gift?.from && <p className="muted">from {giftPoster.gift.from}</p>}
              <button className="primary big" onClick={() => startScanner()} data-testid="gift-scan">
                Scan the card
              </button>
              <button className="secondary" onClick={() => openRoom(giftPoster, 'here')} data-testid="gift-here">
                No card? Open it here
              </button>
              <p className="muted small">Allow the camera{needsMotionPrompt() ? ' and motion' : ''} when asked. Sound on.</p>
            </>
          )}
        </div>
      )}

      {!giftId && (phase.kind === 'loading' || phase.kind === 'ready') && (
        <div className="panel home">
          <div className="home-inner">
            <h1 className="riso" data-text="Poster AR">
              Poster AR
            </h1>
            <p className="lead">Point your camera at a poster and watch it come alive.</p>

            {draftCount > 0 && (
              <div className="segmented" role="group" aria-label="What to scan">
                {(['published', 'drafts'] as const).map((s) => (
                  <button
                    key={s}
                    aria-pressed={source === s}
                    onClick={() => {
                      setSource(s);
                      void loadSource(s);
                    }}
                  >
                    {s === 'published' ? 'Posters' : `My drafts (${draftCount})`}
                  </button>
                ))}
              </div>
            )}

            {phase.kind === 'loading' && <p className="muted">Loading…</p>}
            {phase.kind === 'ready' && loadError && <p className="error-text">{loadError}</p>}
            {phase.kind === 'ready' && !loadError && (
              <>
                <button className="primary big" onClick={() => startScanner()}>
                  Start
                </button>
                <p className="muted small">
                  Allow the camera{needsMotionPrompt() ? ' and motion' : ''} when asked. {posters.length} poster
                  {posters.length === 1 ? '' : 's'} ready.
                </p>
              </>
            )}
            <div className="home-foot">
              <a className="link" href="#/editor">
                Make your own
              </a>
            </div>
          </div>
        </div>
      )}

      {phase.kind === 'starting' && (
        <div className="panel center translucent">
          <div className="spinner" aria-hidden />
          <p>Opening camera…</p>
        </div>
      )}

      {phase.kind === 'error' && (
        <div className="panel center">
          <h2>Something went wrong</h2>
          <p className="error-text">{phase.message}</p>
          <button className="primary" onClick={() => setPhase({ kind: 'ready' })}>
            Back
          </button>
        </div>
      )}

      {phase.kind === 'scanning' && (
        <div className="hud">
          <div className="hud-top">
            <button className="ghost" onClick={stopScanner} aria-label="Stop scanning">
              ✕
            </button>
            {current && <span className="chip">{current.title}</span>}
          </div>
          {detected && (
            <div className="detected" role="status" data-testid="detected">
              <span className="detected-ring" aria-hidden />
              <span className="detected-text">
                Match verified
                <strong>{detected.title}</strong>
              </span>
            </div>
          )}
          {!current && !detected && (
            <div className="scan-hint" data-testid="scan-hint">
              <div className="scan-frame" aria-hidden />
              <p>Point at the exact picture</p>
            </div>
          )}
          <div className="hud-bottom">
            {soundBlocked && current && (
              <button
                className="secondary"
                onClick={() => {
                  scannerRef.current?.enableSound();
                  setSoundBlocked(false);
                }}
              >
                🔊 Tap for sound
              </button>
            )}
            {canEnter && (
              <button className="primary big" onClick={enterRoom} data-testid="enter-room">
                {/* Out of view: say which poster's experience this opens. */}
                {current || !lastPoster ? 'Enter experience' : `Enter ${lastPoster.title}`}
              </button>
            )}
          </div>
          {debug && <div className="debug">{stats}</div>}
        </div>
      )}

      {phase.kind === 'room' && (
        <div className="hud">
          <div className="hud-top room-top">
            <span className="chip">{phase.poster.title}</span>
            <div className="room-mode-switch" role="group" aria-label="Room view">
              <button className={roomView === 'camera' ? 'primary' : 'secondary'} aria-pressed={roomView === 'camera'}
                disabled={!roomCameraReady} data-testid="room-camera"
                title={roomCameraReady ? 'Show your real surroundings' : 'Camera is loading or unavailable'}
                onClick={() => roomRef.current?.setViewMode('camera')}>Camera mode</button>
              <button className={roomView === 'hand' ? 'primary' : 'secondary'} aria-pressed={roomView === 'hand'}
                data-testid="room-hand" onClick={() => roomRef.current?.setViewMode('hand')}>Hand mode</button>
            </div>
            {roomView === 'hand' && <span className="room-mode-note">
              Simulated room{roomCameraReady ? ' · Camera stays active for quick switching' : ' · No camera needed'}
            </span>}
          </div>
          <p className="room-hint">
            {arranging
              ? held
                ? lookMode === 'sensor'
                  ? 'Look where you want it, then tap'
                  : 'Drag to aim, then tap'
                : 'Tap something to move it'
              : lookMode === 'sensor'
                ? 'Turn around to look'
                : 'Drag to look around'}
          </p>
          <div className="hud-bottom">
            {held && (
              <div className="row tools">
                <button className="secondary" onClick={() => roomRef.current?.adjustHeld({ distance: 0.85 })}>
                  Closer
                </button>
                <button className="secondary" onClick={() => roomRef.current?.adjustHeld({ distance: 1.18 })}>
                  Farther
                </button>
                <button className="secondary" onClick={() => roomRef.current?.adjustHeld({ width: 0.85 })}>
                  Smaller
                </button>
                <button className="secondary" onClick={() => roomRef.current?.adjustHeld({ width: 1.18 })}>
                  Bigger
                </button>
              </div>
            )}
            <div className="row">
              <button
                className={arranging ? 'primary' : 'secondary'}
                aria-pressed={arranging}
                onClick={() => {
                  const next = !arranging;
                  roomRef.current?.setArrange(next);
                  setArranging(next);
                  if (!next) setHeld(null);
                }}
                data-testid="arrange"
              >
                {arranging ? 'Done' : 'Move things'}
              </button>
              <button className="secondary" onClick={() => roomRef.current?.recentre()}>
                Recentre
              </button>
              <button className="primary" onClick={exitRoom} data-testid="exit-room">
                Exit
              </button>
            </div>
          </div>
        </div>
      )}

      {toast && (
        <div className="toast" role="status">
          {toast}
        </div>
      )}
    </div>
  );
}
