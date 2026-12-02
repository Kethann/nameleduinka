import { useCallback, useEffect, useRef, useState } from 'react';
import type { Poster } from '../../content/schema';
import { CameraScanOverlay } from './components/CameraScanOverlay';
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

export function LiquidPaintVfx() {
  const hostRef = useRef<HTMLDivElement>(null);
  const controllerRef = useRef<GalleryVfxController | null>(null);
  const photoFramesRef = useRef<PhotoFrame[]>([]);
  const videoClipsRef = useRef<VideoClip[]>([]);

  const [settings, setSettings] = useState<VfxSettings>(DEFAULT_VFX_SETTINGS);
  const [hud, setHud] = useState<VfxHudState>(INITIAL_HUD);
  const [photoFrames, setPhotoFrames] = useState<PhotoFrame[]>([]);
  const [videoClips, setVideoClips] = useState<VideoClip[]>([]);
  const [toast, setToast] = useState<string | null>(null);
  const [draggingFile, setDraggingFile] = useState(false);
  const [scanning, setScanning] = useState(false);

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
    setSettings((prev) => {
      const merged = { ...prev, ...next };
      controllerRef.current?.updateSettings(next);
      return merged;
    });
  }, []);

  const handleUploadArtwork = useCallback(
    async (file: File) => {
      try {
        await controllerRef.current?.loadArtworkImage(file);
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
      const created: VideoClip[] = list.map((f) => ({
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        name: f.name,
        url: URL.createObjectURL(f),
        duration: 12,
      }));
      const next = [...videoClipsRef.current, ...created];
      videoClipsRef.current = next;
      setVideoClips(next);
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
    const target = videoClipsRef.current.find((v) => v.id === id);
    if (target) URL.revokeObjectURL(target.url);
    const next = videoClipsRef.current.filter((v) => v.id !== id);
    videoClipsRef.current = next;
    setVideoClips(next);
    void controllerRef.current?.setVideoClips(next);
  }, []);

  const handleClearVideos = useCallback(() => {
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
    [handleAddPhotos, handleAddVideos, handleUploadArtwork],
  );

  const handleMatchedPoster = useCallback(
    async (poster: Poster) => {
      setScanning(false);
      try {
        await controllerRef.current?.loadArtworkFromUrl(poster.image);
        showToast(`Matched DB poster: ${poster.title}`);
      } catch (e) {
        showToast(e instanceof Error ? e.message : 'Failed to load matched poster');
      }
    },
    [showToast],
  );

  return (
    <div
      className="lpv-root"
      onDragOver={(e) => {
        e.preventDefault();
        setDraggingFile(true);
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setDraggingFile(false);
      }}
      onDrop={handleDrop}
    >
      <div ref={hostRef} className="lpv-canvas-host" />

      {draggingFile && (
        <div className="lpv-drop-overlay">
          Drop 1 image for painting, multiple images for depth layers, or a video
        </div>
      )}

      {toast && <div className="lpv-toast">{toast}</div>}

      {scanning && (
        <CameraScanOverlay
          onMatchedPoster={handleMatchedPoster}
          onUploadArtwork={handleUploadArtwork}
          onClose={() => setScanning(false)}
        />
      )}

      <TimelineHud
        hud={hud}
        onCopyHex={handleCopyHex}
        onTogglePlay={() => controllerRef.current?.setPlaying(!(hud.playing && !hud.holding))}
        onSeek={(p) => controllerRef.current?.seek(p)}
        onReturnPaint={() => controllerRef.current?.triggerReturnPaint()}
        onExtractPaint={() => controllerRef.current?.triggerExtractPaint()}
        onOpenScanner={() => setScanning(true)}
      />

      <VfxDirectorPanel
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
        onUseDemoReel={() => controllerRef.current?.useDemoReel()}
        onReturnPaint={() => controllerRef.current?.triggerReturnPaint()}
        onExtractPaint={() => controllerRef.current?.triggerExtractPaint()}
        onOpenScanner={() => setScanning(true)}
      />
    </div>
  );
}
