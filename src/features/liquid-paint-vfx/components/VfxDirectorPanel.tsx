import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { controlValue } from '../../../content/controlValue';
import { WALL_MESSAGE_LIMIT } from '../../../content/wallMessage';
import { DEFAULT_MEDIA_PLACEMENT, type MediaPlacement } from '../../../content/gallerySettings';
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
  children?: ReactNode;
  busy?: boolean;
  previewRevision?: number;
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
  onSelectMediaMode: (mode: 'video' | 'photos') => void;
  onReturnPaint: () => void;
  onExtractPaint: () => void;
  onOpenScanner: () => void;
}

export function VfxDirectorPanel({
  children,
  busy,
  previewRevision = 0,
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
  onSelectMediaMode,
  onReturnPaint,
  onExtractPaint,
  onOpenScanner,
}: VfxDirectorPanelProps) {
  const [open, setOpen] = useState(true);
  const [selectedMedia, setSelectedMedia] = useState('video:0');
  const mediaOptions = [
    { key: 'artwork', label: 'Main artwork & border', index: 0, kind: 'artworkPlacement' as const },
    ...videoClips.map((clip, index) => ({ key: `video:${index}`, label: `Video ${index + 1}: ${clip.name}`, index, kind: 'videoPlacements' as const })),
    ...photoFrames.map((photo, index) => ({ key: `photo:${index}`, label: `Photo ${index + 1}: ${photo.name}`, index, kind: 'photoPlacements' as const })),
  ];
  const selected = mediaOptions.find((item) => item.key === selectedMedia) ?? mediaOptions[0];
  const placement = selected?.kind === 'artworkPlacement' ? settings.artworkPlacement
    : selected ? settings[selected.kind][selected.index] ?? DEFAULT_MEDIA_PLACEMENT : DEFAULT_MEDIA_PLACEMENT;
  const updatePlacement = (patch: Partial<MediaPlacement>) => {
    if (!selected) return;
    if (selected.kind === 'artworkPlacement') {
      onChangeSettings({ artworkPlacement: { ...placement, ...patch } }); return;
    }
    const values = Array.from({ length: selected.kind === 'videoPlacements' ? videoClips.length : photoFrames.length },
      (_, index) => ({ ...(settings[selected.kind][index] ?? DEFAULT_MEDIA_PLACEMENT) }));
    values[selected.index] = { ...placement, ...patch };
    onChangeSettings({ [selected.kind]: values });
  };
  useEffect(() => { if (previewRevision > 0) setOpen(false); }, [previewRevision]);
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
          Creator portal
        </a>
        <a className="lpv-editor-link" href="#/">Viewer</a>
      </div>

      {open && (
        <div className="lpv-director-body">
          {children}
          <fieldset className="lpv-creator-fields" disabled={busy}>
          <section className="lpv-sec" aria-labelledby="wall-message-heading">
            <h4 id="wall-message-heading">Write on the wall</h4>
            <label className="lpv-field-label" htmlFor="wall-message">Your message</label>
            <textarea id="wall-message" className="lpv-message-input" rows={3}
              placeholder="Leave a little memory…" maxLength={WALL_MESSAGE_LIMIT}
              value={settings.wallMessage}
              onChange={(e) => onChangeSettings({ wallMessage: e.target.value })} />
            <small>Virtual handwriting · {settings.wallMessage.length}/{WALL_MESSAGE_LIMIT}. Saved when you finalize.</small>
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
              aria-label="Upload artwork"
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
            <h4>Videos & photo layers ({hud.mediaMode})</h4>
            <div className="lpv-btn-row">
              <input
                ref={videoInputRef}
                aria-label="Upload video clips"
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
                aria-label="Upload photo layers"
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

            <div className="lpv-chip-row" aria-label="Preview media">
              <button type="button" className={`lpv-chip ${hud.mediaMode === 'video' ? 'active' : ''}`}
                disabled={!videoClips.length} aria-pressed={hud.mediaMode === 'video'} onClick={() => onSelectMediaMode('video')}>Preview videos</button>
              <button type="button" className={`lpv-chip ${hud.mediaMode === 'photos' ? 'active' : ''}`}
                disabled={!photoFrames.length} aria-pressed={hud.mediaMode === 'photos'} onClick={() => onSelectMediaMode('photos')}>Preview photos</button>
            </div>
            {selected && <div className="lpv-layer-controls">
              <label className="lpv-field-label" htmlFor="gallery-layer">Edit a layer</label>
              <select id="gallery-layer" value={selected.key} onChange={(event) => setSelectedMedia(event.target.value)}>
                {mediaOptions.map((item) => <option key={item.key} value={item.key}>{item.label}</option>)}
              </select>
              <small>{selected.kind === 'artworkPlacement' ? 'Moves the main picture and its border together; smoke and floating layers have separate controls.'
                : 'Offsets follow this media through the animated depth queue.'} Width and height stretch the frame; they do not crop the source.</small>
              <small>Drag a slider or type a value. Enter applies; Escape cancels a typed edit.</small>
              <label className="lpv-check"><input type="checkbox" checked={placement.visible}
                onChange={(event) => updatePlacement({ visible: event.target.checked })} /><span>Show selected layer</span></label>
              {([
                ['x', 'Layer left / right', -3, 3, 0.05], ['y', 'Layer up / down', -2, 2, 0.05],
                ['z', 'Layer depth', -2, 2, 0.05], ['scale', 'Layer size', 0.2, 2, 0.05],
                ['width', 'Layer width', 0.25, 2, 0.05], ['height', 'Layer height', 0.25, 2, 0.05],
                ['rotation', 'Layer rotation', -180, 180, 1],
              ] as const).map(([key, label, min, max, step]) => <SliderField key={`${selected.key}:${key}`} label={label}
                value={placement[key]} min={min} max={max} step={step} onChange={(value) => updatePlacement({ [key]: value })} />)}
              <div className="lpv-btn-row">
                <button type="button" className="lpv-btn-sm" onClick={() => updatePlacement({ x: 0, y: 0, z: 0 })}>Centre layer</button>
                <button type="button" className="lpv-btn-sm" onClick={() => updatePlacement({ width: 1, height: 1 })}>Restore proportions</button>
              </div>
              <button type="button" className="lpv-btn-wide" onClick={() => updatePlacement(DEFAULT_MEDIA_PLACEMENT)}>Reset selected layer</button>
            </div>}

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
              min={0}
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
            <label className="lpv-check"><input type="checkbox" checked={settings.smokeEnabled}
              onChange={(event) => onChangeSettings({ smokeEnabled: event.target.checked })} /><span>Show smoke</span></label>
            <small>Show smoke controls plumes and frame auras. Position, density and size adjust the plumes; Smoke Edge Blend adjusts media edges.</small>
            {([
              ['smokeX', 'Smoke left / right', -3, 3], ['smokeY', 'Smoke up / down', -2, 2], ['smokeZ', 'Smoke depth', -2, 2],
            ] as const).map(([key, label, min, max]) => <SliderField key={key} label={label} value={settings[key]}
              min={min} max={max} step={0.05} onChange={(value) => onChangeSettings({ [key]: value })} />)}
            <button type="button" className="lpv-btn-wide" onClick={() => onChangeSettings({ smokeEnabled: true,
              smokeX: 0, smokeY: 0, smokeZ: 0, smokeDensity: 1, smokeSize: 1.35, smokeBlend: 0.78 })}>Reset smoke</button>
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
          </fieldset>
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
  const id = useId();
  const [draft, setDraft] = useState(String(value));
  const editing = useRef(false);
  useEffect(() => { if (!editing.current) setDraft(String(value)); }, [value]);
  return (
    <div className="lpv-slider" role="group" aria-labelledby={id}>
      <div className="lpv-slider-head">
        <span id={id}>{label}</span>
        <output aria-hidden="true">{value.toFixed(2)}</output>
      </div>
      <div className="lpv-slider-controls">
      <input
        type="range"
        aria-label={label}
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
      />
      <input type="number" className="lpv-slider-number" aria-label={`${label} value`}
        min={min} max={max} step={step} inputMode={min < 0 ? undefined : 'decimal'} value={draft}
        onFocus={() => { editing.current = true; }}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={(event) => {
          editing.current = false;
          const next = controlValue(event.target.value, value, min, max, step);
          setDraft(String(next));
          if (next !== value) onChange(next);
        }}
        onKeyDown={(event) => {
          if (event.key === 'Enter') { event.preventDefault(); event.currentTarget.blur(); }
          if (event.key === 'Escape') {
            event.preventDefault(); event.stopPropagation();
            event.currentTarget.value = String(value); event.currentTarget.blur();
          }
        }} />
      </div>
    </div>
  );
}
