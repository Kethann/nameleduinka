import { useCallback, useEffect, useRef, useState } from 'react';
import type { PreparedGalleryExperience } from '../../content/prepareGalleryExperience';
import { prepareGalleryExperience } from '../../content/prepareGalleryExperience';
import { draftsToManifest, getDraft, listDrafts, type Draft } from '../../content/drafts';
import { finalizeGallery } from '../../content/finalizeGallery';
import type { GalleryViewMode } from '../../content/gallerySettings';
import { CameraScanOverlay } from './components/CameraScanOverlay';
import { GalleryModeSwitch } from './components/GalleryModeSwitch';
import { WelcomeArtwork } from './components/WelcomeArtwork';
import { useGalleryView } from './useGalleryView';
import { TimelineHud } from './components/TimelineHud';
import { VfxDirectorPanel } from './components/VfxDirectorPanel';
import { createGalleryVfx, type GalleryVfxController } from './engine/createGalleryVfx';
import { DEFAULT_VFX_SETTINGS, type PhotoFrame, type VideoClip, type VfxHudState, type VfxSettings } from './types';
import './liquidPaintVfx.css';

const INITIAL_HUD: VfxHudState = {
  progress: 0,
  playing: true,
  holding: false,
  phaseIndex: 0,
  phaseLabel: 'INTACT ARTWORK',
  layerPresence: [1, 1, 1, 1],
  palette: [],
  mediaMode: 'demo',
  activeVideoName: null,
  roomDimFactor: 1,
};

async function fileToPhotoFrame(file: File): Promise<PhotoFrame> {
  const url = URL.createObjectURL(file);
  try {
    const image = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error(`Could not load ${file.name}`));
      el.src = url;
    });
    return {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      name: file.name,
      url,
      image,
    };
  } catch (err) {
    URL.revokeObjectURL(url);
    throw err;
  }
}

export function LiquidPaintVfx({ creator = false }: { creator?: boolean }) {
  const [entry, setEntry] = useState<{ file?: File } | null>(null);
  if (creator) return <Gallery creator />;
  if (entry) return <Gallery creator={false} initialFile={entry.file} onHome={() => setEntry(null)} />;
  return <main className="lpv-start">
    <div className="lpv-start-content">
      <div className="lpv-start-brand"><span className="lpv-start-mark" aria-hidden="true">◈</span><span>Gallery</span></div>
      <div className="lpv-start-art" aria-hidden="true">
        <WelcomeArtwork />
      </div>
      <h1>Your picture,<br /><span>brought to life.</span></h1>
      <p>Discover the experience waiting<br className="lpv-start-break" /> inside your picture.</p>
      <div className="lpv-start-actions">
        <button type="button" onClick={() => setEntry({})}><StartIcon /><span>Scan image</span><span className="lpv-start-arrow" aria-hidden="true">↗</span></button>
        <label><StartIcon upload /><span>Upload image</span><span className="lpv-start-arrow" aria-hidden="true">↗</span><input type="file" accept="image/*" aria-label="Upload image" onChange={(event) => {
          const file = event.target.files?.[0]; if (file) setEntry({ file });
        }} /></label>
      </div>
      <small>No app to install. Just a picture to begin.</small>
    </div>
  </main>;
}

function StartIcon({ upload = false }: { upload?: boolean }) {
  return <svg className="lpv-start-icon" viewBox="0 0 24 24" fill="none" aria-hidden="true">
    {upload ? <path d="M12 16V4m-4 4 4-4 4 4M4 15v4a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-4" />
      : <><path d="M8 3H4a1 1 0 0 0-1 1v4m13-5h4a1 1 0 0 1 1 1v4M3 16v4a1 1 0 0 0 1 1h4m8 0h4a1 1 0 0 0 1-1v-4M7 12h10" /><rect x="7" y="7" width="10" height="10" rx="2" /></>}
  </svg>;
}

