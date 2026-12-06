import { useEffect, useId, useRef, useState, type ReactNode, type RefObject } from 'react';
import { controlValue } from '../../../content/controlValue';
import { layerKey, moveItem, orderedLayers } from '../../../content/layerOrder';
import { WALL_MESSAGE_LIMIT } from '../../../content/wallMessage';
import { arrangePhotoWall, FRAME_STYLE_PRESETS, type FrameStylePreset, type PhotoWallLayout } from '../../../content/roomDecor';
import {
  DEFAULT_MEDIA_PLACEMENT, LAYER_ENTRANCES, ROOM_DECOR_TEXT_LENGTH, TEXT_LAYER_LENGTH, type GalleryText, type LayerEntrance, type MediaPlacement,
  type RoomDecor, type RoomDecorKind,
} from '../../../content/gallerySettings';
import type { CameraPreset, ExtractionOrder, PaintFinish, PhotoFrame, TextLayer, VideoClip, VfxSettings, WallStyle } from '../types';
import { DeviceStorageAlert } from './DeviceStorageAlert';
import { Icon, type IconName } from './Icon';

type PlacementKey = 'videoPlacements' | 'photoPlacements' | 'textPlacements';
interface LayerRow { key: string; kind: 'artwork' | 'video' | 'photo' | 'text'; index: number; name: string; thumb?: string }

interface VfxDirectorPanelProps {
  /** Back to the projects page (asks first when there are unsaved changes). */
  onProjects?: () => void;
  children?: ReactNode;
  busy?: boolean;
  canUndo: boolean;
  onUndo: () => void;
  previewRevision?: number;
  onViewMessage: () => void;
  settings: VfxSettings;
  hasTarget: boolean;
  photoFrames: PhotoFrame[];
  videoClips: VideoClip[];
  textLayers: TextLayer[];
  onChangeSettings: (next: Partial<VfxSettings>) => void;
  onUploadArtwork: (file: File) => void;
  onAddVideos: (files: FileList) => void;
  onRemoveVideo: (id: string) => void;
  onAddPhotos: (files: FileList) => void;
  onRemovePhoto: (id: string) => void;
  onReplacePhoto: (id: string, file: File) => void;
  onReplaceVideo: (id: string, file: File) => void;
  onAddText: (text: GalleryText) => void;
  onRemoveText: (id: string) => void;
  onClearLayers: () => void;
  /** Room decoration: pictures it uses (by index), and one-click adds. */
  decorPictures?: PhotoFrame[];
  onAddDecorPicture?: (file: File, kind: 'frame' | 'cutout') => void;
  onAddDecor?: (kind: Exclude<RoomDecorKind, 'frame' | 'cutout'>) => void;
  /** Several photos at once, hung as a photo wall in the chosen layout. */
  onAddPhotoWall?: (files: File[], layout: PhotoWallLayout, wall: RoomDecor['wall']) => void;
  decorSelected?: number | null;
  onSelectDecor?: (index: number | null) => void;
}

const ENTRANCE_LABEL: Record<LayerEntrance, string> = { smoke: 'Smoke', brush: 'Brush strokes', fade: 'Fade', rise: 'Rise' };
const PLACEMENT_KEY: Record<'video' | 'photo' | 'text', PlacementKey> = { video: 'videoPlacements', photo: 'photoPlacements', text: 'textPlacements' };
const KIND_LABEL = { artwork: 'Picture frame', video: 'Video', photo: 'Picture', text: 'Text' } as const;

type Step = 'picture' | 'layers' | 'look' | 'save';
/** A fold that opens by itself when it already holds something (once, when it appears). */
const openWhen = (filled: boolean) => (el: HTMLDetailsElement | null) => {
  if (el && !el.dataset.ready) { el.dataset.ready = '1'; el.open = filled; }
};
const STEPS: Array<[Step, string]> = [['picture', 'Picture'], ['layers', 'Layers'], ['look', 'Look'], ['save', 'Save']];
const STEP_ICON: Record<Step, IconName> = { picture: 'image', layers: 'layers', look: 'sparkle', save: 'cloud' };

