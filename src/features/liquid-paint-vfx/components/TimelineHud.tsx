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
  onReplay: () => void;
  onHome?: () => void;
}

export function TimelineHud({
  creator,
  hud,
  onTogglePlay,
  onSeek,
  onReturnPaint,
  onExtractPaint,
  onOpenScanner,
  onReplay,
  onHome,
}: TimelineHudProps) {
  const isSettled = hud.progress >= 0.96 || hud.progress <= 0.06;
  const pct = Math.round(hud.progress * 100);

  if (!creator) return (
    <>
      <nav className="lpv-viewer-nav" aria-label="Viewer">
        <button type="button" className="lpv-btn-sm" onClick={onHome}>Home</button>
        <button type="button" className="lpv-btn-action" onClick={onOpenScanner}>Scan picture</button>
      </nav>
      <div className="lpv-viewer-playback" role="region" aria-label="Experience playback">
        <button type="button" className="lpv-btn-sm" onClick={onTogglePlay}>
          {hud.playing && !hud.holding ? 'Pause' : 'Play'}
        </button>
        <button type="button" className="lpv-btn-sm" onClick={onReplay}>Replay</button>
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
          {hud.playing && !hud.holding ? '❚❚' : '▶'}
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
            ↺ Return Paint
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
