import { useRef, useState } from 'react';
import { WALL_MESSAGE_LIMIT } from '../../../content/wallMessage';
import type {
  ArtworkPreset,
  CameraPreset,
  ExtractionOrder,
  PaintFinish,
  PhotoFrame,
  VideoClip,
  VfxHudState,
  VfxSettings,
  WallStyle,
} from '../types';

interface VfxDirectorPanelProps {
  onViewMessage: () => void;
  settings: VfxSettings;
  hud: VfxHudState;
  photoFrames: PhotoFrame[];
  videoClips: VideoClip[];
  onChangeSettings: (next: Partial<VfxSettings>) => void;
  onUploadArtwork: (file: File) => void;
  onAddVideos: (files: FileList) => void;
  onRemoveVideo: (id: string) => void;
  onClearVideos: () => void;
  onAddPhotos: (files: FileList) => void;
  onRemovePhoto: (id: string) => void;
  onClearPhotos: () => void;
  onUseDemoReel: () => void;
  onReturnPaint: () => void;
  onExtractPaint: () => void;
  onOpenScanner: () => void;
}

export function VfxDirectorPanel({
  onViewMessage,
  settings,
  hud,
  photoFrames,
  videoClips,
  onChangeSettings,
  onUploadArtwork,
  onAddVideos,
  onRemoveVideo,
  onClearVideos,
  onAddPhotos,
  onRemovePhoto,
  onClearPhotos,
  onUseDemoReel,
  onReturnPaint,
  onExtractPaint,
  onOpenScanner,
}: VfxDirectorPanelProps) {
  const [open, setOpen] = useState(true);
  const artInputRef = useRef<HTMLInputElement>(null);
  const videoInputRef = useRef<HTMLInputElement>(null);
  const photoInputRef = useRef<HTMLInputElement>(null);

  const isSettled = hud.progress >= 0.96 || hud.progress <= 0.06;

  return (
    <aside className={`lpv-director ${open ? 'open' : 'collapsed'}`} aria-label="VFX Director">
      <div className="lpv-director-head">
        <button
          type="button"
          className="lpv-director-toggle"
          onClick={() => setOpen((o) => !o)}
          aria-expanded={open}
        >
          <span>VFX Director</span>
          <span>{open ? '▾' : '▸'}</span>
        </button>
        <a className="lpv-editor-link" href="#/editor" title="Open AR Creator Studio">
          Creator
        </a>
      </div>

      {open && (
        <div className="lpv-director-body">
          <section className="lpv-sec" aria-labelledby="wall-message-heading">
            <h4 id="wall-message-heading">Write on the wall</h4>
            <label className="lpv-field-label" htmlFor="wall-message">Your message</label>
            <textarea id="wall-message" className="lpv-message-input" rows={3}
              placeholder="Leave a little memory…" maxLength={WALL_MESSAGE_LIMIT}
              value={settings.wallMessage}
              onChange={(e) => onChangeSettings({ wallMessage: e.target.value })} />
            <small>Handwritten on the gallery wall · {settings.wallMessage.length}/{WALL_MESSAGE_LIMIT}. Not saved after refresh.</small>
            <div className="lpv-chip-row" aria-label="Message placement">
              {(['left', 'right'] as const).map((side) => (
                <button key={side} type="button" className={`lpv-chip ${settings.messageSide === side ? 'active' : ''}`}
                  aria-pressed={settings.messageSide === side}
                  onClick={() => onChangeSettings({ messageSide: side })}>{side === 'left' ? 'Left of picture' : 'Right of picture'}</button>
              ))}
            </div>
            <div className="lpv-chip-row" aria-label="Message ink">
              {(['auto', 'red', 'blue'] as const).map((ink) => (
                <button key={ink} type="button" className={`lpv-chip ${settings.messageInk === ink ? 'active' : ''}`}
                  aria-pressed={settings.messageInk === ink}
                  onClick={() => onChangeSettings({ messageInk: ink })}>{ink === 'auto' ? 'Auto ink' : ink === 'red' ? 'Red ink' : 'Blue ink'}</button>
              ))}
            </div>
            <label className="lpv-field-label" htmlFor="wall-message-size">Writing size</label>
            <input id="wall-message-size" type="range" min="0.65" max="1.4" step="0.05"
              value={settings.messageSize} onChange={(e) => onChangeSettings({ messageSize: Number(e.target.value) })} />
            <button type="button" className="lpv-btn-wide" disabled={!settings.wallMessage.trim()}
              onClick={() => { onViewMessage(); setOpen(false); }}>View message</button>
            <button type="button" className="lpv-btn-sm" disabled={!settings.wallMessage}
              onClick={() => onChangeSettings({ wallMessage: '' })}>Clear message</button>
          </section>
          {/* Artwork Source */}
          <section className="lpv-sec">
            <h4>Artwork Source</h4>
            <div className="lpv-chip-row">
              {(
                [
                  ['portrait', 'Portrait'],
                  ['crimson', 'Crimson'],
                  ['floral', 'Floral'],
                ] as Array<[ArtworkPreset, string]>
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  className={`lpv-chip ${settings.artworkPreset === id ? 'active' : ''}`}
                  onClick={() => onChangeSettings({ artworkPreset: id })}
                >
                  {label}
                </button>
              ))}
            </div>
            <input
              ref={artInputRef}
              type="file"
              accept="image/*"
              hidden
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) onUploadArtwork(f);
                e.target.value = '';
              }}
            />
            <button type="button" className="lpv-btn-wide" onClick={() => artInputRef.current?.click()}>
              Upload Painting / Photo
            </button>
            <button type="button" className="lpv-btn-wide primary" onClick={onOpenScanner}>
              Scan Physical Image (Camera)
            </button>
          </section>

          {/* Marvel-Intro Media Depth Queue */}
          <section className="lpv-sec">
            <h4>Marvel Smoke Depth Queue ({hud.mediaMode})</h4>
            <div className="lpv-btn-row">
              <input
                ref={videoInputRef}
                type="file"
                accept="video/mp4,video/webm,video/quicktime,video/*"
                multiple
                hidden
                onChange={(e) => {
                  if (e.target.files?.length) onAddVideos(e.target.files);
                  e.target.value = '';
                }}
              />
              <button type="button" className="lpv-btn-sm" onClick={() => videoInputRef.current?.click()}>
                + Add Video Clips
              </button>

              <input
                ref={photoInputRef}
                type="file"
                accept="image/*"
                multiple
                hidden
                onChange={(e) => {
                  if (e.target.files?.length) onAddPhotos(e.target.files);
                  e.target.value = '';
                }}
              />
              <button type="button" className="lpv-btn-sm" onClick={() => photoInputRef.current?.click()}>
                + Add Photo Layers / Frames
              </button>
            </div>

            {videoClips.length > 0 && (
              <div className="lpv-photo-stack">
                <div className="lpv-chip-row">
                  {videoClips.map((vc) => (
                    <span key={vc.id} className="lpv-chip active" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                      <span>{vc.name.slice(0, 18)}</span>
                      <button
                        type="button"
                        className="lpv-thumb-del"
                        style={{ position: 'static' }}
                        aria-label={`Remove ${vc.name}`}
                        onClick={() => onRemoveVideo(vc.id)}
                      >
                        ×
                      </button>
                    </span>
                  ))}
                </div>
                <button type="button" className="lpv-btn-wide subtle" onClick={onClearVideos}>
                  Clear Videos
                </button>
              </div>
            )}

            {photoFrames.length > 0 && (
              <div className="lpv-photo-stack">
                <div className="lpv-thumbs">
                  {photoFrames.map((pf) => (
                    <div key={pf.id} className="lpv-thumb">
                      <img src={pf.url} alt={pf.name} />
                      <button
                        type="button"
                        className="lpv-thumb-del"
                        aria-label={`Remove ${pf.name}`}
                        onClick={() => onRemovePhoto(pf.id)}
                      >
                        ×
                      </button>
                    </div>
                  ))}
                </div>
                <button type="button" className="lpv-btn-wide subtle" onClick={onClearPhotos}>
                  Clear Photos
                </button>
              </div>
            )}

            {hud.mediaMode !== 'demo' && (
              <button type="button" className="lpv-btn-wide subtle" onClick={onUseDemoReel}>
                Switch to Demo Reel
              </button>
            )}

            <label className="lpv-check">
              <input
                type="checkbox"
                checked={settings.dimRoomDuringVideo}
                onChange={(e) => onChangeSettings({ dimRoomDuringVideo: e.target.checked })}
              />
              <span>Dim Room During Video</span>
            </label>
            <label className="lpv-check">
              <input
                type="checkbox"
                checked={settings.unmuteVideo}
                onChange={(e) => onChangeSettings({ unmuteVideo: e.target.checked })}
              />
              <span>Unmute Uploaded Video</span>
            </label>
            <SliderField
              label="Smoke Edge Blend"
              value={settings.smokeBlend}
              min={0.25}
              max={1.0}
              step={0.01}
              onChange={(v) => onChangeSettings({ smokeBlend: v })}
            />
            <SliderField
              label="Frame Scale"
              value={settings.frameScale}
              min={0.4}
              max={2.2}
              step={0.02}
              onChange={(v) => onChangeSettings({ frameScale: v })}
            />
            <SliderField
              label="Frame Spread"
              value={settings.frameSpread}
              min={0.15}
              max={2.0}
              step={0.02}
              onChange={(v) => onChangeSettings({ frameSpread: v })}
            />
            <SliderField
              label="Frame Depth"
              value={settings.frameDepth}
              min={0.5}
              max={1.5}
              step={0.02}
              onChange={(v) => onChangeSettings({ frameDepth: v })}
            />
          </section>

          {/* Style & Camera Presets */}
          <section className="lpv-sec">
            <h4>Finish, Room & Camera</h4>
            <div className="lpv-field-label">Paint Finish</div>
            <div className="lpv-chip-row">
              {(
                [
                  ['wet-acrylic', 'Wet Acrylic'],
                  ['oil-impasto', 'Oil Impasto'],
                  ['gouache', 'Gouache'],
                ] as Array<[PaintFinish, string]>
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  className={`lpv-chip ${settings.paintFinish === id ? 'active' : ''}`}
                  onClick={() => onChangeSettings({ paintFinish: id })}
                >
                  {label}
                </button>
              ))}
            </div>

            <div className="lpv-field-label">Gallery Wall</div>
            <div className="lpv-chip-row">
              {(
                [
                  ['plaster', 'Plaster'],
                  ['concrete', 'Concrete'],
                  ['dark-museum', 'Dark Museum'],
                ] as Array<[WallStyle, string]>
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  className={`lpv-chip ${settings.wallStyle === id ? 'active' : ''}`}
                  onClick={() => onChangeSettings({ wallStyle: id })}
                >
                  {label}
                </button>
              ))}
            </div>

            <div className="lpv-field-label">Extraction Order</div>
            <div className="lpv-chip-row">
              {(
                [
                  ['painterly', 'Painterly'],
                  ['radial-snap', 'Radial Snap'],
                ] as Array<[ExtractionOrder, string]>
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  className={`lpv-chip ${settings.extractionOrder === id ? 'active' : ''}`}
                  onClick={() => onChangeSettings({ extractionOrder: id })}
                >
                  {label}
                </button>
              ))}
            </div>

            <div className="lpv-field-label">Camera Views</div>
            <div className="lpv-chip-row">
              {(
                [
                  ['hero', 'Hero 3/4'],
                  ['side-depth', 'Side Depth'],
                  ['wall-splashes', 'Wall Splashes'],
                  ['front-canvas', 'Front Canvas'],
                ] as Array<[CameraPreset, string]>
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  className={`lpv-chip ${settings.cameraPreset === id ? 'active' : ''}`}
                  onClick={() => onChangeSettings({ cameraPreset: id })}
                >
                  {label}
                </button>
              ))}
            </div>
          </section>

          {/* Tuning Sliders */}
          <section className="lpv-sec">
            <h4>VFX Parameters</h4>
            <SliderField
              label="Extraction Amount"
              value={settings.extractAmount}
              min={0.2}
              max={1.0}
              step={0.01}
              onChange={(v) => onChangeSettings({ extractAmount: v })}
            />
            <SliderField
              label="Splash Size"
              value={settings.splashSize}
              min={0.55}
              max={1.5}
              step={0.01}
              onChange={(v) => onChangeSettings({ splashSize: v })}
            />
            <SliderField
              label="Smoke Density"
              value={settings.smokeDensity}
              min={0.25}
              max={1.5}
              step={0.01}
              onChange={(v) => onChangeSettings({ smokeDensity: v })}
            />
            <SliderField
              label="Smoke Size"
              value={settings.smokeSize}
              min={0.6}
              max={2.2}
              step={0.05}
              onChange={(v) => onChangeSettings({ smokeSize: v })}
            />
            <SliderField
              label="Room Flow Spread"
              value={settings.roomSpread}
              min={0.35}
              max={2.0}
              step={0.02}
              onChange={(v) => onChangeSettings({ roomSpread: v })}
            />
            <SliderField
              label="Palette Richness"
              value={settings.paletteRichness}
              min={0.75}
              max={1.4}
              step={0.01}
              onChange={(v) => onChangeSettings({ paletteRichness: v })}
            />
            <SliderField
              label="Timeline Speed"
              value={settings.timelineSpeed}
              min={0.4}
              max={2.2}
              step={0.05}
              onChange={(v) => onChangeSettings({ timelineSpeed: v })}
            />
          </section>

          {/* Behavior Toggles */}
          <section className="lpv-sec">
            <label className="lpv-check">
              <input
                type="checkbox"
                checked={settings.autoReturn}
                onChange={(e) => onChangeSettings({ autoReturn: e.target.checked })}
              />
              <span>Auto-Return Loop</span>
            </label>
            <label className="lpv-check">
              <input
                type="checkbox"
                checked={settings.cinematicCamera}
                onChange={(e) => onChangeSettings({ cinematicCamera: e.target.checked })}
              />
              <span>Cinematic Camera</span>
            </label>
            <label className="lpv-check">
              <input
                type="checkbox"
                checked={settings.inspectLayers}
                onChange={(e) => onChangeSettings({ inspectLayers: e.target.checked })}
              />
              <span>Inspect 4-Layer Map</span>
            </label>

            {isSettled ? (
              <button type="button" className="lpv-btn-wide primary" onClick={onExtractPaint}>
                ✦ Extract Paint
              </button>
            ) : (
              <button type="button" className="lpv-btn-wide primary" onClick={onReturnPaint}>
                ↺ Return Paint
              </button>
            )}
          </section>
        </div>
      )}
    </aside>
  );
}

function SliderField({
  label,
  value,
  min,
  max,
  step,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  onChange: (v: number) => void;
}) {
  return (
    <label className="lpv-slider">
      <div className="lpv-slider-head">
        <span>{label}</span>
        <span>{value.toFixed(2)}</span>
      </div>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
      />
    </label>
  );
}