export function VfxDirectorPanel({
  onProjects,
  children, busy, canUndo, onUndo, previewRevision = 0, onViewMessage, settings, hasTarget,
  photoFrames, videoClips, textLayers, onChangeSettings, onUploadArtwork, onAddVideos, onRemoveVideo,
  onAddPhotos, onRemovePhoto, onReplacePhoto, onReplaceVideo, onAddText, onRemoveText, onClearLayers,
  decorPictures = [], onAddDecorPicture, onAddDecor, onAddPhotoWall, decorSelected = null, onSelectDecor,
}: VfxDirectorPanelProps) {
  const [open, setOpen] = useState(true);
  // One step on screen at a time: Picture, Layers, Look, Save.
  const [step, setStep] = useState<Step>('picture');
  const focusStep = useRef(false);
  const [selectedKey, setSelectedKey] = useState('');
  const [composer, setComposer] = useState(false);
  const [draftText, setDraftText] = useState('');
  const [textStyle, setTextStyle] = useState<GalleryText['style']>('title');
  const [textColor, setTextColor] = useState('#ffffff');
  const [textReveal, setTextReveal] = useState<GalleryText['reveal']>('write');

  // Layers are listed in play order; drag a row's handle (or use arrow keys on it) to reorder.
  const [dragOrder, setDragOrder] = useState<string[] | null>(null);
  const dragging = useRef<{ key: string; pointer: number } | null>(null);
  const savedOrder = orderedLayers({ video: videoClips.length, photo: photoFrames.length, text: textLayers.length }, settings.layerOrder).map(layerKey);
  const order = dragOrder ?? savedOrder;
  const byKey = new Map<string, LayerRow>([
    ...videoClips.map((clip, index): [string, LayerRow] => [`video:${index}`, { key: `video:${index}`, kind: 'video', index, name: clip.name }]),
    ...photoFrames.map((photo, index): [string, LayerRow] => [`photo:${index}`, { key: `photo:${index}`, kind: 'photo', index, name: photo.name, thumb: photo.url }]),
    ...textLayers.map((text, index): [string, LayerRow] => [`text:${index}`, { key: `text:${index}`, kind: 'text', index, name: text.text }]),
  ]);
  const rows: LayerRow[] = [
    { key: 'artwork', kind: 'artwork', index: 0, name: 'Your picture & frame' },
    ...order.flatMap((key) => (byKey.has(key) ? [byKey.get(key)!] : [])),
  ];
  const commitOrder = (next: string[]) => { if (next.join() !== savedOrder.join()) onChangeSettings({ layerOrder: next }); };
  // The drag is followed on the window, not with pointer capture: React moves the row in the page as
  // it passes others, and moving a captured element drops the capture (the drag used to end after one step).
  const dragOrderRef = useRef<string[] | null>(null);
  const commitRef = useRef(commitOrder);
  commitRef.current = commitOrder;
  const startDrag = (key: string, pointer: number, list: HTMLElement | null) => {
    const start = [...savedOrder];
    dragging.current = { key, pointer };
    dragOrderRef.current = start;
    setDragOrder(start);
    let lastY = 0;
    let scrollRaf = 0;
    // The panel that scrolls (whichever ancestor does on this screen size), so a drag can reach rows out of view.
    let scroller: HTMLElement | null = list?.parentElement ?? null;
    while (scroller && !(/(auto|scroll)/.test(getComputedStyle(scroller).overflowY) && scroller.scrollHeight > scroller.clientHeight)) scroller = scroller.parentElement;
    const place = (x: number, y: number) => {
      const current = dragOrderRef.current;
      if (!current) return;
      const rowsNow = [...(list?.querySelectorAll<HTMLElement>('[data-order-key]') ?? [])];
      // The row whose middle the finger has passed decides the new place, so a long drag moves many steps at once.
      let target = current.indexOf(key);
      for (const el of rowsNow) {
        const k = el.dataset.orderKey!;
        if (k === key) continue;
        const r = el.getBoundingClientRect();
        if (x < r.left - 40 || x > r.right + 40) continue;
        const i = current.indexOf(k);
        const from = current.indexOf(key);
        if (i < from && y < r.top + r.height / 2) target = Math.min(target, i);
        if (i > from && y > r.top + r.height / 2) target = Math.max(target, i);
      }
      const from = current.indexOf(key);
      if (target !== from) {
        const next = moveItem(current, from, target);
        dragOrderRef.current = next;
        setDragOrder(next);
      }
    };
    const autoScroll = () => {
      scrollRaf = 0;
      if (!dragging.current || !scroller) return;
      const r = scroller.getBoundingClientRect();
      const edge = 48;
      const dy = lastY < r.top + edge ? -(r.top + edge - lastY) : lastY > r.bottom - edge ? lastY - (r.bottom - edge) : 0;
      if (!dy) return;
      scroller.scrollTop += Math.max(-14, Math.min(14, dy * 0.3));
      scrollRaf = requestAnimationFrame(autoScroll);
    };
    const move = (e: PointerEvent) => {
      if (e.pointerId !== pointer) return;
      e.preventDefault();
      lastY = e.clientY;
      place(e.clientX, e.clientY);
      if (!scrollRaf) scrollRaf = requestAnimationFrame(autoScroll);
    };
    const end = (e: PointerEvent) => {
      if (e.pointerId !== pointer) return;
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', end);
      window.removeEventListener('pointercancel', end);
      cancelAnimationFrame(scrollRaf);
      const final = dragOrderRef.current;
      dragging.current = null;
      dragOrderRef.current = null;
      if (final) commitRef.current(final);
      setDragOrder(null);
    };
    window.addEventListener('pointermove', move, { passive: false });
    window.addEventListener('pointerup', end);
    window.addEventListener('pointercancel', end);
  };
  const layerCount = rows.length - 1;
  const selected = rows.find((row) => row.key === selectedKey);
  const onFrameVideo = selected?.key === 'video:0' && settings.targetVideo;
  const placementOf = (row: LayerRow): MediaPlacement => row.kind === 'artwork' ? settings.artworkPlacement
    : settings[PLACEMENT_KEY[row.kind]][row.index] ?? DEFAULT_MEDIA_PLACEMENT;
  const placement = selected ? placementOf(selected) : DEFAULT_MEDIA_PLACEMENT;
  const updatePlacementOf = (row: LayerRow, patch: Partial<MediaPlacement>) => {
    if (row.kind === 'artwork') { onChangeSettings({ artworkPlacement: { ...settings.artworkPlacement, ...patch } }); return; }
    const key = PLACEMENT_KEY[row.kind];
    const count = row.kind === 'video' ? videoClips.length : row.kind === 'photo' ? photoFrames.length : textLayers.length;
    const values = Array.from({ length: count }, (_, i) => ({ ...(settings[key][i] ?? DEFAULT_MEDIA_PLACEMENT) }));
    values[row.index] = { ...placementOf(row), ...patch };
    onChangeSettings({ [key]: values });
  };
  const updatePlacement = (patch: Partial<MediaPlacement>) => { if (selected) updatePlacementOf(selected, patch); };
  const removeRow = (row: LayerRow) => {
    if (row.kind === 'video') onRemoveVideo(videoClips[row.index]!.id);
    if (row.kind === 'photo') onRemovePhoto(photoFrames[row.index]!.id);
    if (row.kind === 'text') onRemoveText(textLayers[row.index]!.id);
    setSelectedKey('');
  };
  const addText = () => {
    const text = draftText.trim();
    if (!text) return;
    onAddText({ text, style: textStyle, color: textColor, reveal: textReveal });
    setDraftText(''); setComposer(false);
  };

  useEffect(() => { if (previewRevision > 0) setOpen(false); }, [previewRevision]);
  useEffect(() => { if (selectedKey && !rows.some((row) => row.key === selectedKey)) setSelectedKey(''); });
  const artInputRef = useRef<HTMLInputElement>(null);
  const videoInputRef = useRef<HTMLInputElement>(null);
  const photoInputRef = useRef<HTMLInputElement>(null);
  const anyInputRef = useRef<HTMLInputElement>(null);
  const replaceInputRef = useRef<HTMLInputElement>(null);
  const replacing = useRef<LayerRow | null>(null);
  const replaceRow = (row: LayerRow) => {
    const input = replaceInputRef.current;
    if (!input) return;
    replacing.current = row;
    input.accept = row.kind === 'video' ? 'video/mp4,video/webm,video/quicktime,video/*' : 'image/*';
    input.click();
  };
  const bodyId = useId();
  const targetStepRef = useRef<HTMLElement>(null);
  const mediaStepRef = useRef<HTMLElement>(null);
  const lookStepRef = useRef<HTMLElement>(null);
  const saveStepRef = useRef<HTMLDivElement>(null);
  const stepRef: Record<Step, RefObject<HTMLElement | null>> = { picture: targetStepRef, layers: mediaStepRef, look: lookStepRef, save: saveStepRef };
  // Tabs never take focus on press (see onMouseDown), so the step keeps it.
  // If the browser was mid-layout (rotation, resize) the focus can be dropped, so check and retry briefly.
  const keepFocusCleanup = useRef<(() => void) | null>(null);
  useEffect(() => () => keepFocusCleanup.current?.(), []);
  const revealStep = (element: HTMLElement | null, until = performance.now() + 6000) => {
    if (!element?.isConnected) return;
    // A slow phone (busy drawing the 3D scene) can still be showing the old step or handling the tap:
    // keep trying for up to six seconds, by the clock rather than a count of tries.
    const retry = () => { if (performance.now() < until) window.setTimeout(() => revealStep(element, until), 80); };
    if (element.hidden) { retry(); return; }
    element.focus({ preventScroll: true });
    element.scrollIntoView({ block: 'start', behavior: 'instant' });
    if (document.activeElement !== element) { retry(); return; }
    // A late tap (or a re-render on a busy phone) can drop focus back to the page after the step opens.
    // While this step is the one shown, if focus falls to nothing, put it back on the step (never steal it
    // from a control). The guard is removed as soon as another step is revealed.
    keepFocusCleanup.current?.();
    const keep = (e: FocusEvent) => {
      if (e.relatedTarget) return;
      window.setTimeout(() => {
        const now = document.activeElement;
        if (element.isConnected && !element.hidden && (!now || now === document.body)) element.focus({ preventScroll: true });
      }, 0);
    };
    element.addEventListener('focusout', keep);
    keepFocusCleanup.current = () => { element.removeEventListener('focusout', keep); keepFocusCleanup.current = null; };
  };
  const goTo = (next: Step) => {
    // The step already shown does not re-render, so move focus to it straight away.
    if (next === step) { revealStep(stepRef[next].current); return; }
    focusStep.current = true; setStep(next);
  };
  useEffect(() => {
    if (!focusStep.current) return;
    focusStep.current = false;
    revealStep(stepRef[step].current);
  });
  // After the first picture is added, guide straight on to the layers.
  const hadTarget = useRef(hasTarget);
  useEffect(() => {
    if (hasTarget && !hadTarget.current && step === 'picture') setStep('layers');
    hadTarget.current = hasTarget;
  }, [hasTarget, step]);
  const isPicture = settings.display !== 'object';
  const next = (to: Step, label: string) => <button type="button" className="lpv-next-step" onClick={() => goTo(to)}>Next: {label} <Icon name="right" size={16} /></button>;

  return (
    <aside className={`lpv-director ${open ? 'open' : 'collapsed'}`} aria-label="VFX Director">
      <div className="lpv-director-head">
        <button type="button" className="lpv-director-toggle" onClick={() => setOpen((o) => !o)} aria-expanded={open} aria-controls={bodyId}>
          <span>Creator</span>
          <Icon name={open ? 'down' : 'right'} size={16} />
        </button>
        <button type="button" className="lpv-undo" onClick={onUndo} disabled={busy || !canUndo}
          title="Undo last edit" aria-label="Undo edit"><Icon name="undo" /><span>Undo</span></button>
        {onProjects && <button type="button" className="lpv-undo lpv-projects-link" onClick={onProjects} title="All projects" aria-label="All projects">
          <Icon name="layers" /><span>Projects</span></button>}
        <a className="lpv-editor-link" href="#/" title="Open the viewer"><Icon name="eye" /><span>Viewer</span></a>
      </div>

      {open && (
        <div className="lpv-director-body" id={bodyId}>
          <nav className="lpv-step-nav" aria-label="Creator steps" role="tablist" onKeyDown={(event) => {
            // Arrow keys, Home and End move between steps, as in any tab list.
            const index = STEPS.findIndex(([id]) => id === step);
            const to = event.key === 'ArrowRight' ? (index + 1) % STEPS.length : event.key === 'ArrowLeft' ? (index + STEPS.length - 1) % STEPS.length
              : event.key === 'Home' ? 0 : event.key === 'End' ? STEPS.length - 1 : -1;
            if (to < 0) return;
            event.preventDefault();
            setStep(STEPS[to]![0]);
            event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]')[to]?.focus();
          }}>
            {STEPS.map(([id, label]) => (
              <button key={id} type="button" role="tab" id={`${bodyId}-tab-${id}`} aria-controls={`${bodyId}-panel-${id}`}
                aria-selected={step === id} tabIndex={step === id ? 0 : -1} className={step === id ? 'active' : ''}
                onMouseDown={(event) => event.preventDefault() /* a tap moves focus to the step, not the tab */}
                onClick={() => goTo(id)}>
                <Icon name={STEP_ICON[id]} size={17} />
                <span>{label}</span>
                {((id === 'picture' && hasTarget) || (id === 'layers' && layerCount > 0)) && <span className="lpv-tab-done" aria-hidden="true" />}
              </button>
            ))}
          </nav>
          <fieldset className="lpv-creator-fields" disabled={busy}>
          <section role="tabpanel" id={`${bodyId}-panel-picture`} aria-labelledby={`${bodyId}-tab-picture`} className="lpv-sec lpv-target-step" ref={targetStepRef} tabIndex={-1} aria-label="Target image" hidden={step !== 'picture'}>
            <h4><span className="lpv-step-no">1</span> Your picture {hasTarget && <span className="lpv-done" aria-label="done">✓</span>}</h4>
            <small>The picture people will scan.</small>
            <input ref={artInputRef} aria-label="Upload artwork" type="file" accept="image/*" hidden
              onChange={(e) => { const f = e.target.files?.[0]; if (f) onUploadArtwork(f); e.target.value = ''; }} />
            <button type="button" className={`lpv-btn-wide${hasTarget ? '' : ' primary'}`} onClick={() => artInputRef.current?.click()}>
              {hasTarget ? 'Change picture' : 'Upload picture'}
            </button>
            <div className="lpv-chip-row" role="group" aria-label="What is it">
              {([['picture', 'Picture · framed'], ['object', 'Object · no room']] as const).map(([id, label]) => (
                <button key={id} type="button" className={`lpv-chip ${settings.display === id ? 'active' : ''}`} aria-pressed={settings.display === id}
                  onClick={() => onChangeSettings({ display: id })}>{label}</button>
              ))}
            </div>
            {settings.display === 'object' && <small>Use a clear photo of the front. No room is shown.</small>}
            {hasTarget && next('layers', 'Layers')}
          </section>

          <section role="tabpanel" id={`${bodyId}-panel-layers`} aria-labelledby={`${bodyId}-tab-layers`} className="lpv-sec lpv-media-step" ref={mediaStepRef} tabIndex={-1} aria-label="Reveal media" hidden={step !== 'layers'}>
            <h4><span className="lpv-step-no">2</span> Layers {layerCount > 0 && <span className="lpv-done" aria-label="done">✓</span>}</h4>
            <small>Videos, photos or text fly out of your picture.</small>
            <input ref={videoInputRef} aria-label="Upload video clips" type="file" accept="video/mp4,video/webm,video/quicktime,video/*" multiple hidden
              onChange={(e) => { if (e.target.files?.length) onAddVideos(e.target.files); e.target.value = ''; }} />
            <input ref={photoInputRef} aria-label="Upload photo layers" type="file" accept="image/*" multiple hidden
              onChange={(e) => { if (e.target.files?.length) onAddPhotos(e.target.files); e.target.value = ''; }} />
            {/* One picker for any mix of pictures and videos: each file goes to the right kind of layer. */}
            <input ref={anyInputRef} aria-label="Add photos or videos" type="file" accept="image/*,video/*" multiple hidden
              onChange={(e) => {
                const files = [...(e.target.files ?? [])]; e.target.value = '';
                const pick = (kind: string) => { const dt = new DataTransfer(); for (const f of files) if (f.type.startsWith(kind)) dt.items.add(f); return dt.files; };
                const videos = pick('video/'), photos = pick('image/');
                if (videos.length) onAddVideos(videos);
                if (photos.length) onAddPhotos(photos);
              }} />
            <div className="lpv-add-row lpv-add-row-simple" role="group" aria-label="Add a layer">
              <button type="button" className="lpv-add-main" onClick={() => anyInputRef.current?.click()}>
                <Icon name="plus" />Add photo or video</button>
              <button type="button" aria-expanded={composer} onClick={() => setComposer((c) => !c)}>
                <Icon name="text" />Text</button>
            </div>
            <small className="lpv-hint">One click adds, × removes. Add as many as you like; drag ⋮⋮ to reorder.</small>

            {composer && <div className="lpv-text-composer">
              <label className="lpv-field-label" htmlFor="new-text-layer">Your text</label>
              <textarea id="new-text-layer" aria-label="New text layer" rows={2} maxLength={TEXT_LAYER_LENGTH} autoFocus
                onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); addText(); } }}
                placeholder="A line, a name, a date…" value={draftText} onChange={(e) => setDraftText(e.target.value)} />
              <div className="lpv-chip-row" aria-label="Text style">
                {([['title', 'Bold title'], ['handwritten', 'Handwritten'], ['typewriter', 'Typewriter'], ['cinema', 'Film overlay'], ['neon', 'Neon']] as const).map(([id, label]) => (
                  <button key={id} type="button" className={`lpv-chip ${textStyle === id ? 'active' : ''}`} aria-pressed={textStyle === id}
                    onClick={() => setTextStyle(id)}>{label}</button>
                ))}
                <label className="lpv-colour"><input type="color" aria-label="Text colour" value={textColor} onChange={(e) => setTextColor(e.target.value)} />Colour</label>
              </div>
              <div className="lpv-field-label">Appears</div>
              <div className="lpv-chip-row" role="group" aria-label="How the text appears">
                {([['write', 'Written in'], ['type', 'Typed'], ['fade', 'Fades in']] as const).map(([id, label]) => (
                  <button key={id} type="button" className={`lpv-chip ${textReveal === id ? 'active' : ''}`} aria-pressed={textReveal === id}
                    onClick={() => setTextReveal(id)}>{label}</button>
                ))}
              </div>
              <button type="button" className="lpv-btn-wide primary" disabled={!draftText.trim()} onClick={addText}>Add text layer</button>
            </div>}

            <input ref={replaceInputRef} aria-label="Replace layer file" type="file" hidden
              onChange={(e) => {
                const file = e.target.files?.[0]; const row = replacing.current;
                e.target.value = ''; replacing.current = null;
                if (!file || !row) return;
                if (row.kind === 'photo' && photoFrames[row.index]) onReplacePhoto(photoFrames[row.index]!.id, file);
                if (row.kind === 'video' && videoClips[row.index]) onReplaceVideo(videoClips[row.index]!.id, file);
              }} />
            <ul className="lpv-layer-list" aria-label="Your layers">
              {rows.map((row) => {
                const hidden = !placementOf(row).visible;
                const position = order.indexOf(row.key);
                return <li key={row.key} data-order-key={row.kind === 'artwork' ? undefined : row.key}
                  className={`lpv-layer-row${row.kind === 'artwork' ? ' pinned' : ''}${row.key === selectedKey ? ' selected' : ''}${hidden ? ' hidden' : ''}${dragOrder && dragging.current?.key === row.key ? ' dragging' : ''}`}>
                  {row.kind !== 'artwork' && <button type="button" className="lpv-layer-drag" aria-label={`Move ${row.name}, position ${position + 1} of ${order.length}`}
                    title="Drag to change the order"
                    onPointerDown={(e) => { if (e.button > 0 || dragging.current) return; e.preventDefault(); startDrag(row.key, e.pointerId, e.currentTarget.closest('ul')); }}
                    onKeyDown={(e) => {
                      const step = e.key === 'ArrowUp' ? -1 : e.key === 'ArrowDown' ? 1 : 0;
                      if (!step) return;
                      e.preventDefault();
                      if (position + step >= 0 && position + step < order.length) commitOrder(moveItem(savedOrder, position, position + step));
                    }}>⋮⋮</button>}
                  <button type="button" className="lpv-layer-pick" data-layer-key={row.key} aria-pressed={row.key === selectedKey}
                    onClick={() => setSelectedKey(row.key)}>
                    <span className={`lpv-layer-icon ${row.kind}`} aria-hidden="true">
                      {row.thumb ? <img src={row.thumb} alt="" /> : row.kind === 'video' ? '▶' : row.kind === 'text' ? 'T' : '◈'}
                    </span>
                    <span className="lpv-layer-name"><b>{row.name}</b><small>{KIND_LABEL[row.kind]}{row.key === 'video:0' && settings.targetVideo ? ' · plays in the frame' : ''}{hidden ? ' · hidden' : ''}</small></span>
                  </button>
                  <button type="button" className="lpv-layer-eye" aria-label={`${hidden ? 'Show' : 'Hide'} ${row.name}`} title={hidden ? 'Show' : 'Hide'}
                    onClick={() => updatePlacementOf(row, { visible: hidden })}><Icon name={hidden ? 'eyeOff' : 'eye'} size={16} /></button>
                  {(row.kind === 'photo' || row.kind === 'video') && <button type="button" className="lpv-layer-swap" aria-label={`Replace ${row.name}`} title="Replace, keep its place"
                    onClick={() => replaceRow(row)}><Icon name="replace" size={16} /></button>}
                  {row.kind === 'artwork' && <button type="button" className="lpv-layer-swap" aria-label="Replace your picture" title="Replace your picture"
                    onClick={() => artInputRef.current?.click()}><Icon name="replace" size={16} /></button>}
                  {row.kind !== 'artwork' && <button type="button" className="lpv-layer-del" aria-label={`Remove ${row.name}`} title="Remove" onClick={() => removeRow(row)}><Icon name="close" size={15} /></button>}
                </li>;
              })}
            </ul>
            {layerCount === 0 && <small className="lpv-hint">No layers yet. Your picture alone shows a preview reel until you add one.</small>}

            {selected && <div className="lpv-layer-controls" aria-label={`Edit ${selected.name}`}>
              <div className="lpv-layer-controls-head"><b>{KIND_LABEL[selected.kind]}: {selected.name}</b>
                <button type="button" className="lpv-btn-sm" onClick={() => setSelectedKey('')}>Done</button></div>
              <label className="lpv-check"><input type="checkbox" checked={placement.visible}
                onChange={(event) => updatePlacement({ visible: event.target.checked })} /><span>Show selected layer</span></label>
              {onFrameVideo ? <>
                <small>This video plays inside your picture's frame, so it moves with the frame.</small>
                <button type="button" className="lpv-btn-wide" onClick={() => setSelectedKey('artwork')}>Edit target frame</button>
              </> : <>
                {selected.kind !== 'artwork' && <>
                <span className="lpv-field-label" id={`${bodyId}-entrance`}>Appears with</span>
                <div className="lpv-chip-row" role="group" aria-labelledby={`${bodyId}-entrance`}>
                  {LAYER_ENTRANCES.map((entrance) => (
                    <button key={entrance} type="button" className={`lpv-chip ${(placement.entrance ?? 'brush') === entrance ? 'active' : ''}`}
                      aria-pressed={(placement.entrance ?? 'brush') === entrance} onClick={() => updatePlacement({ entrance })}>
                      {ENTRANCE_LABEL[entrance]}</button>
                  ))}
                </div>
                {selected.kind !== 'text' && <SliderField key={`${selected.key}:echo`} label="Echo strength"
                  value={placement.echo ?? 0.6} min={0} max={1} step={0.05} onChange={(value) => updatePlacement({ echo: value })} />}
                </>}
                {([
                  ['x', 'Layer left / right', -3, 3, 0.05], ['y', 'Layer up / down', -2, 2, 0.05],
                  ['z', 'Layer depth (right = closer)', -2, 4, 0.05], ['scale', 'Layer size', 0.2, 2, 0.05], ['rotation', 'Layer rotation', -180, 180, 1],
                ] as const).map(([key, label, min, max, step]) => <SliderField key={`${selected.key}:${key}`} label={label}
                  value={placement[key]} min={min} max={max} step={step} onChange={(value) => updatePlacement({ [key]: value })} />)}
                <details className="lpv-advanced lpv-stretch">
                  <summary>Stretch</summary>
                  {([['width', 'Layer width', 0.25, 2, 0.05], ['height', 'Layer height', 0.25, 2, 0.05]] as const)
                    .map(([key, label, min, max, step]) => <SliderField key={`${selected.key}:${key}`} label={label}
                      value={placement[key]} min={min} max={max} step={step} onChange={(value) => updatePlacement({ [key]: value })} />)}
                  <button type="button" className="lpv-btn-sm" onClick={() => updatePlacement({ width: 1, height: 1 })}>Restore proportions</button>
                </details>
                <div className="lpv-btn-row">
                  <button type="button" className="lpv-btn-sm" onClick={() => updatePlacement({ x: Math.max(-3, placement.x - 0.1) })}>Move left</button>
                  <button type="button" className="lpv-btn-sm" onClick={() => updatePlacement({ x: Math.min(3, placement.x + 0.1) })}>Move right</button>
                  <button type="button" className="lpv-btn-sm" onClick={() => updatePlacement({ y: Math.min(2, placement.y + 0.1) })}>Move up</button>
                  <button type="button" className="lpv-btn-sm" onClick={() => updatePlacement({ y: Math.max(-2, placement.y - 0.1) })}>Move down</button>
                </div>
                <div className="lpv-btn-row">
                  <button type="button" className="lpv-btn-sm" onClick={() => updatePlacement({ scale: Math.min(2, placement.scale + 0.1) })}>Larger</button>
                  <button type="button" className="lpv-btn-sm" onClick={() => updatePlacement({ scale: Math.max(0.2, placement.scale - 0.1) })}>Smaller</button>
                  <button type="button" className="lpv-btn-sm" onClick={() => updatePlacement({ x: 0, y: 0, z: 0 })}>Centre layer</button>
                  <button type="button" className="lpv-btn-sm" onClick={() => updatePlacement(DEFAULT_MEDIA_PLACEMENT)}>Reset selected layer</button>
                </div>
              </>}
            </div>}

            {videoClips.length > 0 && <>
              <label className="lpv-check"><input type="checkbox" aria-label="Reveal main video inside target frame" checked={settings.targetVideo}
                onChange={(event) => onChangeSettings({ targetVideo: event.target.checked })} /><span>Play the first video inside the picture</span></label>
              <label className="lpv-check"><input type="checkbox" checked={settings.unmuteVideo}
                onChange={(e) => onChangeSettings({ unmuteVideo: e.target.checked })} /><span>Play video sound</span></label>
            </>}
            {layerCount > 1 && <button type="button" className="lpv-btn-wide subtle" onClick={() => { onClearLayers(); setSelectedKey(''); }}>Remove all layers</button>}
            {next('look', 'Look')}
          </section>

          <section role="tabpanel" id={`${bodyId}-panel-look`} aria-labelledby={`${bodyId}-tab-look`} className="lpv-sec" ref={lookStepRef} tabIndex={-1} aria-label="Look" hidden={step !== 'look'}>
            <h4><span className="lpv-step-no">3</span> Look</h4>
            <div className="lpv-look-group" role="group" aria-labelledby={`${bodyId}-look-effects`}>
              <div className="lpv-look-title" id={`${bodyId}-look-effects`}>Effects</div>
              <label className="lpv-check"><input type="checkbox" checked={settings.spiritEchoes}
                onChange={(event) => onChangeSettings({ spiritEchoes: event.target.checked })} /><span>Echoes behind layers</span></label>
              <label className="lpv-check"><input type="checkbox" checked={settings.lightLeaks}
                onChange={(event) => onChangeSettings({ lightLeaks: event.target.checked })} /><span>Light leaks on layer edges</span></label>
              <label className="lpv-check"><input type="checkbox" checked={settings.screenLeak}
                onChange={(event) => onChangeSettings({ screenLeak: event.target.checked })} /><span>Coloured light in the room</span></label>
              <label className="lpv-check"><input type="checkbox" checked={settings.smokeEnabled}
                onChange={(event) => onChangeSettings({ smokeEnabled: event.target.checked })} /><span>Show smoke</span></label>
              {settings.smokeEnabled && <SliderField label="Smoke amount" value={settings.smokeDensity} min={0.25} max={1.5} step={0.01}
                onChange={(v) => onChangeSettings({ smokeDensity: v })} />}
              <SliderField label="Room particles" value={settings.roomParticles ?? 0.7} min={0} max={1} step={0.01}
                onChange={(v) => onChangeSettings({ roomParticles: v })} />
            </div>
            <div className="lpv-look-group" role="group" aria-labelledby={`${bodyId}-look-play`}>
              <div className="lpv-look-title" id={`${bodyId}-look-play`}>Playback</div>
              <SliderField label="Speed" value={settings.timelineSpeed} min={0.4} max={2.2} step={0.05}
                onChange={(v) => onChangeSettings({ timelineSpeed: v })} />
              <label className="lpv-check"><input type="checkbox" checked={settings.autoReturn}
                onChange={(e) => onChangeSettings({ autoReturn: e.target.checked })} /><span>Loop forever</span></label>
              <label className="lpv-check"><input type="checkbox" checked={settings.effectSound ?? true}
                onChange={(e) => onChangeSettings({ effectSound: e.target.checked })} /><span>Effect sound (ambient and whooshes)</span></label>
            </div>
            {isPicture && <div className="lpv-look-group" role="group" aria-labelledby={`${bodyId}-look-room`}>
              <div className="lpv-look-title" id={`${bodyId}-look-room`}>Room (Hand view)</div>
              <label className="lpv-check"><input type="checkbox" checked={settings.dimRoomDuringVideo}
                onChange={(e) => onChangeSettings({ dimRoomDuringVideo: e.target.checked })} /><span>Dim the room while layers play</span></label>
              <SliderField label="Room lights" value={settings.roomLights ?? 0.3} min={0.05} max={1} step={0.01}
                onChange={(v) => onChangeSettings({ roomLights: v })} />
              <div className="lpv-field-label">Room wall</div>
              <div className="lpv-chip-row">
                {([['plaster', 'Light'], ['concrete', 'Concrete'], ['dark-museum', 'Dark'], ['brick', 'Brick'], ['wood', 'Wood'], ['grid', 'Grid']] as Array<[WallStyle, string]>).map(([id, label]) => (
                  <button key={id} type="button" className={`lpv-chip ${settings.wallStyle === id ? 'active' : ''}`} aria-pressed={settings.wallStyle === id}
                    onClick={() => onChangeSettings({ wallStyle: id })}>{label}</button>
                ))}
              </div>
            </div>}

            {isPicture && onAddDecorPicture && onAddDecor && <RoomDecorEditor decor={settings.roomDecor} pictures={decorPictures}
              selected={decorSelected} onSelect={(index) => onSelectDecor?.(index)}
              onChange={(roomDecor) => onChangeSettings({ roomDecor })} onAddPicture={onAddDecorPicture} onAdd={onAddDecor} onAddPhotoWall={onAddPhotoWall} />}

            {isPicture && <details className="lpv-fold" ref={openWhen(!!settings.wallMessage)}>
              <summary id="wall-message-heading">Write on the wall</summary>
              <label className="lpv-field-label" htmlFor="wall-message">Your message</label>
              <textarea id="wall-message" className="lpv-message-input" rows={3} placeholder="Leave a little memory…" maxLength={WALL_MESSAGE_LIMIT}
                value={settings.wallMessage} onChange={(e) => onChangeSettings({ wallMessage: e.target.value })} />
              <small>Handwriting on the room wall · {settings.wallMessage.length}/{WALL_MESSAGE_LIMIT}.</small>
              <div className="lpv-chip-row" aria-label="Message placement">
                {(['left', 'right'] as const).map((side) => (
                  <button key={side} type="button" className={`lpv-chip ${settings.messageSide === side ? 'active' : ''}`} aria-pressed={settings.messageSide === side}
                    onClick={() => onChangeSettings({ messageSide: side })}>{side === 'left' ? 'Left of picture' : 'Right of picture'}</button>
                ))}
              </div>
              <div className="lpv-chip-row" aria-label="Message ink">
                {(['auto', 'red', 'blue'] as const).map((ink) => (
                  <button key={ink} type="button" className={`lpv-chip ${settings.messageInk === ink ? 'active' : ''}`} aria-pressed={settings.messageInk === ink}
                    onClick={() => onChangeSettings({ messageInk: ink })}>{ink === 'auto' ? 'Auto ink' : ink === 'red' ? 'Red ink' : 'Blue ink'}</button>
                ))}
              </div>
              <label className="lpv-field-label" htmlFor="wall-message-size">Writing size</label>
              <input id="wall-message-size" type="range" min="0.65" max="1.4" step="0.05"
                value={settings.messageSize} onChange={(e) => onChangeSettings({ messageSize: Number(e.target.value) })} />
              <div className="lpv-btn-row">
                <button type="button" className="lpv-btn-sm" disabled={!settings.wallMessage.trim()}
                  onClick={() => { onViewMessage(); setOpen(false); }}>View message</button>
                <button type="button" className="lpv-btn-sm" disabled={!settings.wallMessage}
                  onClick={() => onChangeSettings({ wallMessage: '' })}>Clear message</button>
              </div>
            </details>}
            <details className="lpv-advanced">
              <summary>More settings</summary>
              <div className="lpv-advanced-group">
                <div className="lpv-field-label">All layers together</div>
                <SliderField label="Floating media size" value={settings.frameScale} min={0.4} max={2.2} step={0.02} onChange={(v) => onChangeSettings({ frameScale: v })} />
                <SliderField label="Floating media spacing" value={settings.frameSpread} min={0.15} max={2.0} step={0.02} onChange={(v) => onChangeSettings({ frameSpread: v })} />
                <SliderField label="Bring all layers closer" value={settings.frameDepth} min={0.5} max={2.5} step={0.02} onChange={(v) => onChangeSettings({ frameDepth: v })} />
              </div>
              <div className="lpv-advanced-group">
                <div className="lpv-field-label">Smoke position and size</div>
                {([['smokeX', 'Smoke left / right', -3, 3], ['smokeY', 'Smoke up / down', -2, 2], ['smokeZ', 'Smoke depth', -2, 2]] as const)
                  .map(([key, label, min, max]) => <SliderField key={key} label={label} value={settings[key]} min={min} max={max} step={0.05}
                    onChange={(value) => onChangeSettings({ [key]: value })} />)}
                <SliderField label="Smoke on layer edges" value={settings.smokeBlend} min={0} max={1} step={0.01}
                  onChange={(value) => onChangeSettings({ smokeBlend: value })} />
                <SliderField label="Smoke size" value={settings.smokeSize} min={0.6} max={2.2} step={0.05} onChange={(v) => onChangeSettings({ smokeSize: v })} />
                <SliderField label="Room flow spread" value={settings.roomSpread} min={0.35} max={2.0} step={0.02} onChange={(v) => onChangeSettings({ roomSpread: v })} />
                <button type="button" className="lpv-btn-wide" onClick={() => onChangeSettings({ smokeEnabled: true,
                  smokeX: 0, smokeY: 0, smokeZ: 0, smokeDensity: 0.7, smokeSize: 1.1, smokeBlend: 0.6 })}>Reset smoke</button>
              </div>
              <div className="lpv-advanced-group">
                <div className="lpv-field-label">Paint</div>
                <SliderField label="Paint lift amount" value={settings.extractAmount} min={0.2} max={1.0} step={0.01} onChange={(v) => onChangeSettings({ extractAmount: v })} />
                <SliderField label="Splash size" value={settings.splashSize} min={0.55} max={1.5} step={0.01} onChange={(v) => onChangeSettings({ splashSize: v })} />
                <SliderField label="Colour richness" value={settings.paletteRichness} min={0.75} max={1.4} step={0.01} onChange={(v) => onChangeSettings({ paletteRichness: v })} />
                <div className="lpv-chip-row" aria-label="Paint finish">
                  {([['wet-acrylic', 'Wet'], ['oil-impasto', 'Oil'], ['gouache', 'Matte']] as Array<[PaintFinish, string]>).map(([id, label]) => (
                    <button key={id} type="button" className={`lpv-chip ${settings.paintFinish === id ? 'active' : ''}`} aria-pressed={settings.paintFinish === id}
                      onClick={() => onChangeSettings({ paintFinish: id })}>{label}</button>
                  ))}
                </div>
                <div className="lpv-chip-row" aria-label="Extraction order">
                  {([['painterly', 'Painterly'], ['radial-snap', 'Radial snap']] as Array<[ExtractionOrder, string]>).map(([id, label]) => (
                    <button key={id} type="button" className={`lpv-chip ${settings.extractionOrder === id ? 'active' : ''}`} aria-pressed={settings.extractionOrder === id}
                      onClick={() => onChangeSettings({ extractionOrder: id })}>{label}</button>
                  ))}
                </div>
              </div>
              <div className="lpv-advanced-group">
                <div className="lpv-field-label">Preview camera</div>
                <div className="lpv-chip-row">
                  {([['hero', 'Hero 3/4'], ['side-depth', 'Side'], ['wall-splashes', 'Walls'], ['front-canvas', 'Front']] as Array<[CameraPreset, string]>).map(([id, label]) => (
                    <button key={id} type="button" className={`lpv-chip ${settings.cameraPreset === id ? 'active' : ''}`} aria-pressed={settings.cameraPreset === id}
                      onClick={() => onChangeSettings({ cameraPreset: id })}>{label}</button>
                  ))}
                </div>
                <label className="lpv-check"><input type="checkbox" checked={settings.cinematicCamera}
                  onChange={(e) => onChangeSettings({ cinematicCamera: e.target.checked })} /><span>Automatic orbit</span></label>
              </div>
            </details>
            {next('save', 'Save')}
          </section>

          <div role="tabpanel" id={`${bodyId}-panel-save`} aria-labelledby={`${bodyId}-tab-save`} className="lpv-save-step" ref={saveStepRef} tabIndex={-1} aria-label="Save and projects" hidden={step !== 'save'}><DeviceStorageAlert refresh={step === 'save' ? 1 : 0} />{children}</div>

          </fieldset>
        </div>
      )}
    </aside>
  );
}

