import { timeoutSignal } from '../../lib/signals';
import { usePosterTracking } from './usePosterTracking';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { PreparedGalleryExperience } from '../../content/prepareGalleryExperience';
import { prepareGalleryExperience } from '../../content/prepareGalleryExperience';
import { deleteDraft, draftsToManifest, getDraft, listDrafts, type Draft } from '../../content/drafts';
import { buildContentPack } from '../../content/exportPack';
import { CloudPublishing } from './components/CloudPublishing';
import { EditHistory } from '../../content/editHistory';
import { finalizeGallery } from '../../content/finalizeGallery';
import { removeFromOrder } from '../../content/layerOrder';
import type { GalleryText, GalleryViewMode, RoomDecorKind, RoomDecorWall } from '../../content/gallerySettings';
import { DEFAULT_MEDIA_PLACEMENT } from '../../content/gallerySettings';
import { arrangePhotoWall, newDecor, type PhotoWallLayout } from '../../content/roomDecor';
import { CameraScanOverlay } from './components/CameraScanOverlay';
import { GalleryModeSwitch } from './components/GalleryModeSwitch';
import { WelcomeArtwork } from './components/WelcomeArtwork';
import { useGalleryView } from './useGalleryView';
import { TimelineHud } from './components/TimelineHud';
import { CreatorHome } from './components/CreatorHome';
import { useIdle } from './components/useIdle';
import { VideoPartSheet, type VideoPartChoice } from './components/VideoPartSheet';
import { extractFrames, frameTimes } from '../../content/videoFrames';
import { recordView } from '../../content/viewStats';
import { SliderField, VfxDirectorPanel } from './components/VfxDirectorPanel';
import { createGalleryVfx, type GalleryVfxController } from './engine/createGalleryVfx';
import { DEFAULT_VFX_SETTINGS, type PhotoFrame, type TextLayer, type VideoClip, type VfxHudState, type VfxSettings } from './types';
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

export function LiquidPaintVfx({ creator = false, creatorHome = false, openProject }: { creator?: boolean; creatorHome?: boolean; openProject?: string }) {
  const [entry, setEntry] = useState<{ file?: File } | null>(null);
  const [projectRevision, setProjectRevision] = useState(0);
  if (creator && creatorHome) return <CreatorHome onOpen={(id) => { location.hash = `#/editor/project/${id}`; }} onNew={() => { location.hash = '#/editor/gallery'; }} />;
  if (creator) return <Gallery key={projectRevision} creator openProject={openProject} onNew={() => {
    // A new project from inside a saved one gets the plain new-project address; otherwise start afresh here.
    if (openProject) location.hash = '#/editor/gallery'; else setProjectRevision((v) => v + 1);
  }} />;
  if (entry) return <Gallery creator={false} initialFile={entry.file} onHome={() => setEntry(null)} />;
  return <main className="lpv-start">
    <div className="lpv-start-content">
      <div className="lpv-start-brand"><span className="lpv-start-mark" aria-hidden="true">◈</span><span>Gallery</span></div>
      <div className="lpv-start-art" aria-hidden="true">
        <WelcomeArtwork />
      </div>
      <h1>Your picture,<br /><span>brought to life.</span></h1>
      <p>Scan a picture and watch<br className="lpv-start-break" /> it come alive.</p>
      <div className="lpv-start-actions">
        <button type="button" onClick={() => setEntry({})}><StartIcon /><span>Scan image</span><span className="lpv-start-arrow" aria-hidden="true">↗</span></button>
        <label className="lpv-start-upload" title="Upload image"><StartIcon upload /><input type="file" accept="image/*" aria-label="Upload image" onChange={(event) => {
          const file = event.target.files?.[0]; if (file) setEntry({ file });
        }} /></label>
      </div>
      <small>No app needed.</small>
    </div>
  </main>;
}

function StartIcon({ upload = false }: { upload?: boolean }) {
  return <svg className="lpv-start-icon" viewBox="0 0 24 24" fill="none" aria-hidden="true">
    {upload ? <path d="M12 16V4m-4 4 4-4 4 4M4 15v4a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-4" />
      : <><path d="M8 3H4a1 1 0 0 0-1 1v4m13-5h4a1 1 0 0 1 1 1v4M3 16v4a1 1 0 0 0 1 1h4m8 0h4a1 1 0 0 0 1-1v-4M7 12h10" /><rect x="7" y="7" width="10" height="10" rx="2" /></>}
  </svg>;
}

