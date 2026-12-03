import type { VfxHudState } from '../types';

const LAYER_NAMES = [
  '0 · Background Wash',
  '1 · Base Form / Skin',
  '2 · Hair & Shadows',
  '3 · Eyes & Details',
];

interface TimelineHudProps {
  creator: boolean;
  hud: VfxHudState;
  onCopyHex: (hex: string) => void;
  onTogglePlay: () => void;
  onSeek: (progress: number) => void;
  onReturnPaint: () => void;
  onExtractPaint: () => void;
  onOpenScanner: () => void;
  onHome?: () => void;
}

export function TimelineHud({
  creator,
  hud,
  onCopyHex,
  onTogglePlay,
  onSeek,
  onReturnPaint,
  onExtractPaint,
  onOpenScanner,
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
        <button type="button" className="lpv-btn-sm" onClick={() => onSeek(0)}>Replay</button>
      </div>
    </>
  );

  return (
    <>
      {/* Top-Left HUD: 4-Layer Paint Pipeline + Phase Badge + 6-Swatch Extracted Palette */}
      <aside className="lpv-hud-tl" aria-label="Paint Pipeline Status">
        <div className="lpv-hud-header">
          <span className="lpv-brand">LIQUID PAINT SNAP</span>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <button type="button" className="lpv-chip" onClick={onOpenScanner}>
              Scan / Upload
            </button>
            <span className={`lpv-phase-badge ${hud.holding ? 'holding' : ''}`}>{hud.phaseLabel}</span>
          </div>
        </div>

        <div className="lpv-layers">
          {LAYER_NAMES.map((name, i) => {
            const val = Math.round((hud.layerPresence[i] ?? 1) * 100);
            return (
              <div key={name} className="lpv-layer-row">
                <div className="lpv-layer-meta">
                  <span>{name}</span>
                  <span>{val}%</span>
                </div>
                <div className="lpv-layer-track">
                  <div className="lpv-layer-fill" style={{ width: `${val}%` }} />
                </div>
              </div>
            );
          })}
        </div>

        <div className="lpv-palette-block">
          <div className="lpv-palette-label">Extracted Picture Palette</div>
          <div className="lpv-swatches">
            {hud.palette.map((sw, idx) => (
              <button
                key={`${sw.hex}-${idx}`}
                type="button"
                className="lpv-swatch"
                style={{ backgroundColor: sw.hex }}
                title={`Copy ${sw.hex}`}
                onClick={() => onCopyHex(sw.hex)}
              >
                <span className="sr-only">Copy {sw.hex}</span>
              </button>
            ))}
          </div>
        </div>
      </aside>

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
            ✦ Extract Paint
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
