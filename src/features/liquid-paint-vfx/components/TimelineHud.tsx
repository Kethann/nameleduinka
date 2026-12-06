import { useRef } from 'react';
import type { VfxHudState } from '../types';
import { Icon } from './Icon';

interface TimelineHudProps {
  creator: boolean;
  hud: VfxHudState;
  onTogglePlay: () => void;
  onSeek: (progress: number) => void;
  onReturnPaint: () => void;
  onExtractPaint: () => void;
  onOpenScanner: () => void;
  /** Viewer: open another experience from a picture on the phone (it is matched like a scan). */
  onUploadPicture?: (file: File) => void;
  onReplay: () => void;
  onHome?: () => void;
  /** Viewer, Hand view: the bulb beside Play turns the room lights on (no dimming) or back. */
  lightsOn?: boolean;
  onToggleLights?: () => void;
}

export function TimelineHud({
  creator,
  hud,
  onTogglePlay,
  onSeek,
  onReturnPaint,
  onExtractPaint,
  onOpenScanner,
  onUploadPicture,
  onReplay,
  onHome,
  lightsOn = false,
  onToggleLights,
}: TimelineHudProps) {
  const uploadInput = useRef<HTMLInputElement>(null);
  const isSettled = hud.progress >= 0.96 || hud.progress <= 0.06;
  const pct = Math.round(hud.progress * 100);

  if (!creator) return (
    <>
      <nav className="lpv-viewer-nav" aria-label="Viewer">
        <button type="button" className="lpv-glass-btn lpv-glass-home" onClick={onHome}><Icon name="home" size={16} />Home</button>
      </nav>
      {/* Small see-through buttons in the corner: scan or upload another picture without leaving the experience. */}
      <div className="lpv-viewer-quick" role="group" aria-label="Another picture">
        <button type="button" className="lpv-glass-btn" aria-label="Scan another picture" title="Scan another picture" onClick={onOpenScanner}>
          <Icon name="scan" size={18} />
        </button>
        {onUploadPicture && <>
          <button type="button" className="lpv-glass-btn" aria-label="Upload another picture" title="Upload another picture"
            onClick={() => uploadInput.current?.click()}><Icon name="upload" size={18} /></button>
          <input ref={uploadInput} type="file" accept="image/*" hidden aria-label="Another picture to experience"
            onChange={(event) => { const file = event.target.files?.[0]; event.target.value = ''; if (file) onUploadPicture(file); }} />
        </>}
      </div>
      <div className="lpv-viewer-playback" role="region" aria-label="Experience playback">
        <button type="button" className="lpv-btn-sm lpv-play-toggle" onClick={onTogglePlay} aria-pressed={!(hud.playing && !hud.holding)}>
          <Icon name={hud.playing && !hud.holding ? 'pause' : 'play'} size={16} />{hud.playing && !hud.holding ? 'Pause' : 'Play'}
        </button>
        <button type="button" className="lpv-btn-sm" onClick={onReplay}><Icon name="replay" size={16} />Replay</button>
        {onToggleLights && <button type="button" className={`lpv-btn-sm lpv-light-toggle${lightsOn ? ' is-on' : ''}`} onClick={onToggleLights}
          aria-pressed={lightsOn} aria-label={lightsOn ? 'Lights off' : 'Lights on'} title={lightsOn ? 'Dim the room again' : 'Turn the room lights on'}>
          <Icon name="bulb" size={16} />
        </button>}
      </div>
    </>
  );

  return (
    <>
      {/* Bottom Playback Bar */}
      <div className="lpv-playback-bar" role="region" aria-label="Timeline Playback">
        <button
          type="button"
          className="lpv-btn-icon"
          onClick={onTogglePlay}
          aria-label={hud.playing && !hud.holding ? 'Pause timeline' : 'Play timeline'}
        >
          <Icon name={hud.playing && !hud.holding ? 'pause' : 'play'} size={18} />
        </button>

        {isSettled ? (
          <button type="button" className="lpv-btn-action" onClick={onExtractPaint}>
            <Icon name="sparkle" size={16} /> Extract Paint
          </button>
        ) : (
          <button
            type="button"
            className={`lpv-btn-action ${hud.holding ? 'pulsing' : ''}`}
            onClick={onReturnPaint}
          >
            <Icon name="rewind" size={15} /> Return Paint
          </button>
        )}

        <div className="lpv-scrubber-wrap">
          <input
            type="range"
            min={0}
            max={1000}
            value={Math.round(hud.progress * 1000)}
            onChange={(e) => onSeek(Number(e.target.value) / 1000)}
            aria-label="Timeline scrubber"
            className="lpv-scrubber"
          />
          <div className="lpv-ticks" aria-hidden="true">
            <span style={{ left: '7%' }} />
            <span style={{ left: '42%' }} />
            <span style={{ left: '56%' }} />
            <span style={{ left: '90%' }} />
          </div>
        </div>

        <span className="lpv-pct">{pct}%</span>
      </div>
    </>
  );
}