function Gallery({ creator, initialFile, onHome }: { creator: boolean; initialFile?: File; onHome?: () => void }) {
  const hostRef = useRef<HTMLDivElement>(null);
  const controllerRef = useRef<GalleryVfxController | null>(null);
  const photoFramesRef = useRef<PhotoFrame[]>([]);
  const videoClipsRef = useRef<VideoClip[]>([]);
  const experienceRef = useRef<PreparedGalleryExperience | null>(null);
  const view = useGalleryView(controllerRef);

  const [settings, setSettings] = useState<VfxSettings>(DEFAULT_VFX_SETTINGS);
  const [hud, setHud] = useState<VfxHudState>(INITIAL_HUD);
  const [photoFrames, setPhotoFrames] = useState<PhotoFrame[]>([]);
  const [videoClips, setVideoClips] = useState<VideoClip[]>([]);
  const [toast, setToast] = useState<string | null>(null);
  const [draggingFile, setDraggingFile] = useState(false);
  const [scanning, setScanning] = useState(!creator);
  const [matchFile, setMatchFile] = useState(initialFile);
  const [opened, setOpened] = useState(creator);
  const [savedDrafts, setSavedDrafts] = useState<Draft[]>([]);
  const [savedId, setSavedId] = useState<string>();
  const [title, setTitle] = useState('My gallery');
  const [defaultMode, setDefaultMode] = useState<GalleryViewMode>('camera');
  const [saving, setSaving] = useState(false);
  const [saveMessage, setSaveMessage] = useState('Finalize to save what viewers will experience.');
  const [scanPicture, setScanPicture] = useState('');
  const [hasChanges, setHasChanges] = useState(true);
  const [previewRevision, setPreviewRevision] = useState(0);
  const markChanged = () => { setHasChanges(true); };
  useEffect(() => {
    if (creator) void listDrafts().then((drafts) => setSavedDrafts(drafts.filter((d) => d.poster.gallery)))
      .catch((error: Error) => setSaveMessage(error.message));
  }, [creator]);
  useEffect(() => () => { if (scanPicture) URL.revokeObjectURL(scanPicture); }, [scanPicture]);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => {
      setToast((curr) => (curr === msg ? null : curr));
    }, 2200);
  }, []);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const ctrl = createGalleryVfx(host, DEFAULT_VFX_SETTINGS, (nextHud) => {
      setHud(nextHud);
    });
    controllerRef.current = ctrl;
    return () => {
      ctrl.dispose();
      experienceRef.current?.release();
      controllerRef.current = null;
      for (const pf of photoFramesRef.current) {
        URL.revokeObjectURL(pf.url);
      }
      photoFramesRef.current = [];
      for (const vc of videoClipsRef.current) {
        URL.revokeObjectURL(vc.url);
      }
      videoClipsRef.current = [];
    };
  }, []);

  const handleChangeSettings = useCallback((next: Partial<VfxSettings>) => {
    setHasChanges(true);
    setSettings((prev) => {
      const merged = { ...prev, ...next };
      controllerRef.current?.updateSettings(next);
      return merged;
    });
  }, []);

  const removePlacement = useCallback((key: 'videoPlacements' | 'photoPlacements', index?: number) => {
    setSettings((prev) => {
      const patch = { [key]: index === undefined ? [] : prev[key].filter((_, i) => i !== index) };
      controllerRef.current?.updateSettings(patch);
      return { ...prev, ...patch };
    });
  }, []);

  const handleUploadArtwork = useCallback(
    async (file: File) => {
      try {
        await controllerRef.current?.loadArtworkImage(file);
        setHasChanges(true);
        showToast(`Loaded artwork: ${file.name}`);
      } catch (e) {
        showToast(e instanceof Error ? e.message : 'Failed to load artwork');
      }
    },
    [showToast],
  );

  const handleAddVideos = useCallback(
    async (files: FileList | File[]) => {
      const list = Array.from(files).filter((f) => f.type.startsWith('video/'));
      if (list.length === 0) return;
      if (videoClipsRef.current.length + list.length > 4) {
        showToast('Use up to four video clips. Remove one before adding more.'); return;
      }
      const created: VideoClip[] = list.map((f) => ({
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        name: f.name,
        url: URL.createObjectURL(f),
        duration: 12,
      }));
      const next = [...videoClipsRef.current, ...created];
      videoClipsRef.current = next;
      setVideoClips(next);
      setHasChanges(true);
      try {
        await controllerRef.current?.setVideoClips(next);
        showToast(`Added ${created.length} video clip${created.length > 1 ? 's' : ''}`);
      } catch (e) {
        showToast(e instanceof Error ? e.message : 'Failed to load video clip');
      }
    },
    [showToast],
  );

  const handleRemoveVideo = useCallback((id: string) => {
    removePlacement('videoPlacements', videoClipsRef.current.findIndex((v) => v.id === id));
    setHasChanges(true);
    const target = videoClipsRef.current.find((v) => v.id === id);
    if (target) URL.revokeObjectURL(target.url);
    const next = videoClipsRef.current.filter((v) => v.id !== id);
    videoClipsRef.current = next;
    setVideoClips(next);
    void controllerRef.current?.setVideoClips(next);
  }, []);

  const handleClearVideos = useCallback(() => {
    removePlacement('videoPlacements');
    setHasChanges(true);
    for (const v of videoClipsRef.current) URL.revokeObjectURL(v.url);
    videoClipsRef.current = [];
    setVideoClips([]);
    void controllerRef.current?.setVideoClips([]);
  }, []);

  const handleAddPhotos = useCallback(
    async (files: FileList | File[]) => {
      const list = Array.from(files).filter((f) => f.type.startsWith('image/'));
      if (list.length === 0) return;
      if (photoFramesRef.current.length + list.length > 12) {
        showToast('Use up to twelve photo layers. Remove one before adding more.'); return;
      }
      try {
        const created = await Promise.all(list.map(fileToPhotoFrame));
        setHasChanges(true);
        setPhotoFrames((prev) => {
          const next = [...prev, ...created];
          photoFramesRef.current = next;
          controllerRef.current?.setPhotoFrames(next);
          return next;
        });
        showToast(`Added ${created.length} photo layer${created.length > 1 ? 's' : ''}`);
      } catch (e) {
        showToast(e instanceof Error ? e.message : 'Failed to load photo layers');
      }
    },
    [showToast],
  );

  const handleRemovePhoto = useCallback((id: string) => {
    removePlacement('photoPlacements', photoFramesRef.current.findIndex((p) => p.id === id));
    setHasChanges(true);
    setPhotoFrames((prev) => {
      const target = prev.find((p) => p.id === id);
      if (target) URL.revokeObjectURL(target.url);
      const next = prev.filter((p) => p.id !== id);
      photoFramesRef.current = next;
      controllerRef.current?.setPhotoFrames(next);
      return next;
    });
  }, []);

  const handleClearPhotos = useCallback(() => {
    removePlacement('photoPlacements');
    setHasChanges(true);
    setPhotoFrames((prev) => {
      for (const p of prev) URL.revokeObjectURL(p.url);
      photoFramesRef.current = [];
      controllerRef.current?.setPhotoFrames([]);
      return [];
    });
  }, []);

  const handleCopyHex = useCallback(
    (hex: string) => {
      void navigator.clipboard?.writeText(hex).catch(() => {});
      showToast(`Copied ${hex}`);
    },
    [showToast],
  );

  const handleDrop = useCallback(
    async (e: React.DragEvent<HTMLDivElement>) => {
      e.preventDefault();
      setDraggingFile(false);
      if (!creator || saving) return;
      const files = Array.from(e.dataTransfer.files);
      if (files.length === 0) return;

      const videos = files.filter((f) => f.type.startsWith('video/'));
      if (videos.length > 0) {
        await handleAddVideos(videos);
        return;
      }

      const images = files.filter((f) => f.type.startsWith('image/'));
      if (images.length > 1) {
        await handleAddPhotos(images);
      } else if (images.length === 1 && images[0]) {
        await handleUploadArtwork(images[0]);
      }
    },
    [creator, saving, handleAddPhotos, handleAddVideos, handleUploadArtwork],
  );

  const handleExperience = useCallback(async (ready: PreparedGalleryExperience) => {
    const controller = controllerRef.current;
    if (!controller) throw new Error('The gallery is not ready. Please try again.');
    const nextSettings = ready.poster.gallery?.settings ?? DEFAULT_VFX_SETTINGS;
    controller.updateSettings(nextSettings); setSettings(nextSettings);
    await controller.setVideoClips(ready.clips);
    if (ready.poster.gallery?.mode === 'photos') controller.setPhotoFrames(ready.photos);
    await controller.loadArtworkFromUrl(ready.image);
    await controller.warmUp();
    for (const clip of videoClipsRef.current) URL.revokeObjectURL(clip.url);
    for (const photo of photoFramesRef.current) URL.revokeObjectURL(photo.url);
    videoClipsRef.current = ready.clips; photoFramesRef.current = ready.photos;
    experienceRef.current?.release(); experienceRef.current = ready;
    setVideoClips(ready.clips); setPhotoFrames(ready.photos);
    setTitle(ready.poster.title);
    setDefaultMode(ready.poster.gallery?.defaultMode ?? 'camera');
    if (creator) {
      const draft = await getDraft(ready.poster.id).catch(() => undefined);
      setSavedId(draft?.poster.gallery ? draft.id : undefined);
    }
    await view.choose(ready.poster.gallery?.defaultMode ?? 'camera');
    setHasChanges(false);
    showToast(`Experience: ${ready.poster.title}`);
  }, [creator, showToast, view.choose]);

  const finalize = async () => {
    const controller = controllerRef.current;
    if (!controller || saving) return;
    setSaving(true); setSaveMessage('Checking and saving media…');
    try {
      const mediaMode = controller.getMediaMode();
      if (mediaMode === 'demo') throw new Error('Add video clips or photo layers before finalizing. The demo reel is preview-only.');
      await controller.warmUp();
      const draft = await finalizeGallery({
        id: savedId, title, artwork: await controller.exportArtwork(), settings: { ...settings },
        defaultMode, mode: mediaMode,
        clips: [...videoClipsRef.current], photos: [...photoFramesRef.current],
      }, (p) => setSaveMessage(`Preparing scan picture… ${Math.round(p)}%`));
      setSavedId(draft.id); setScanPicture(URL.createObjectURL(draft.files[draft.poster.image]!));
      setSavedDrafts((prev) => [...prev.filter((d) => d.id !== draft.id), draft]);
      setHasChanges(false); setSaveMessage('Finalized on this device. Export from Creator to publish on other devices.');
    } catch (error) { setSaveMessage(error instanceof Error ? error.message : 'Could not save. Try again.'); }
    finally { setSaving(false); }
  };
  const loadSaved = async (id: string) => {
    if (!id || saving) return;
    setSaving(true);
    let pack: ReturnType<typeof draftsToManifest> = null;
    let ready: PreparedGalleryExperience | null = null;
    try {
      const draft = await getDraft(id);
      if (!draft) throw new Error('This experience is no longer saved.');
      pack = draftsToManifest([draft]);
      if (!pack) throw new Error('This experience has missing media. Open Creator to fix it.');
      ready = await prepareGalleryExperience(pack.manifest.posters[0]!, AbortSignal.timeout(90000));
      await handleExperience(ready); ready = null;
      setSaveMessage('Loaded finalized experience. Edit and finalize again to update it.');
      setScanPicture(URL.createObjectURL(draft.files[draft.poster.image]!));
    } catch (error) { ready?.release(); setSaveMessage(error instanceof Error ? error.message : 'Could not load.'); }
    finally { pack?.release(); setSaving(false); }
  };
  const openScanner = () => { if (!saving) { view.stop(); setScanning(true); } };

  return (
    <div
      className="lpv-root"
      data-experience-id={experienceRef.current?.poster.id}
      onDragOver={(e) => {
        e.preventDefault();
        if (creator) setDraggingFile(true);
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setDraggingFile(false);
      }}
      onDrop={handleDrop}
    >
      <video ref={view.videoRef} className="lpv-live-camera" hidden={view.mode !== 'camera'} muted playsInline aria-label="Live surroundings" />
      <div ref={hostRef} className="lpv-canvas-host" style={!opened ? { visibility: 'hidden' } : undefined} />
      {!scanning && opened && <GalleryModeSwitch mode={view.mode} busy={view.busy} notice={view.notice}
        onChange={(mode) => { setPreviewRevision((p) => p + 1); void view.choose(mode); }} />}

      {draggingFile && (
        <div className="lpv-drop-overlay">
          Drop 1 image for painting, multiple images for depth layers, or a video
        </div>
      )}

      {toast && <div className="lpv-toast">{toast}</div>}

      {scanning && (
        <CameraScanOverlay
          allowUpload
          initialFile={matchFile}
          onPrepareScene={async () => {
            const controller = controllerRef.current;
            if (!controller) throw new Error('The gallery is not ready. Please try again.');
            await controller.warmUp();
          }}
          onExperience={async (ready) => { await handleExperience(ready); setOpened(true); }}
          onClose={() => { setScanning(false); setMatchFile(undefined); if (!creator && !experienceRef.current) onHome?.(); }}
        />
      )}

      {opened && <TimelineHud
        creator={creator}
        hud={hud}
        onCopyHex={handleCopyHex}
        onTogglePlay={() => controllerRef.current?.setPlaying(!(hud.playing && !hud.holding))}
        onSeek={(p) => controllerRef.current?.seek(p)}
        onReturnPaint={() => controllerRef.current?.triggerReturnPaint()}
        onExtractPaint={() => controllerRef.current?.triggerExtractPaint()}
        onOpenScanner={openScanner}
        onHome={onHome}
      />}

      {creator && <VfxDirectorPanel
        busy={saving}
        previewRevision={previewRevision}
        onViewMessage={() => {
          handleChangeSettings({ cinematicCamera: false });
          controllerRef.current?.focusWallMessage();
        }}
        settings={settings}
        hud={hud}
        photoFrames={photoFrames}
        videoClips={videoClips}
        onChangeSettings={handleChangeSettings}
        onUploadArtwork={handleUploadArtwork}
        onAddVideos={handleAddVideos}
        onRemoveVideo={handleRemoveVideo}
        onClearVideos={handleClearVideos}
        onAddPhotos={handleAddPhotos}
        onRemovePhoto={handleRemovePhoto}
        onClearPhotos={handleClearPhotos}
        onUseDemoReel={() => { setHasChanges(true); controllerRef.current?.useDemoReel(); }}
        onSelectMediaMode={(mode) => {
          if (mode === hud.mediaMode) return;
          setHasChanges(true);
          if (mode === 'photos') controllerRef.current?.setPhotoFrames(photoFramesRef.current);
          else void controllerRef.current?.setVideoClips(videoClipsRef.current).catch((error: unknown) => {
            showToast(error instanceof Error ? error.message : 'Could not preview videos.');
          });
        }}
        onReturnPaint={() => controllerRef.current?.triggerReturnPaint()}
        onExtractPaint={() => controllerRef.current?.triggerExtractPaint()}
        onOpenScanner={openScanner}
      >
        <section className="lpv-sec lpv-finalize" aria-label="Finalize experience">
          <h4>Your experience</h4>
          <label>Title<input aria-label="Experience title" value={title} maxLength={120} disabled={saving}
            onChange={(event) => { setTitle(event.target.value); markChanged(); }} /></label>
          <label>Start viewers in<select aria-label="Default view mode" value={defaultMode} disabled={saving}
            onChange={(event) => { setDefaultMode(event.target.value as GalleryViewMode); markChanged(); }}>
            <option value="camera">Camera · real surroundings</option><option value="hand">Hand · 3D room</option>
          </select></label>
          <button type="button" className="lpv-btn-wide primary" disabled={saving} onClick={() => { void finalize(); }}>
            {saving ? 'Preparing…' : 'Finalize experience'}
          </button>
          <small role="status">{hasChanges ? 'Unfinalized changes. ' : ''}{saveMessage}</small>
          {scanPicture && <a className="lpv-editor-link" href={scanPicture} target="_blank" rel="noreferrer">Open finalized scan picture</a>}
          {!!savedDrafts.length && <label>Reopen saved gallery<select aria-label="Reopen saved gallery" value="" disabled={saving}
            onChange={(event) => { void loadSaved(event.target.value); }}>
            <option value="">Choose an experience</option>
            {savedDrafts.map((draft) => <option key={draft.id} value={draft.id}>{draft.poster.title}</option>)}
          </select></label>}
          <small>Add a main video; photo layers are optional. Save here, then scan the finalized picture in Viewer. To publish on other devices, download the content pack in Creator and deploy it. The viewer can switch modes.</small>
        </section>
      </VfxDirectorPanel>}
    </div>
  );
}