export function SliderField({ label, value, min, max, step, onChange }: {
  label: string; value: number; min: number; max: number; step: number; onChange: (v: number) => void;
}) {
  const id = useId();
  const [draft, setDraft] = useState(String(value));
  const editing = useRef(false);
  useEffect(() => { if (!editing.current) setDraft(String(value)); }, [value]);
  return (
    <div className="lpv-slider" role="group" aria-labelledby={id}>
      {/* One compact row like a photo editor: name on the left, value on the right, a thin slider below. */}
      <div className="lpv-slider-head"><span id={id}>{label}</span>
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
      <input type="range" aria-label={label} min={min} max={max} step={step} value={value}
          onChange={(e) => onChange(Number(e.target.value))} />
    </div>
  );
}

const DECOR_LABEL: Record<RoomDecorKind, string> = {
  frame: 'Framed picture', cutout: 'Picture on the wall', text: 'Wall text', plant: 'Plant', lamp: 'Wall lamp', shelf: 'Shelf', neon: 'Neon ring',
};
const DECOR_OBJECTS = [['plant', 'Plant'], ['lamp', 'Lamp'], ['shelf', 'Shelf'], ['neon', 'Neon']] as const;

/** Decorate the room: one click adds, × removes. Items stay around the picture in Camera view too. */
const PHOTO_WALL_LABEL: Record<PhotoWallLayout, string> = { grid: 'Grid', salon: 'Gallery mix', row: 'Row', stairs: 'Stairs' };