function Gallery({ creator, initialFile, onHome, onNew, openProject }: { creator: boolean; initialFile?: File; onHome?: () => void; onNew?: () => void; openProject?: string }) {
  // Floating controls shrink after 3 s untouched and come back to full size on any touch.
  const idle = useIdle(3000);
  const hostRef = useRef<HTMLDivElement>(null);
  const controllerRef = useRef<GalleryVfxController | null>(null);
  const photoFramesRef = useRef<PhotoFrame[]>([]);
  const videoClipsRef = useRef<VideoClip[]>([]);
  const textLayersRef = useRef<TextLayer[]>([]);
  // Pictures for the room decoration. Kept for the whole session so Undo can bring a removed item back;
  // only the ones still in use are saved.
  const decorFramesRef = useRef<PhotoFrame[]>([]);
  const experienceRef = useRef<PreparedGalleryExperience | null>(null);
  const view = useGalleryView(controllerRef);
  const [tracking, setTracking] = useState<{ targets: ArrayBuffer; index: number } | null>(null);
  usePosterTracking(controllerRef, view.videoRef, view.mode, view.activeCamera, tracking);

  const initialSettings: VfxSettings = creator
    ? { ...DEFAULT_VFX_SETTINGS, targetVideo: true, cinematicCamera: false, cameraPreset: 'front-canvas', smokeDensity: 0.55, smokeSize: 0.8, smokeBlend: 0.6 }
    : DEFAULT_VFX_SETTINGS;
  const [settings, setSettings] = useState<VfxSettings>(initialSettings);
  const targetSource = useRef<{ blob: Blob; aspect: number } | null>(null);
  const [hud, setHud] = useState<VfxHudState>(INITIAL_HUD);
  const [photoFrames, setPhotoFrames] = useState<PhotoFrame[]>([]);
  const [videoClips, setVideoClips] = useState<VideoClip[]>([]);
  const [textLayers, setTextLayers] = useState<TextLayer[]>([]);
  const [decorFrames, setDecorFrames] = useState<PhotoFrame[]>([]);
  // The creator's own sound track, added in the Save step and saved with the project.
  const soundRef = useRef<{ url: string; name: string } | null>(null);
  const [sound, setSound] = useState<{ url: string; name: string } | null>(null);
  const soundInputRef = useRef<HTMLInputElement>(null);
  const depthUrlRef = useRef<string | null>(null);
  /** Which room decoration is being edited, shared by the panel and the 3D view. */
  const [decorSelected, setDecorSelected] = useState<number | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [draggingFile, setDraggingFile] = useState(false);
  const [scanning, setScanning] = useState(!creator);
  const [matchFile, setMatchFile] = useState(initialFile);
  // From the start page's Scan image the camera opens at once; later scans offer camera or upload.
  const [autoCamera, setAutoCamera] = useState(!creator && !initialFile);
  const [opened, setOpened] = useState(creator);
  // The latest value for handlers that run right after setOpened (state in their closure would be stale).
  const openedRef = useRef(creator);
  openedRef.current = opened;
  const [savedDrafts, setSavedDrafts] = useState<Draft[]>([]);
  const [savedId, setSavedId] = useState<string>();
  const [title, setTitle] = useState('My gallery');
  const [defaultMode, setDefaultMode] = useState<GalleryViewMode>('camera');
  /** Viewer: room lights switched on with the bulb (no dimming while layers play). */
  const [lightsOn, setLightsOn] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveMessage, setSaveMessage] = useState('Finalize to save what viewers will experience.');
  const [scanPicture, setScanPicture] = useState('');
  const [hasChanges, setHasChanges] = useState(true);
  const [previewRevision, setPreviewRevision] = useState(0);
  const [hasTarget, setHasTarget] = useState(false);
  const [projectSelection, setProjectSelection] = useState('');
  const editHistory = useRef(new EditHistory<{ settings: VfxSettings; title: string; defaultMode: GalleryViewMode }>());
  const editState = useRef({ settings, title, defaultMode });
  const [canUndo, setCanUndo] = useState(false);
  const clearHistory = useCallback(() => { editHistory.current.clear(); setCanUndo(false); }, []);
  const recordEdit = useCallback((group: string) => {
    editHistory.current.record(editState.current, group); setCanUndo(true);
  }, []);
  const undoEdit = () => {
    if (saving) return;
    const previous = editHistory.current.undo();
    if (!previous) return;
    editState.current = previous;
    setSettings(previous.settings); setTitle(previous.title); setDefaultMode(previous.defaultMode);
    controllerRef.current?.updateSettings(previous.settings);
    setCanUndo(editHistory.current.canUndo); setHasChanges(true);
  };
  useEffect(() => {
    if (creator) void listDrafts().then(setSavedDrafts)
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
    const ctrl = createGalleryVfx(host, initialSettings, (nextHud) => {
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
      for (const df of decorFramesRef.current) URL.revokeObjectURL(df.url);
      decorFramesRef.current = [];
      if (soundRef.current) URL.revokeObjectURL(soundRef.current.url);
      soundRef.current = null;
    };
  }, []);

  const handleChangeSettings = useCallback((next: Partial<VfxSettings>) => {
    const prev = editState.current.settings;
    if (Object.entries(next).every(([key, value]) => JSON.stringify(prev[key as keyof VfxSettings]) === JSON.stringify(value))) return;
    recordEdit(`settings:${Object.keys(next).sort().join(',')}`);
    const merged = { ...prev, ...next };
    editState.current = { ...editState.current, settings: merged };
    setHasChanges(true);
    setSettings(merged);
    controllerRef.current?.updateSettings(next);
  }, [recordEdit]);

  const applySound = useCallback((next: { url: string; name: string } | null, owned = true) => {
    const old = soundRef.current;
    if (old && old.url !== next?.url && owned) URL.revokeObjectURL(old.url);
    soundRef.current = next; setSound(next);
    controllerRef.current?.setSoundtrack(next?.url ?? null);
  }, []);
  const handleAddSound = useCallback((file: File) => {
    const name = file.name || 'Sound';
    if (!(file.type.startsWith('audio/') || /\.(mp3|m4a|aac|wav|ogg|oga|opus)$/i.test(name))) { showToast('Choose a sound file (MP3, M4A, WAV or OGG).'); return; }
    if (file.size > 95 * 1024 * 1024) { showToast('That sound is larger than 95 MB. Choose a smaller file.'); return; }
    recordEdit('sound');
    applySound({ url: URL.createObjectURL(file), name: name.slice(0, 200) });
    setHasChanges(true);
    showToast('Sound added. It plays with the layers and follows Pause and Play.');
  }, [recordEdit, showToast, applySound]);

  /** One click: a framed picture or a borderless PNG goes straight onto the wall. */
  const handleAddDecorPicture = useCallback(async (file: File, kind: 'frame' | 'cutout') => {
    try {
      if (!file.type.startsWith('image/')) throw new Error('Choose a picture (PNG, JPG or WebP).');
      const frame = await fileToPhotoFrame(file);
      const images = [...decorFramesRef.current, frame];
      decorFramesRef.current = images; setDecorFrames(images);
      controllerRef.current?.setDecorImages(images);
      const decor = editState.current.settings.roomDecor;
      handleChangeSettings({ roomDecor: [...decor, newDecor(kind, decor, { image: images.length - 1 })] });
      showToast(kind === 'frame' ? 'Framed picture added to the room' : 'Picture added to the wall');
    } catch (error) { showToast(error instanceof Error ? error.message : 'Could not add that picture'); }
  }, [handleChangeSettings, showToast]);
  /** Several photos at once: each gets a frame in its own shape, and all framed pictures are hung as a photo wall. */
  const handleAddPhotoWall = useCallback(async (files: File[], layout: PhotoWallLayout, wall: RoomDecorWall) => {
    const pictures = files.filter((file) => file.type.startsWith('image/')).slice(0, 24);
    if (!pictures.length) { showToast('Choose pictures (PNG, JPG or WebP).'); return; }
    const added: PhotoFrame[] = [];
    // One at a time, so a phone never decodes many big photos at once.
    for (const file of pictures) {
      try { added.push(await fileToPhotoFrame(file)); } catch { /* a broken file is skipped; the rest still hang */ }
    }
    if (!added.length) { showToast('Could not open those pictures'); return; }
    const images = [...decorFramesRef.current, ...added];
    decorFramesRef.current = images; setDecorFrames(images);
    controllerRef.current?.setDecorImages(images);
    const decor = editState.current.settings.roomDecor;
    // New frames take the look of the frames already there, so the wall matches.
    const look = decor.find((d) => d.kind === 'frame');
    const start = images.length - added.length;
    const fresh = added.map((_, i) => newDecor('frame', decor, { image: start + i, wall,
      ...(look ? { frame: look.frame, frameWidth: look.frameWidth, mat: look.mat, depth: look.depth, color: look.color } : {}) }));
    const aspects = images.map((p) => p.image.naturalWidth / Math.max(1, p.image.naturalHeight));
    handleChangeSettings({ roomDecor: arrangePhotoWall([...decor, ...fresh], aspects, layout, wall) });
    const skipped = files.length - added.length;
    showToast(`${added.length} photo${added.length === 1 ? '' : 's'} hung on the wall${skipped ? ` (${skipped} skipped)` : ''}`);
  }, [handleChangeSettings, showToast]);
  // Creator: decoration can be dragged, pinched and turned right in the 3D view.
  useEffect(() => {
    if (!creator) return;
    const controller = controllerRef.current;
    controller?.setDecorEditing({
      onSelect: (index) => setDecorSelected(index),
      onChange: (index, patch) => {
        const decor = editState.current.settings.roomDecor;
        if (!decor[index]) return;
        handleChangeSettings({ roomDecor: decor.map((d, i) => (i === index ? { ...d, ...patch } : d)) });
      },
    });
    return () => controller?.setDecorEditing(null);
  }, [creator, handleChangeSettings]);
  // Opened from the projects page (or its own address): load that saved project once the 3D view exists.
  const openedProject = useRef(false);
  useEffect(() => {
    if (!creator || !openProject || openedProject.current) return;
    openedProject.current = true;
    setProjectSelection(openProject);
    void loadSaved(openProject);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, on open
  }, [creator, openProject]);
  // The viewer's light switch, also kept when a new experience opens.
  useEffect(() => { controllerRef.current?.setLightsOn(lightsOn); }, [lightsOn, opened, scanning]);
  // The item being edited is outlined in the 3D view, with a corner handle to resize it.
  useEffect(() => {
    if (creator) controllerRef.current?.setDecorSelected(decorSelected);
  }, [creator, decorSelected]);
  const handleAddDecor = useCallback((kind: Exclude<RoomDecorKind, 'frame' | 'cutout'>) => {
    const decor = editState.current.settings.roomDecor;
    handleChangeSettings({ roomDecor: [...decor, newDecor(kind, decor)] });
  }, [handleChangeSettings]);

  const removePlacement = useCallback((key: 'videoPlacements' | 'photoPlacements' | 'textPlacements', index?: number) => {
    clearHistory();
    setSettings((prev) => {
      const kind = key === 'videoPlacements' ? 'video' : key === 'photoPlacements' ? 'photo' : 'text';
      const patch = {
        [key]: index === undefined ? [] : prev[key].filter((_, i) => i !== index),
        layerOrder: removeFromOrder(prev.layerOrder, kind, index),
      };
      editState.current = { ...editState.current, settings: { ...prev, ...patch } };
      controllerRef.current?.updateSettings(patch);
      return { ...prev, ...patch };
    });
  }, []);

  const handleUploadArtwork = useCallback(
    async (file: File) => {
      try {
        await controllerRef.current?.loadArtworkImage(file);
        const image = await createImageBitmap(file);
        targetSource.current = { blob: file, aspect: image.height / image.width }; image.close();
        clearHistory();
        setHasTarget(true);
        setHasChanges(true);
        showToast(`Loaded artwork: ${file.name}`);
      } catch (e) {
        showToast(e instanceof Error ? e.message : 'Failed to load artwork');
      }
    },
    [showToast],
  );

  /** Videos waiting for the creator to choose their part (one sheet at a time). */
  const [pendingVideos, setPendingVideos] = useState<{ file: File; url: string }[]>([]);
  const handleAddVideos = useCallback((files: FileList | File[]) => {
    const list = Array.from(files).filter((f) => f.type.startsWith('video/'));
    if (!list.length) return;
    setPendingVideos((q) => [...q, ...list.map((file) => ({ file, url: URL.createObjectURL(file) }))]);
  }, []);

  const addVideoClips = useCallback(
    async (files: FileList | File[], parts: { url?: string; duration?: number }[] = []) => {
      const list = Array.from(files).filter((f) => f.type.startsWith('video/'));
      if (list.length === 0) return;
      const created: VideoClip[] = list.map((f, i) => ({
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        name: f.name,
        url: parts[i]?.url ?? URL.createObjectURL(f),
        duration: parts[i]?.duration || 12,
      }));
      const next = [...videoClipsRef.current, ...created];
      clearHistory();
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
      try {
        const created = await Promise.all(list.map(fileToPhotoFrame));
        clearHistory();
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

  /** The creator chose a part of a video: add it as a video layer (playing only that part), as frame layers, or both. */
  const confirmVideoPart = useCallback(async (choice: VideoPartChoice) => {
    const item = pendingVideos[0];
    if (!item) return;
    setPendingVideos((q) => q.slice(1));
    let urlUsed = false;
    try {
      if (choice.use !== 'frames') {
        const index = videoClipsRef.current.length;
        await addVideoClips([item.file], [{ url: item.url, duration: choice.duration }]);
        urlUsed = true;
        if (choice.start > 0 || choice.end > 0) {
          const current = editState.current.settings.videoPlacements;
          const values = Array.from({ length: index + 1 }, (_, i) => ({ ...(current[i] ?? DEFAULT_MEDIA_PLACEMENT) }));
          values[index] = { ...values[index]!, start: choice.start, end: choice.end };
          handleChangeSettings({ videoPlacements: values });
        }
      }
      if (choice.use !== 'video') {
        showToast('Splitting the video into frames…');
        const times = frameTimes(choice.start, choice.end || choice.duration, choice.frames);
        const frames = await extractFrames(item.url, item.file.name, times);
        await handleAddPhotos(frames);
        showToast(`Added ${frames.length} frame layer${frames.length > 1 ? 's' : ''} from the video`);
      }
    } catch (e) {
      showToast(e instanceof Error ? e.message : 'This video could not be added.');
    } finally {
      if (!urlUsed) URL.revokeObjectURL(item.url);
    }
  }, [pendingVideos, addVideoClips, handleAddPhotos, handleChangeSettings, showToast]);

  const cancelVideoPart = useCallback(() => {
    setPendingVideos((q) => { if (q[0]) URL.revokeObjectURL(q[0].url); return q.slice(1); });
  }, []);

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

  // Replace one layer's file in place: its position, size, order and visibility stay as they were.
  const handleReplacePhoto = useCallback(async (id: string, file: File) => {
    if (!file.type.startsWith('image/')) { showToast('Choose a picture file.'); return; }
    try {
      const fresh = await fileToPhotoFrame(file);
      clearHistory();
      setHasChanges(true);
      setPhotoFrames((prev) => {
        const old = prev.find((p) => p.id === id);
        if (!old) { URL.revokeObjectURL(fresh.url); return prev; }
        URL.revokeObjectURL(old.url);
        const next = prev.map((p) => (p.id === id ? fresh : p));
        photoFramesRef.current = next;
        controllerRef.current?.setPhotoFrames(next);
        return next;
      });
      showToast('Picture replaced');
    } catch (e) {
      showToast(e instanceof Error ? e.message : 'Could not load that picture');
    }
  }, [showToast]);

  const handleReplaceVideo = useCallback(async (id: string, file: File) => {
    if (!file.type.startsWith('video/')) { showToast('Choose a video file.'); return; }
    const old = videoClipsRef.current.find((v) => v.id === id);
    if (!old) return;
    const fresh: VideoClip = { id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, name: file.name, url: URL.createObjectURL(file), duration: 12 };
    const next = videoClipsRef.current.map((v) => (v.id === id ? fresh : v));
    clearHistory();
    videoClipsRef.current = next;
    setVideoClips(next);
    setHasChanges(true);
    try {
      await controllerRef.current?.setVideoClips(next);
      URL.revokeObjectURL(old.url);
      showToast('Video replaced');
    } catch (e) {
      showToast(e instanceof Error ? e.message : 'Could not load that video');
    }
  }, [showToast]);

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

  const applyTexts = useCallback((next: TextLayer[]) => {
    textLayersRef.current = next;
    setTextLayers(next);
    controllerRef.current?.setTexts(next);
  }, []);

  const handleAddText = useCallback((text: GalleryText) => {
    if (textLayersRef.current.length >= 8) { showToast('Use up to eight text layers. Remove one before adding more.'); return; }
    clearHistory(); setHasChanges(true);
    applyTexts([...textLayersRef.current, { ...text, id: `text-${Date.now()}-${Math.random().toString(36).slice(2, 8)}` }]);
    showToast('Added a text layer');
  }, [applyTexts, showToast]);

  const handleRemoveText = useCallback((id: string) => {
    removePlacement('textPlacements', textLayersRef.current.findIndex((t) => t.id === id));
    setHasChanges(true);
    applyTexts(textLayersRef.current.filter((t) => t.id !== id));
  }, [applyTexts, removePlacement]);

  const handleClearLayers = useCallback(() => {
    if (!window.confirm('Remove every video, picture and text layer? Your picture stays.')) return;
    handleClearVideos(); handleClearPhotos();
    removePlacement('textPlacements'); applyTexts([]);
  }, [applyTexts, handleClearPhotos, handleClearVideos, removePlacement]);

  const handleDrop = useCallback(
    async (e: React.DragEvent<HTMLDivElement>) => {
      e.preventDefault();
      setDraggingFile(false);
      if (!creator || saving) return;
      const files = Array.from(e.dataTransfer.files);
      if (files.length === 0) return;

      // Any mix works: the first picture becomes the target if there is none yet; the rest become layers.
      const videos = files.filter((f) => f.type.startsWith('video/'));
      const images = files.filter((f) => f.type.startsWith('image/'));
      if (!hasTarget && images[0]) await handleUploadArtwork(images.shift()!);
      if (videos.length > 0) await handleAddVideos(videos);
      if (images.length > 0) await handleAddPhotos(images);
    },
    [creator, saving, hasTarget, handleAddPhotos, handleAddVideos, handleUploadArtwork],
  );

  /**
   * The slow part of opening an experience: every video, picture and sound loaded, shaders compiled and
   * the phone's speed measured (warmUp). Runs while the scan card says "Preparing", so Experience it only
   * turns on when nothing is left to load. The experience waits paused until it is opened.
   */
  const loadedRef = useRef<PreparedGalleryExperience | null>(null);
  const loadExperience = useCallback(async (ready: PreparedGalleryExperience) => {
    const controller = controllerRef.current;
    if (!controller) throw new Error('The gallery is not ready. Please try again.');
    // Projects saved before a setting existed get its default (e.g. no room decoration yet).
    const stored = ready.poster.gallery?.settings;
    const nextSettings: VfxSettings = stored ? { ...DEFAULT_VFX_SETTINGS, ...stored, roomDecor: stored.roomDecor ?? [] } : DEFAULT_VFX_SETTINGS;
    controller.updateSettings(nextSettings); setSettings(nextSettings);
    clearHistory();
    editState.current = { settings: nextSettings, title: ready.poster.title, defaultMode: ready.poster.gallery?.defaultMode ?? 'camera' };
    // Every saved layer plays together, whatever mix the creator chose.
    await controller.setVideoClips(ready.clips);
    controller.setPhotoFrames(ready.photos);
    const texts = ready.texts.map((t, i) => ({ ...t, id: `text-${ready.poster.id}-${i}` }));
    controller.setTexts(texts);
    controller.setDecorImages(ready.decor);
    controller.setPictureDepth(ready.depthMap ?? null);
    const savedSound = ready.audio?.[0];
    applySound(savedSound ? { url: savedSound.url, name: savedSound.name } : null);
    await controller.loadArtworkFromUrl(ready.image);
    await controller.warmUp({ measure: true });
    for (const clip of videoClipsRef.current) URL.revokeObjectURL(clip.url);
    for (const photo of photoFramesRef.current) URL.revokeObjectURL(photo.url);
    for (const picture of decorFramesRef.current) URL.revokeObjectURL(picture.url);
    decorFramesRef.current = ready.decor; setDecorFrames(ready.decor);
    videoClipsRef.current = ready.clips; photoFramesRef.current = ready.photos;
    experienceRef.current?.release(); experienceRef.current = ready;
    loadedRef.current = ready;
    controller.setPlaying(false);
  }, [applySound]);

  const handleExperience = useCallback(async (ready: PreparedGalleryExperience) => {
    const controller = controllerRef.current;
    if (!controller) throw new Error('The gallery is not ready. Please try again.');
    // Already loaded while the scan card prepared it (the card passes the same poster): open at once.
    if (loadedRef.current?.poster !== ready.poster) await loadExperience(ready);
    ready = loadedRef.current ?? ready;
    loadedRef.current = null;
    const texts = ready.texts.map((t, i) => ({ ...t, id: `text-${ready.poster.id}-${i}` }));
    // From the very first frame, playing.
    controller.replay();
    // Viewers only: one anonymous view for a published project (the creator's own previews never count).
    // Only published (online) projects are counted: their media comes from /api/media/.
    if (!creator && /\/api\/media\//.test(ready.poster.image)) recordView(ready.poster.id);
    setTracking(ready.tracking ?? null);
    setVideoClips(ready.clips); setPhotoFrames(ready.photos);
    textLayersRef.current = texts; setTextLayers(texts);
    setTitle(ready.poster.title);
    setHasTarget(true);
    setDefaultMode(ready.poster.gallery?.defaultMode ?? 'camera');
    if (creator) {
      const draft = await getDraft(ready.poster.id).catch(() => undefined);
      setSavedId(draft?.poster.gallery ? draft.id : undefined);
      setProjectSelection(draft?.poster.gallery ? draft.id : '');
      const response = await fetch(ready.image);
      if (!response.ok) throw new Error('Could not retain the target image. Please reopen the project.');
      targetSource.current = { blob: await response.blob(), aspect: ready.poster.aspect };
    }
    await view.choose(ready.poster.gallery?.defaultMode ?? 'camera');
    setHasChanges(false);
    showToast(`Experience: ${ready.poster.title}`);
  }, [creator, showToast, view.choose, applySound]);

  const finalize = async () => {
    const controller = controllerRef.current;
    if (!controller || saving) return;
    setSaving(true); setSaveMessage('Checking and saving media…');
    try {
      if (controller.getMediaMode() === 'demo') throw new Error('Add at least one layer first: a video, a picture or some text. The preview reel is preview-only.');
      if (!hasTarget) throw new Error('Upload your target image first. This is the picture viewers will scan.');
      await controller.warmUp();
      const draft = await finalizeGallery({
        id: savedId, title, artwork: targetSource.current?.blob ?? await controller.exportArtwork(),
        aspect: targetSource.current?.aspect, settings: { ...settings },
        defaultMode,
        clips: [...videoClipsRef.current], photos: [...photoFramesRef.current],
        texts: textLayersRef.current.map(({ text, style, color, reveal }) => ({ text, style, color, reveal: reveal ?? 'write' })),
        decor: [...decorFramesRef.current],
        audio: soundRef.current ? [{ ...soundRef.current }] : [],
        // Automated test browsers skip the model download; everyone else gets real depth.
        measureDepth: !navigator.webdriver,
      }, (p) => setSaveMessage(`Preparing scan picture… ${Math.round(p)}%`));
      setSavedId(draft.id); setScanPicture(URL.createObjectURL(draft.files[draft.poster.image]!));
      // The project now has its own address (without reloading), so a refresh or a bookmark reopens it.
      if (location.hash !== `#/editor/project/${draft.id}`) history.replaceState(history.state, '', `#/editor/project/${draft.id}`);
      // The depth measured while saving shapes the particles right away.
      const depthFile = draft.poster.gallery?.depthMap?.[0] ? draft.files[draft.poster.gallery.depthMap[0].src] : undefined;
      if (depthUrlRef.current) URL.revokeObjectURL(depthUrlRef.current);
      depthUrlRef.current = depthFile ? URL.createObjectURL(depthFile) : null;
      controllerRef.current?.setPictureDepth(depthUrlRef.current);
      setProjectSelection(draft.id);
      setSavedDrafts((prev) => [...prev.filter((d) => d.id !== draft.id), draft]);
      setHasChanges(false); setSaveMessage('Finalized on this device. Use Publish online to make it available on other devices.');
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
      if (!draft.poster.gallery) throw new Error('This is an older studio project. Create a new gallery project with its original image and video, or delete it below.');
      pack = draftsToManifest([draft]);
      if (!pack) throw new Error('This experience has missing media. Open Creator to fix it.');
      ready = await prepareGalleryExperience(pack.manifest.posters[0]!, timeoutSignal(90000));
      await handleExperience(ready); ready = null;
      targetSource.current = { blob: draft.files[draft.poster.image]!, aspect: draft.poster.aspect };
      setSaveMessage('Loaded finalized experience. Edit and finalize again to update it.');
      setScanPicture(URL.createObjectURL(draft.files[draft.poster.image]!));
    } catch (error) {
      ready?.release();
      const text = error instanceof Error ? error.message : 'Could not load.';
      setSaveMessage(text); showToast(text);
    }
    finally { pack?.release(); setSaving(false); }
  };
  const openScanner = () => { if (!saving) { view.stop(); setScanning(true); } };
  // Viewer corner buttons: scan starts the camera straight away; upload matches the chosen picture.
  const scanAnother = () => { if (!saving && !scanning) { setMatchFile(undefined); setAutoCamera(true); openScanner(); } };
  const uploadAnother = (file: File) => { if (!saving && !scanning) { setAutoCamera(false); setMatchFile(file); openScanner(); } };
  const removeProject = async () => {
    if (!projectSelection || saving) return;
    const draft = savedDrafts.find((d) => d.id === projectSelection);
    if (!draft || !window.confirm(`Delete "${draft.poster.title}" and its media from this browser? This cannot be undone. Published copies are not removed.`)) return;
    setSaving(true);
    try {
      await deleteDraft(draft.id);
      setSavedDrafts((prev) => prev.filter((d) => d.id !== draft.id));
      setProjectSelection('');
      if (savedId === draft.id) { location.hash = '#/editor'; return; }
      setSaveMessage('Project deleted from this browser.');
    } catch (error) { setSaveMessage(error instanceof Error ? error.message : 'Could not delete project.'); }
    finally { setSaving(false); }
  };
  const exportProjects = async () => {
    setSaving(true);
    try {
      const blob = await buildContentPack(await listDrafts());
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a'); link.href = url; link.download = 'arx-content-pack.zip'; link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 30000);
      setSaveMessage('Content pack downloaded. Publishing to the live website is a separate step.');
    } catch (error) { setSaveMessage(error instanceof Error ? error.message : 'Could not export projects.'); }
    finally { setSaving(false); }
  };

  return (
    <div
      className={`lpv-root${creator ? ' lpv-creator-workspace' : ''}${idle ? ' lpv-idle' : ''}`}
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
      <div ref={hostRef} className="lpv-canvas-host" style={!opened || (creator && !hasTarget) ? { visibility: 'hidden' } : undefined} />
      {creator && !hasTarget && <div className="lpv-empty-stage"><h1>Start with your picture</h1><p>Upload the picture people will scan, then add videos, photos or text.</p></div>}
      {!scanning && opened && <GalleryModeSwitch mode={view.mode} busy={view.busy} notice={settings.display === 'object' ? view.notice.replace('Hand view', 'Hand view · no room') : view.notice}
        onChange={(mode) => { setPreviewRevision((p) => p + 1); void view.choose(mode); }} />}

      {draggingFile && (
        <div className="lpv-drop-overlay">
          Drop pictures or videos. The first picture becomes your scan picture if you have none yet.
        </div>
      )}

      {toast && <div className="lpv-toast">{toast}</div>}

      {creator && pendingVideos[0] && <VideoPartSheet key={pendingVideos[0].url} file={pendingVideos[0].file} url={pendingVideos[0].url}
        remaining={12} onCancel={cancelVideoPart} onConfirm={(choice) => { void confirmVideoPart(choice); }} />}

      {scanning && (
        <CameraScanOverlay
          allowUpload
          initialFile={matchFile}
          autoCamera={autoCamera}
          onPrepareScene={async (ready) => {
            // Everything loads now, behind "Preparing": Experience it turns on only when the experience is
            // fully loaded and measured, so it plays smoothly from its first frame.
            await loadExperience(ready);
            return true;
          }}
          onExperience={async (ready) => { await handleExperience(ready); openedRef.current = true; setOpened(true); }}
          onClose={() => {
            setScanning(false); setMatchFile(undefined); setAutoCamera(false);
            const loaded = loadedRef.current;
            // Closed after a picture was prepared but not opened: if an experience was already showing, open the
            // newly scanned one (the old one is gone); with nothing open yet, go home as before.
            if (loaded && openedRef.current) { void handleExperience(loaded).catch((e: unknown) => showToast(e instanceof Error ? e.message : 'Could not open.')); return; }
            if (loaded) { loadedRef.current = null; controllerRef.current?.setPlaying(false); }
            if (!creator && (!experienceRef.current || !openedRef.current)) onHome?.();
          }}
        />
      )}

      {opened && <TimelineHud
        creator={creator}
        hud={hud}
        onTogglePlay={() => {
          // Read the engine's own state (the HUD copy can be 100 ms old) and show the new state at once,
          // so the button never flips back and forth between ticks.
          const controller = controllerRef.current;
          if (!controller) return;
          const next = !controller.isPlaying();
          controller.setPlaying(next);
          setHud((h) => ({ ...h, playing: next, holding: false }));
        }}
        onSeek={(p) => controllerRef.current?.seek(p)}
        onReplay={() => { controllerRef.current?.replay(); setHud((h) => ({ ...h, playing: true, holding: false, progress: 0 })); }}
        onReturnPaint={() => controllerRef.current?.triggerReturnPaint()}
        onExtractPaint={() => controllerRef.current?.triggerExtractPaint()}
        onOpenScanner={creator ? openScanner : scanAnother}
        onUploadPicture={creator ? undefined : uploadAnother}
        onHome={onHome}
        lightsOn={lightsOn}
        onToggleLights={!creator && view.mode === 'hand' && settings.display !== 'object' ? () => setLightsOn((on) => !on) : undefined}
      />}

      {creator && <VfxDirectorPanel
        onProjects={() => {
          if (hasChanges && !window.confirm('Go to all projects? Unfinalized changes in this project will be lost.')) return;
          location.hash = '#/editor';
        }}
        busy={saving}
        canUndo={canUndo}
        onUndo={undoEdit}
        previewRevision={previewRevision}
        onViewMessage={() => {
          handleChangeSettings({ cinematicCamera: false });
          controllerRef.current?.focusWallMessage();
        }}
        settings={settings}
        hasTarget={hasTarget}
        photoFrames={photoFrames}
        videoClips={videoClips}
        textLayers={textLayers}
        onChangeSettings={handleChangeSettings}
        onUploadArtwork={handleUploadArtwork}
        onAddVideos={handleAddVideos}
        onRemoveVideo={handleRemoveVideo}
        onAddPhotos={handleAddPhotos}
        onRemovePhoto={handleRemovePhoto}
        onReplacePhoto={(id, file) => { void handleReplacePhoto(id, file); }}
        onReplaceVideo={(id, file) => { void handleReplaceVideo(id, file); }}
        onAddText={handleAddText}
        onRemoveText={handleRemoveText}
        onClearLayers={handleClearLayers}
        onAddDecorPicture={(file, kind) => { void handleAddDecorPicture(file, kind); }}
        onAddDecor={handleAddDecor}
        onAddPhotoWall={(files, layout, wall) => { void handleAddPhotoWall(files, layout, wall); }}
        decorPictures={decorFrames}
        decorSelected={decorSelected}
        onSelectDecor={setDecorSelected}
      >
        <section className="lpv-sec lpv-finalize" aria-label="Finalize experience">
          <h4><span className="lpv-step-no">4</span> Save</h4>
          <label>Title<input aria-label="Experience title" value={title} maxLength={120} disabled={saving}
            onChange={(event) => {
              recordEdit('title'); editState.current = { ...editState.current, title: event.target.value };
              setTitle(event.target.value); setHasChanges(true);
            }} /></label>
          <div className="lpv-field-label">Your sound</div>
          <input ref={soundInputRef} aria-label="Add your sound" type="file" accept="audio/*,.mp3,.m4a,.aac,.wav,.ogg,.opus" hidden
            onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) handleAddSound(f); }} />
          {sound ? <div className="lpv-sound-row">
            <span className="lpv-sound-name" title={sound.name}>♪ {sound.name}</span>
            <button type="button" className="lpv-chip" disabled={saving} onClick={() => soundInputRef.current?.click()}>Change</button>
            <button type="button" className="lpv-chip" aria-label="Remove sound" disabled={saving}
              onClick={() => { recordEdit('sound'); applySound(null); setHasChanges(true); }}>×</button>
          </div> : <button type="button" className="lpv-btn-wide" disabled={saving} onClick={() => soundInputRef.current?.click()}>Add music or sound</button>}
          {sound && <SliderField label="Sound volume" value={settings.soundVolume ?? 0.8} min={0} max={1} step={0.01}
            onChange={(v) => handleChangeSettings({ soundVolume: v })} />}
          <small className="lpv-hint">Plays with the layers, pauses with Pause, starts again on Replay.</small>
          <label>Start viewers in<select aria-label="Default view mode" value={defaultMode} disabled={saving}
            onChange={(event) => {
              recordEdit('defaultMode'); const mode = event.target.value as GalleryViewMode;
              editState.current = { ...editState.current, defaultMode: mode }; setDefaultMode(mode); setHasChanges(true);
            }}>
            <option value="camera">Camera · real surroundings</option><option value="hand">Hand · 3D room</option>
          </select></label>
          <button type="button" className="lpv-btn-wide primary" disabled={saving} onClick={() => { void finalize(); }}>
            {saving ? 'Preparing…' : 'Finalize experience'}
          </button>
          <small role="status">{hasChanges ? 'Unfinalized changes. ' : ''}{saveMessage}</small>
          {scanPicture && <a className="lpv-editor-link" href={scanPicture} target="_blank" rel="noreferrer">Open scan picture</a>}
          <button type="button" className="lpv-btn-wide" disabled={saving} onClick={openScanner}>Test saved picture</button>
          <CloudPublishing draft={!hasChanges ? savedDrafts.find((d) => d.id === savedId) : undefined} disabled={saving} onBusy={setSaving} />
          <details className="lpv-fold lpv-my-projects">
            <summary>My projects{savedDrafts.length ? ` · ${savedDrafts.length}` : ''}</summary>
            {!!savedDrafts.length && <label>Saved projects<select aria-label="Reopen saved gallery" value={projectSelection} disabled={saving}
              onChange={(event) => { setProjectSelection(event.target.value); void loadSaved(event.target.value); }}>
              <option value="">Choose an experience</option>
              {savedDrafts.map((draft) => <option key={draft.id} value={draft.id}>{draft.poster.title}</option>)}
            </select></label>}
            <button type="button" className="lpv-btn-wide lpv-delete-project" disabled={saving || !projectSelection} onClick={() => { void removeProject(); }}>Delete project</button>
            <small>{projectSelection ? 'Deletes the selected saved project from this browser only. Confirmation required; deletion cannot be undone.' : 'Choose a saved project above to delete it. Finalize a new project to save it first.'}</small>
            <button type="button" className="lpv-btn-wide" disabled={saving} onClick={() => {
              if ((!hasTarget && !videoClips.length && !photoFrames.length && !textLayers.length) || window.confirm('Start a new project? Unfinalized changes will be lost. Saved projects stay in this browser.')) onNew?.();
            }}>New project</button>
            <button type="button" className="lpv-btn-wide" disabled={saving || !savedDrafts.length} onClick={() => { void exportProjects(); }}>Download content pack</button>
          </details>
        </section>
      </VfxDirectorPanel>}
    </div>
  );
}
