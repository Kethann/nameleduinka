import { useEffect, useRef, useState } from 'react';
import { ImageTracker } from '../../../ar/ImageTracker';
import { draftsToManifest, listDrafts } from '../../../content/drafts';
import { loadPublished, type LoadedContent } from '../../../content/loader';
import type { Poster } from '../../../content/schema';
import { describeCameraError, openBackCamera, stopStream } from '../../../lib/device';

interface CameraScanOverlayProps {
  onMatchedPoster: (poster: Poster) => void;
  onUploadArtwork: (file: File) => void;
  onClose: () => void;
}

export function CameraScanOverlay({ onMatchedPoster, onUploadArtwork, onClose }: CameraScanOverlayProps) {
  const videoHostRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [status, setStatus] = useState<'loading' | 'scanning' | 'matched' | 'error'>('loading');
  const [message, setMessage] = useState('Loading poster database…');
  const [posters, setPosters] = useState<Poster[]>([]);

  useEffect(() => {
    let cancelled = false;
    let stream: MediaStream | null = null;
    let tracker: ImageTracker | null = null;
    let content: LoadedContent | null = null;

    (async () => {
      try {
        try {
          content = await loadPublished();
        } catch {
          const draftContent = draftsToManifest(await listDrafts());
          if (!draftContent) throw new Error('No posters in database yet.');
          content = draftContent;
        }
        if (cancelled) {
          content.release?.();
          return;
        }
        setPosters(content.manifest.posters);

        setMessage('Opening camera to scan physical image…');
        const video = document.createElement('video');
        video.className = 'lpv-scan-video';
        stream = await openBackCamera(video);
        if (cancelled) {
          stopStream(stream);
          return;
        }

        const host = videoHostRef.current;
        if (host) {
          host.innerHTML = '';
          host.appendChild(video);
        }

        setStatus('scanning');
        setMessage('Point camera at a printed poster or photo…');

        tracker = new ImageTracker(
          content.targets,
          (idx) => {
            if (cancelled || idx < 0) return;
            const matched = content?.manifest.posters[idx];
            if (!matched) return;
            cancelled = true;
            setStatus('matched');
            setMessage(`Matched: ${matched.title}`);
            tracker?.stop();
            if (stream) stopStream(stream);
            content?.release?.();
            onMatchedPoster(matched);
          },
          { warmupTolerance: 3, missTolerance: 4 },
        );
        await tracker.start(video);
      } catch (err) {
        if (cancelled) return;
        setStatus('error');
        setMessage(describeCameraError(err));
      }
    })();

    return () => {
      cancelled = true;
      tracker?.stop();
      if (stream) stopStream(stream);
      content?.release?.();
    };
  }, [onMatchedPoster]);

  return (
    <div className="lpv-scan-backdrop" role="dialog" aria-modal="true" aria-label="Scan Physical Image">
      <div className="lpv-scan-card">
        <div className="lpv-scan-head">
          <h3>Scan or Upload Picture</h3>
          <div style={{ display: 'flex', gap: 6 }}>
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              hidden
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) {
                  onUploadArtwork(f);
                  onClose();
                }
                e.target.value = '';
              }}
            />
            <button type="button" className="lpv-btn-sm" onClick={() => fileInputRef.current?.click()}>
              Upload Picture
            </button>
            <button type="button" className="lpv-btn-sm" onClick={onClose}>
              Close
            </button>
          </div>
        </div>

        <div ref={videoHostRef} className="lpv-scan-viewport">
          {status !== 'scanning' && <div className="lpv-scan-placeholder">{message}</div>}
          <div className="lpv-scan-reticle" aria-hidden="true" />
        </div>

        <p className="lpv-scan-status">{message}</p>

        {posters.length > 0 && (
          <div className="lpv-scan-db">
            <span className="lpv-field-label">Or select a DB poster to simulate scan match:</span>
            <div className="lpv-chip-row">
              {posters.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  className="lpv-chip"
                  onClick={() => onMatchedPoster(p)}
                >
                  {p.title}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