function RoomDecorEditor({ decor, pictures, selected, onSelect: setSelected, onChange, onAddPicture, onAdd, onAddPhotoWall }: {
  decor: RoomDecor[]; pictures: PhotoFrame[]; selected: number | null; onSelect: (index: number | null) => void;
  onChange: (next: RoomDecor[]) => void;
  onAddPicture: (file: File, kind: 'frame' | 'cutout') => void;
  onAdd: (kind: Exclude<RoomDecorKind, 'frame' | 'cutout'>) => void;
  onAddPhotoWall?: (files: File[], layout: PhotoWallLayout, wall: RoomDecor['wall']) => void;
}) {
  const photosInput = useRef<HTMLInputElement>(null);
  const [wallLayout, setWallLayout] = useState<PhotoWallLayout>('salon');
  const [photoWall, setPhotoWall] = useState<RoomDecor['wall']>('left');
  const frameCount = decor.filter((d) => d.kind === 'frame' && d.visible).length;
  const aspects = pictures.map((p) => p.image.naturalWidth / Math.max(1, p.image.naturalHeight));
  // Re-hang every framed picture in a layout; any frame can still be dragged or resized afterwards (custom).
  const arrange = (layout: PhotoWallLayout, wall: RoomDecor['wall']) => {
    setWallLayout(layout); setPhotoWall(wall);
    if (frameCount) onChange(arrangePhotoWall(decor, aspects, layout, wall));
  };
  const frameStyle = (id: FrameStylePreset) => {
    const { label: _label, ...look } = FRAME_STYLE_PRESETS[id];
    onChange(decor.map((d) => (d.kind === 'frame' ? { ...d, ...look } : d)));
  };
  const frameInput = useRef<HTMLInputElement>(null);
  const cutoutInput = useRef<HTMLInputElement>(null);
  const count = useRef(decor.length);
  // A newly added item opens for editing straight away.
  useEffect(() => {
    if (decor.length > count.current) setSelected(decor.length - 1);
    else if (selected !== null && selected >= decor.length) setSelected(null);
    count.current = decor.length;
  }, [decor.length, selected, setSelected]);
  const item = selected === null ? undefined : decor[selected];
  const update = (index: number, patch: Partial<RoomDecor>) => onChange(decor.map((d, i) => (i === index ? { ...d, ...patch } : d)));
  const remove = (index: number) => { onChange(decor.filter((_, i) => i !== index)); setSelected(null); };
  // A copy sits a little to the side and lower, on the same wall, and opens for editing (it uses the same picture).
  const duplicate = (index: number) => {
    const d = decor[index];
    if (!d) return;
    // Beside the original (about one item width away), so the copy never hides it.
    const step = 0.28 * d.size;
    const nx = d.x + (d.x + step > 1 ? -step : step);
    onChange([...decor, { ...d, x: Math.max(-1, Math.min(1, nx)), y: d.kind === 'plant' ? d.y : Math.max(-1, Math.min(1, d.y - 0.08)), visible: true }]);
  };
  const nameOf = (d: RoomDecor) => (d.kind === 'text' ? d.text.trim() || 'Wall text'
    : d.image !== undefined && pictures[d.image] ? pictures[d.image]!.name : DECOR_LABEL[d.kind]);
  const pick = (kind: 'frame' | 'cutout') => (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]; e.target.value = '';
    if (file) onAddPicture(file, kind);
  };
  const hasColour = item && (['text', 'lamp', 'neon', 'plant', 'shelf'].includes(item.kind) || (item.kind === 'frame' && item.frame === 'colour'));
  return (
    <details className="lpv-fold lpv-decor" ref={openWhen(decor.length > 0)}>
      <summary>Decorate the room</summary>
      <small className="lpv-hint">Hang as many pictures, PNGs, words and objects as you like, on any wall. Drag them in the view to move (even to another wall); drag the round corner handle, pinch or scroll to resize; twist or Shift + scroll to turn. Frames take each picture's own shape. They stay around your picture in Camera view too.</small>
      <input ref={frameInput} type="file" accept="image/*" hidden aria-label="Add a framed picture to the room" onChange={pick('frame')} />
      <input ref={cutoutInput} type="file" accept="image/*" hidden aria-label="Add a picture straight on the wall" onChange={pick('cutout')} />
      <div className="lpv-decor-add" role="group" aria-label="Add to the room">
        <button type="button" onClick={() => frameInput.current?.click()}><Icon name="image" size={16} />Framed</button>
        <button type="button" title="A PNG straight on the wall, no frame" onClick={() => cutoutInput.current?.click()}><Icon name="layers" size={16} />PNG</button>
        <button type="button" onClick={() => onAdd('text')}><Icon name="text" size={16} />Text</button>
        {DECOR_OBJECTS.map(([kind, label]) => <button key={kind} type="button" onClick={() => onAdd(kind)}><Icon name="plus" size={16} />{label}</button>)}
      </div>
      {onAddPhotoWall && <div className="lpv-photo-wall" role="group" aria-label="Photo wall">
        <div className="lpv-field-label">Photo wall</div>
        <input ref={photosInput} type="file" accept="image/*" multiple hidden aria-label="Add photos to a photo wall"
          onChange={(e) => { const files = [...(e.target.files ?? [])]; e.target.value = ''; if (files.length) onAddPhotoWall(files, wallLayout, photoWall); }} />
        <button type="button" className="lpv-btn-wide" onClick={() => photosInput.current?.click()}><Icon name="image" size={16} />Add photos</button>
        <div className="lpv-chip-row" aria-label="Photo wall layout">
          {(Object.keys(PHOTO_WALL_LABEL) as PhotoWallLayout[]).map((id) => (
            <button key={id} type="button" className={`lpv-chip ${wallLayout === id ? 'active' : ''}`} aria-pressed={wallLayout === id}
              onClick={() => arrange(id, photoWall)}>{PHOTO_WALL_LABEL[id]}</button>))}
        </div>
        <div className="lpv-chip-row" aria-label="Photo wall side">
          {([['left', 'Left wall'], ['back', 'Back wall'], ['right', 'Right wall']] as const).map(([id, label]) => (
            <button key={id} type="button" className={`lpv-chip ${photoWall === id ? 'active' : ''}`} aria-pressed={photoWall === id}
              onClick={() => arrange(wallLayout, id)}>{label}</button>))}
        </div>
        {frameCount > 0 && <>
          <div className="lpv-field-label">Frame style for all</div>
          <div className="lpv-chip-row" aria-label="Frame style for all">
            {(Object.keys(FRAME_STYLE_PRESETS) as FrameStylePreset[]).map((id) => (
              <button key={id} type="button" className="lpv-chip" onClick={() => frameStyle(id)}>{FRAME_STYLE_PRESETS[id].label}</button>))}
          </div>
        </>}
        <small className="lpv-hint">The layout fits however many photos you add, each in a frame of its own shape. Drag or resize any frame afterwards to make it your own.</small>
      </div>}
      {decor.length > 0 && <ul className="lpv-layer-list" aria-label="Room decoration">
        {decor.map((d, index) => {
          const thumb = d.image !== undefined ? pictures[d.image]?.url : undefined;
          return <li key={index} className={`lpv-layer-row${index === selected ? ' selected' : ''}${d.visible ? '' : ' hidden'}`}>
            <button type="button" className="lpv-layer-pick" aria-pressed={index === selected} onClick={() => setSelected(index === selected ? null : index)}>
              <span className="lpv-layer-icon" aria-hidden="true">{thumb ? <img src={thumb} alt="" /> : d.kind === 'text' ? 'T' : '◈'}</span>
              <span className="lpv-layer-name"><b>{nameOf(d)}</b><small>{DECOR_LABEL[d.kind]} · {d.wall === 'back' ? 'back wall' : `${d.wall} wall`}{d.visible ? '' : ' · hidden'}</small></span>
            </button>
            <button type="button" className="lpv-layer-eye" aria-label={`${d.visible ? 'Hide' : 'Show'} ${nameOf(d)}`} title={d.visible ? 'Hide' : 'Show'}
              onClick={() => update(index, { visible: !d.visible })}><Icon name={d.visible ? 'eye' : 'eyeOff'} size={16} /></button>
            <button type="button" className="lpv-layer-del" aria-label={`Remove ${nameOf(d)} from the room`} title="Remove" onClick={() => remove(index)}><Icon name="close" size={15} /></button>
          </li>;
        })}
      </ul>}
      {item && selected !== null && <div className="lpv-layer-controls" aria-label={`Edit ${nameOf(item)}`}>
        {item.kind === 'text' && <>
          <label className="lpv-field-label" htmlFor="decor-text">Words on the wall</label>
          <textarea id="decor-text" rows={2} maxLength={ROOM_DECOR_TEXT_LENGTH} value={item.text}
            onChange={(e) => update(selected, { text: e.target.value })} />
          <div className="lpv-field-label">Text look</div>
          <div className="lpv-chip-row" aria-label="Text look">
            {([['flat', 'Painted'], ['raised', '3D letters'], ['neon', 'Neon'], ['lit', 'Lit sign']] as const).map(([id, label]) => (
              <button key={id} type="button" className={`lpv-chip ${item.textStyle === id ? 'active' : ''}`} aria-pressed={item.textStyle === id}
                onClick={() => update(selected, { textStyle: id })}>{label}</button>))}
          </div>
          {(item.textStyle === 'raised' || item.textStyle === 'lit') && <SliderField key={`${selected}:tdepth`} label="Letter depth" value={item.depth} min={0} max={1} step={0.05} onChange={(depth) => update(selected, { depth })} />}
          <div className="lpv-chip-row" aria-label="Lettering">
            {([['serif', 'Serif'], ['sans', 'Bold'], ['script', 'Handwritten']] as const).map(([id, label]) => (
              <button key={id} type="button" className={`lpv-chip ${item.font === id ? 'active' : ''}`} aria-pressed={item.font === id}
                onClick={() => update(selected, { font: id })}>{label}</button>))}
          </div>
        </>}
        <div className="lpv-chip-row" aria-label="Which wall">
          {([['back', 'Back wall'], ['left', 'Left wall'], ['right', 'Right wall']] as const).map(([id, label]) => (
            <button key={id} type="button" className={`lpv-chip ${item.wall === id ? 'active' : ''}`} aria-pressed={item.wall === id}
              onClick={() => update(selected, { wall: id })}>{label}</button>))}
        </div>
        <SliderField key={`${selected}:x`} label="Across the wall" value={item.x} min={-1} max={1} step={0.01} onChange={(x) => update(selected, { x })} />
        {item.kind !== 'plant' && <SliderField key={`${selected}:y`} label="Height on the wall" value={item.y} min={-1} max={1} step={0.01} onChange={(y) => update(selected, { y })} />}
        <SliderField key={`${selected}:size`} label="Decor size" value={item.size} min={0.2} max={3} step={0.05} onChange={(size) => update(selected, { size })} />
        <SliderField key={`${selected}:rot`} label="Decor turn" value={item.rotation} min={-180} max={180} step={1} onChange={(rotation) => update(selected, { rotation })} />
        {(item.kind === 'frame' || item.kind === 'shelf') && <>
          {item.kind === 'frame' && <div className="lpv-field-label">Frame</div>}
          <div className="lpv-chip-row" aria-label="Finish">
            {([['black', 'Black'], ['wood', 'Oak'], ['walnut', 'Walnut'], ['gold', 'Gold'], ['silver', 'Silver'], ['white', 'White'],
              ...(item.kind === 'frame' ? [['colour', 'Colour']] as const : [])] as const).map(([id, label]) => (
              <button key={id} type="button" className={`lpv-chip ${item.frame === id ? 'active' : ''}`} aria-pressed={item.frame === id}
                onClick={() => update(selected, { frame: id })}>{label}</button>))}
          </div>
        </>}
        {item.kind === 'frame' && <>
          <SliderField key={`${selected}:fw`} label="Frame width" value={item.frameWidth} min={0} max={1} step={0.05} onChange={(frameWidth) => update(selected, { frameWidth })} />
          <SliderField key={`${selected}:fd`} label="Frame depth" value={item.depth} min={0} max={1} step={0.05} onChange={(depth) => update(selected, { depth })} />
          <div className="lpv-field-label">Mat round the picture</div>
          <div className="lpv-chip-row" aria-label="Mat">
            {([['none', 'None'], ['white', 'White'], ['cream', 'Cream'], ['black', 'Black']] as const).map(([id, label]) => (
              <button key={id} type="button" className={`lpv-chip ${item.mat === id ? 'active' : ''}`} aria-pressed={item.mat === id}
                onClick={() => update(selected, { mat: id })}>{label}</button>))}
          </div>
        </>}
        {(item.kind === 'frame' || item.kind === 'cutout' || (item.kind === 'text' && item.textStyle === 'flat')) && <>
          <div className="lpv-field-label">Blend with the wall</div>
          <div className="lpv-chip-row" aria-label="Blend">
            {([['normal', 'Normal'], ['multiply', 'Multiply'], ['screen', 'Screen'], ['glow', 'Glow']] as const).map(([id, label]) => (
              <button key={id} type="button" className={`lpv-chip ${item.blend === id ? 'active' : ''}`} aria-pressed={item.blend === id}
                onClick={() => update(selected, { blend: id })}>{label}</button>))}
          </div>
          <SliderField key={`${selected}:opacity`} label="Decor opacity" value={item.opacity} min={0.1} max={1} step={0.01} onChange={(opacity) => update(selected, { opacity })} />
        </>}
        {hasColour && <label className="lpv-colour"><input type="color" aria-label="Decor colour" value={item.color}
          onChange={(e) => update(selected, { color: e.target.value })} />Colour</label>}
        <button type="button" className="lpv-chip lpv-decor-dup" onClick={() => duplicate(selected)}><Icon name="plus" size={14} />Duplicate</button>
      </div>}
    </details>
  );
}
