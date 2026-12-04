import { useEffect, useMemo, useRef, useState } from 'react';
import { draftProblems, type Draft } from '../../content/drafts';
import {
  checkLayerFile,
  checkMainVideo,
  fileExtension,
  GIFT_LIMITS,
  LIMITS,
  mb,
  readVideoMeta,
  totalBytes,
  type Check as CheckResult,
} from '../../content/mediaChecks';
import { NO_MOTION, type Layer, type Poster, type RoomItem, studioVideo } from '../../content/schema';
import { compileTarget, detailReport, loadImage, type DetailReport } from '../../content/targets';
import { EFFECT_TYPES, parseRecipe, PLANNED_EFFECT_TYPES, SAMPLE_RECIPE, type Effect, type EffectType } from '../../effects/recipe';
import { EFFECT_TEMPLATES, newEffect } from '../../effects/templates';
import { niceName, Step } from './Step';
import { analyzeVideo } from '../../analysis/analyzeVideo';
import { cutOutSubject, depthFromPng, estimateDepth } from '../../analysis/depth';
import { recipeFromAnalysis, type Moment } from '../../analysis/recipeFromAnalysis';
import { Check, FilePick, Messages, MotionFields, Slider } from './fields';
import { Preview } from './Preview';
import { AssistantPanel } from './AssistantPanel';
import { GiftSection } from './GiftSection';
import { entranceFor } from '../../scene/entrance';
import { isPhotoDemo } from '../../content/photoDemo';
import { InkPalette } from './InkPalette';
import type { InkFlowMode } from '../../effects/inkFlow';

const MAX_LAYERS = 12;
const MAX_ROOM_ITEMS = 24;

function newId(prefix: string, taken: { id: string }[]) {
  for (let i = 1; ; i++) {
    const id = `${prefix}-${i}`;
    if (!taken.some((t) => t.id === id)) return id;
  }
}

type StepId = 'gift' | 'picture' | 'video' | 'layers' | 'effects' | 'room';

export function DraftEditor({ draft, onChange, onDelete }: {
  draft: Draft;
  onChange: (d: Draft) => void;
  onDelete: () => void;
}) {
  const p = draft.poster;
  const [imageMsg, setImageMsg] = useState<CheckResult>({ errors: [], warnings: [] });
  const [videoMsg, setVideoMsg] = useState<CheckResult>({ errors: [], warnings: [] });
  const [mediaMsg, setMediaMsg] = useState<CheckResult>({ errors: [], warnings: [] });
  const [compiling, setCompiling] = useState<number | null>(null);
  const [busyVideo, setBusyVideo] = useState(false);
  const [recipeText, setRecipeText] = useState(() => (p.recipe ? JSON.stringify(p.recipe, null, 2) : ''));
  // Keep the text box in step with the effects, however they changed (AI helper,
  // undo, one-tap picks), so "Check and apply" never puts back stale effects.
  useEffect(() => {
    setRecipeText(p.recipe ? JSON.stringify(p.recipe, null, 2) : '');
  }, [p.recipe]);
  const [recipeErrors, setRecipeErrors] = useState<string[]>([]);
  const [recipeInfo, setRecipeInfo] = useState<string | null>(null);
  const [analysing, setAnalysing] = useState<{ pct: number; label: string } | null>(null);
  const [moments, setMoments] = useState<Moment[]>([]);
  const [depthBusy, setDepthBusy] = useState<{ pct: number; label: string } | null>(null);
  const [depthMsg, setDepthMsg] = useState<CheckResult>({ errors: [], warnings: [] });
  const [selectedLayer, setSelectedLayer] = useState<string | null>(null);
  const [selectedItem, setSelectedItem] = useState<string | null>(null);
  const [drawingFor, setDrawingFor] = useState<string | null>(null);
  const [videoDuration, setVideoDuration] = useState(0);
  const videoFile = draft.files[studioVideo(draft.poster).src];
  useEffect(() => {
    if (!videoFile) {
      setVideoDuration(0);
      return;
    }
    let alive = true;
    readVideoMeta(videoFile)
      .then((m) => {
        if (alive) setVideoDuration(m.duration);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [videoFile]);
  // The step that opens first: the first thing still to do.
  const [openStep, setOpenStep] = useState<StepId | null>(() => {
    const d = draft;
    if (d.poster.unlisted) return 'gift';
    if (!d.files[d.poster.image] || !d.target) return 'picture';
    if (!d.files[studioVideo(d.poster).src]) return 'video';
    if (isPhotoDemo(d)) return 'video';
    return 'layers';
  });

  // Always work from the latest draft, even inside async upload handlers.
  const latest = useRef(draft);
  latest.current = draft;

  const update = (patch: Partial<Draft>) => onChange({ ...latest.current, ...patch });
  const updatePoster = (patch: Partial<Poster>) => update({ poster: { ...latest.current.poster, ...patch } });

  const detail: DetailReport | null = useMemo(() => {
    try {
      return draft.target ? detailReport(draft.target) : null;
    } catch {
      return null;
    }
  }, [draft.target]);

  // Blob URLs for the preview. Each file keeps its URL while it is unchanged,
  // so adding one file never reloads (or aborts) the others.
  const urlCache = useRef(new Map<string, { blob: Blob; url: string }>());
  const urls = useMemo(() => {
    const cache = urlCache.current;
    const out: Record<string, string> = {};
    for (const [path, blob] of Object.entries(draft.files)) {
      let hit = cache.get(path);
      if (!hit || hit.blob !== blob) {
        if (hit) URL.revokeObjectURL(hit.url);
        hit = { blob, url: URL.createObjectURL(blob) };
        cache.set(path, hit);
      }
      out[path] = hit.url;
    }
    for (const [path, hit] of cache) {
      if (!(path in draft.files)) {
        URL.revokeObjectURL(hit.url);
        cache.delete(path);
      }
    }
    return out;
  }, [draft.files]);
  useEffect(() => {
    const cache = urlCache.current;
    return () => {
      for (const hit of cache.values()) URL.revokeObjectURL(hit.url);
      cache.clear();
    };
  }, []);

  const previewPoster: Poster | null = useMemo(() => {
    const img = urls[p.image];
    const vid = urls[studioVideo(p).src];
    if (!img || !vid) return null;
    return {
      ...p,
      image: img,
      video: { ...studioVideo(p), src: vid },
      layers: p.layers.filter((l) => urls[l.src]).map((l) => ({ ...l, src: urls[l.src]! })),
      room: { items: [] },
    };
  }, [p, urls]);

  const previewRoomItems: RoomItem[] = useMemo(
    () => p.room.items.filter((it) => urls[it.src]).map((it) => ({ ...it, src: urls[it.src]! })),
    [p.room.items, urls],
  );

  const patchLayerById = (id: string, patch: Partial<Layer>) => {
    const i = latest.current.poster.layers.findIndex((l) => l.id === id);
    if (i >= 0) setLayer(i, patch);
  };
  const patchItemById = (id: string, patch: Partial<RoomItem>) => {
    const i = latest.current.poster.room.items.findIndex((it) => it.id === id);
    if (i >= 0) setItem(i, patch);
  };

  const problems = draftProblems(draft);
  const used = totalBytes(draft.files);

  const fitsBudget = (adding: number, replacing?: string) => {
    const current = used - (replacing ? draft.files[replacing]?.size ?? 0 : 0);
    return current + adding <= LIMITS.posterTotalBytes;
  };

  // ---- uploads -------------------------------------------------------------

  async function onPosterImage(file: File) {
    setImageMsg({ errors: [], warnings: [] });
    if (!/^image\/(png|jpeg|webp)$/.test(file.type)) {
      setImageMsg({ errors: ['Use a PNG, JPEG or WebP image.'], warnings: [] });
      return;
    }
    if (file.size > LIMITS.posterImageMaxBytes) {
      setImageMsg({ errors: [`The image is ${mb(file.size)}; the limit is ${mb(LIMITS.posterImageMaxBytes)}.`], warnings: [] });
      return;
    }
    let img: HTMLImageElement;
    try {
      img = await loadImage(file);
    } catch (e) {
      setImageMsg({ errors: [e instanceof Error ? e.message : String(e)], warnings: [] });
      return;
    }
    const warnings: string[] = [];
    if (Math.min(img.naturalWidth, img.naturalHeight) < 480) {
      warnings.push('The image is small. Use at least 480 px on the short side for reliable tracking.');
    }
    setCompiling(0);
    try {
      const { data } = await compileTarget(file, (pct) => setCompiling(pct));
      const report = detailReport(data);
      if (report.level === 'poor') warnings.push('This picture is not ready to scan reliably. Choose a more detailed image before printing.');
      else if (report.level === 'fair') warnings.push('Test this picture from its real print before sharing it.');
      const path = `${latest.current.id}/poster.${fileExtension(file)}`;
      const files = { ...latest.current.files };
      delete files[latest.current.poster.image];
      files[path] = file;
      update({
        files,
        target: data,
        poster: { ...latest.current.poster, image: path, aspect: img.naturalHeight / img.naturalWidth },
      });
      setImageMsg({ errors: [], warnings });
    } catch (e) {
      setImageMsg({ errors: ['Building tracking data failed: ' + (e instanceof Error ? e.message : String(e))], warnings });
    } finally {
      setCompiling(null);
    }
  }

  async function onMainVideo(file: File) {
    setBusyVideo(true);
    setVideoMsg({ errors: [], warnings: [] });
    try {
      const isGift = latest.current.poster.unlisted;
      const hasImage = !!latest.current.files[latest.current.poster.image];
      // Gift cards are made from the video, so its shape is always right; gifts may run longer.
      const check = await checkMainVideo(file, hasImage && !isGift ? latest.current.poster.aspect : null, isGift ? GIFT_LIMITS : LIMITS);
      if (!fitsBudget(file.size, studioVideo(latest.current.poster).src)) {
        check.errors.push(`This poster would exceed its ${mb(LIMITS.posterTotalBytes)} media limit.`);
      }
      setVideoMsg(check);
      if (check.errors.length) return;
      const path = `${latest.current.id}/video.mp4`;
      const cur = latest.current;
      if (cur.poster.unlisted && cur.files[cur.poster.image]) {
        // A new video needs a new card (its first frame is printed on it).
        const files = { ...cur.files, [path]: file };
        delete files[cur.poster.image];
        update({
          files,
          target: null,
          poster: { ...cur.poster, image: '', video: { ...studioVideo(cur.poster), src: path, rect: undefined } },
        });
        setVideoMsg({ ...check, warnings: [...check.warnings, 'Video changed: make the gift card again.'] });
      } else {
        update({
          files: { ...cur.files, [path]: file },
          poster: { ...cur.poster, video: { ...studioVideo(cur.poster), src: path } },
        });
      }
    } finally {
      setBusyVideo(false);
    }
  }

  function addMedia(kind: 'image' | 'video', where: 'layer' | 'room', file: File) {
    const check = checkLayerFile(file, kind);
    if (!fitsBudget(file.size)) check.errors.push(`This poster would exceed its ${mb(LIMITS.posterTotalBytes)} media limit.`);
    setMediaMsg(check);
    if (check.errors.length) return;
    const cur = latest.current;
    if (where === 'layer') {
      const id = newId('layer', cur.poster.layers);
      const path = `${cur.id}/${id}.${fileExtension(file)}`;
      const layer: Layer = {
        id, kind, src: path, alphaPacked: false, x: 0, y: 0, z: 0.1, width: 0.5, rotation: 0, opacity: 1, motion: NO_MOTION,
      };
      update({ files: { ...cur.files, [path]: file }, poster: { ...cur.poster, layers: [...cur.poster.layers, layer] } });
    } else {
      const items = cur.poster.room.items;
      const id = newId('item', items);
      const path = `${cur.id}/${id}.${fileExtension(file)}`;
      const item: RoomItem = {
        id, kind, src: path, alphaPacked: false,
        azimuth: ((items.length * 60 + 180) % 360) - 180,
        elevation: 0, distance: 3, width: 1.5, opacity: 1, sound: false, motion: NO_MOTION,
      };
      update({ files: { ...cur.files, [path]: file }, poster: { ...cur.poster, room: { items: [...items, item] } } });
    }
  }

  const setLayer = (i: number, patch: Partial<Layer>) =>
    updatePoster({ layers: latest.current.poster.layers.map((l, j) => (j === i ? { ...l, ...patch } : l)) });
  const removeLayer = (i: number) => updatePoster({ layers: latest.current.poster.layers.filter((_, j) => j !== i) });
  const setItem = (i: number, patch: Partial<RoomItem>) =>
    updatePoster({ room: { items: latest.current.poster.room.items.map((it, j) => (j === i ? { ...it, ...patch } : it)) } });
  const removeItem = (i: number) =>
    updatePoster({ room: { items: latest.current.poster.room.items.filter((_, j) => j !== i) } });

  async function makeDepth() {
    const cur = latest.current;
    const image = cur.files[cur.poster.image];
    if (!image) return;
    setDepthMsg({ errors: [], warnings: [] });
    setDepthBusy({ pct: 0, label: 'Starting…' });
    try {
      const depth = await estimateDepth(image, (pct, label) => setDepthBusy({ pct, label }));
      const path = `${cur.id}/depth.png`;
      const now = latest.current;
      update({
        files: { ...now.files, [path]: depth.png },
        poster: { ...now.poster, depth: { src: path, amount: now.poster.depth?.amount ?? 0.1 } },
      });
      setDepthMsg({ errors: [], warnings: [], });
    } catch (e) {
      setDepthMsg({ errors: ['Depth failed: ' + (e instanceof Error ? e.message : String(e)) + '. Check your internet connection for the one-time model download.'], warnings: [] });
    } finally {
      setDepthBusy(null);
    }
  }

  async function popOut() {
    const cur = latest.current;
    const image = cur.files[cur.poster.image];
    const depthFile = cur.poster.depth && cur.files[cur.poster.depth.src];
    if (!image || !depthFile) return;
    if (cur.poster.layers.length >= MAX_LAYERS) {
      setDepthMsg({ errors: [`A poster can have up to ${MAX_LAYERS} layers.`], warnings: [] });
      return;
    }
    setDepthBusy({ pct: 50, label: 'Cutting out the subject…' });
    try {
      const depth = await depthFromPng(depthFile);
      const { png, coverage } = await cutOutSubject(image, depth);
      const now = latest.current;
      const id = newId('cutout', now.poster.layers);
      const path = `${now.id}/${id}.png`;
      const layer: Layer = {
        id, kind: 'image', src: path, alphaPacked: false, x: 0, y: 0, z: 0.12, width: 1, rotation: 0, opacity: 1, motion: NO_MOTION,
      };
      update({ files: { ...now.files, [path]: png }, poster: { ...now.poster, layers: [...now.poster.layers, layer] } });
      setSelectedLayer(id);
      const warnings: string[] = [];
      if (coverage < 0.03) warnings.push('Only a small area was found in front. Try a photo with a clearer subject.');
      if (coverage > 0.8) warnings.push('Most of the image counted as “near”. The cut-out may include background.');
      warnings.push('The cut-out is a still image. If your video moves the subject, keep the depth low or remove the cut-out.');
      setDepthMsg({ errors: [], warnings });
    } catch (e) {
      setDepthMsg({ errors: ['Cut-out failed: ' + (e instanceof Error ? e.message : String(e))], warnings: [] });
    } finally {
      setDepthBusy(null);
    }
  }

  async function analyse() {
    const file = latest.current.files[studioVideo(latest.current.poster).src];
    if (!file) return;
    setRecipeErrors([]);
    setRecipeInfo(null);
    setMoments([]);
    setAnalysing({ pct: 0, label: 'Starting…' });
    try {
      const analysis = await analyzeVideo(file, (pct, label) => setAnalysing({ pct, label }));
      const { recipe, moments: found } = recipeFromAnalysis(analysis);
      updatePoster({ recipe });
      setRecipeText(JSON.stringify(recipe, null, 2));
      setMoments(found);
      setRecipeInfo(
        `Found ${analysis.beats.length} beats and ${found.length} key moment${found.length === 1 ? '' : 's'}; added ${recipe.effects.length} effect${recipe.effects.length === 1 ? '' : 's'}. Play the preview, then edit or remove anything below.`,
      );
    } catch (e) {
      setRecipeErrors(['Analysis failed: ' + (e instanceof Error ? e.message : String(e))]);
    } finally {
      setAnalysing(null);
    }
  }

  function applyRecipe() {
    setRecipeInfo(null);
    if (!recipeText.trim()) {
      updatePoster({ recipe: undefined });
      setRecipeErrors([]);
      setRecipeInfo('Effects removed.');
      return;
    }
    let json: unknown;
    try {
      json = JSON.parse(recipeText);
    } catch (e) {
      setRecipeErrors(['Not valid JSON: ' + (e instanceof Error ? e.message : String(e))]);
      return;
    }
    const r = parseRecipe(json);
    if (!r.ok) {
      setRecipeErrors(r.errors);
      return;
    }
    setRecipeErrors([]);
    updatePoster({ recipe: r.value });
    setRecipeText(JSON.stringify(r.value, null, 2));
    setRecipeInfo(`Applied ${r.value.effects.length} effect${r.value.effects.length === 1 ? '' : 's'}.`);
  }

  // ---- simple effects ----------------------------------------------------------

  const effects = p.recipe?.effects ?? [];
  function setEffects(list: Effect[]) {
    const recipe = list.length ? { version: 1 as const, beats: latest.current.poster.recipe?.beats ?? [], effects: list } : undefined;
    updatePoster({ recipe });
    setRecipeText(recipe ? JSON.stringify(recipe, null, 2) : '');
  }
  function addEffect(type: EffectType) {
    setRecipeErrors([]);
    setMoments([]);
    const list = latest.current.poster.recipe?.effects ?? [];
    setEffects([...list, newEffect(type, videoDuration, list)]);
    setRecipeInfo(`${EFFECT_TEMPLATES[type].label} added. Press Play in the preview to see it.`);
  }

  // ---- steps -------------------------------------------------------------------

  const hasPicture = !!draft.files[p.image] && !!draft.target;
  const hasVideo = !!draft.files[studioVideo(p).src];
  const base = p.unlisted ? 1 : 2; // step numbers before the shared extras
  const count = (n: number, one: string, many: string) => (n === 0 ? undefined : `${n} ${n === 1 ? one : many}`);
  const toggle = (id: StepId) => setOpenStep((cur) => (cur === id ? null : id));
  const nextAfter = (id: StepId) => () => {
    const order: StepId[] = p.unlisted ? ['gift', 'layers', 'effects', 'room'] : ['picture', 'video', 'layers', 'effects', 'room'];
    setOpenStep(order[order.indexOf(id) + 1] ?? null);
  };

  const shortcuts: { id: StepId; label: string; icon: string; done: boolean }[] = p.unlisted
    ? [
        { id: 'gift', label: 'Gift', icon: '🎁', done: problems.length === 0 },
        { id: 'layers', label: 'On the card', icon: '🖼', done: p.layers.length > 0 },
        { id: 'effects', label: 'Effects', icon: '🔥', done: effects.length > 0 },
        { id: 'room', label: 'Room', icon: '🧭', done: p.room.items.length > 0 },
      ]
    : [
        { id: 'picture', label: 'Picture', icon: '🖼', done: hasPicture },
        { id: 'video', label: 'Video', icon: '🎬', done: hasVideo },
        { id: 'layers', label: 'On the poster', icon: '🧩', done: p.layers.length > 0 },
        { id: 'effects', label: 'Effects', icon: '🔥', done: effects.length > 0 },
        { id: 'room', label: 'Room', icon: '🧭', done: p.room.items.length > 0 },
      ];
  /** Open a step from the top bar and bring it into view. */
  const jumpTo = (id: StepId) => {
    setOpenStep(id);
    window.requestAnimationFrame(() => {
      // Jump immediately: animated scrolling can move a control under the next tap.
      void document.getElementById(`step-${id}`)?.scrollIntoView({ block: 'start', behavior: 'auto' });
    });
  };
  const jumpToAi = () => {
    const panel = document.getElementById('ai-helper');
    void panel?.scrollIntoView({ block: 'start', behavior: 'auto' });
    panel?.querySelector<HTMLTextAreaElement>('textarea')?.focus({ preventScroll: true });
  };

  // ---- render ---------------------------------------------------------------

  return (
    <div className="draft">
      <div className="draft-main">
        <nav className="shortcut-bar" aria-label="Jump to">
          {shortcuts.map((sc) => (
            <button
              key={sc.id}
              type="button"
              className={'shortcut' + (openStep === sc.id ? ' active' : '') + (sc.done ? ' done' : '')}
              aria-current={openStep === sc.id}
              onClick={() => jumpTo(sc.id)}
            >
              <span aria-hidden>{sc.done ? '✓' : sc.icon}</span>
              {sc.label}
            </button>
          ))}
          <button type="button" className="shortcut ai" onClick={jumpToAi}>
            <span aria-hidden>✨</span>
            AI helper
          </button>
        </nav>
        <header className="draft-head">
          <input
            id="title"
            className="title-input"
            aria-label="Title"
            value={p.title}
            maxLength={120}
            onChange={(e) => updatePoster({ title: e.target.value })}
          />
          {problems.length > 0 ? (
            <p className="status todo">Next: {problems[0]}</p>
          ) : (
            <p className="status ready">Ready to scan or publish.</p>
          )}
        </header>

        {p.unlisted ? (
          <Step id="step-gift" n={1} title="Your gift" done={problems.length === 0} open={openStep === 'gift'} onOpen={() => toggle('gift')} onNext={nextAfter('gift')}>
            <GiftSection
              draft={draft}
              getLatest={() => latest.current}
              update={update}
              cardUrl={urls[p.image]}
              videoPicker={
                <>
                  <FilePick label={busyVideo ? 'Checking…' : draft.files[studioVideo(p).src] ? 'Replace video' : 'Upload video'} accept="video/mp4" onFile={onMainVideo} disabled={busyVideo} />
                  <Check label="Loop the video" checked={studioVideo(p).loop} onChange={(v) => updatePoster({ video: { ...studioVideo(p), loop: v } })} />
                  <Messages {...videoMsg} />
                </>
              }
            />
          </Step>
        ) : (
          <>
            <Step id="step-picture"               n={1}
              title="Picture"
              summary={hasPicture ? (detail ? `Recognition: ${detail.level}` : 'Added') : 'The printed image'}
              done={hasPicture}
              open={openStep === 'picture'}
              onOpen={() => toggle('picture')}
              onNext={nextAfter('picture')}
            >
              <p className="hint">Upload your printed picture. More detail helps scanning.</p>
              <FilePick label={draft.files[p.image] ? 'Replace picture' : 'Upload picture'} accept="image/png,image/jpeg,image/webp" onFile={onPosterImage} disabled={compiling !== null} />
              {compiling !== null && (
                <div className="progress" role="progressbar" aria-valuenow={Math.round(compiling)} aria-valuemin={0} aria-valuemax={100}>
                  <div style={{ width: `${compiling}%` }} />
                  <span>Getting it ready to scan… {Math.round(compiling)}%</span>
                </div>
              )}
              {detail && (
                <div className={'scan-assessment ' + detail.level} role="status">
                  <div className="scan-assessment-head">
                    <strong>Tracking detail: {detail.level}</strong>
                    <span>{detail.score}/100 target quality</span>
                  </div>
                  <p>{detail.message}</p>
                  <details className="fine">
                    <summary>Scan details</summary>
                    <dl>
                      <div><dt>Recognition features</dt><dd>{detail.matchPoints}</dd></div>
                      <div><dt>Tracking features</dt><dd>{detail.trackPoints}</dd></div>
                    </dl>
                    <p className="scan-advice">{detail.advice}</p>
                  </details>
                </div>
              )}
              <Messages {...imageMsg} />

              <details className="fine" open={!!p.depth}>
                <summary>Make it 3D</summary>
                <p className="hint">
                  For photos of people, paintings and objects. A free AI runs on this device (the first time it downloads about
                  25 MB).
                </p>
                <div className="row wrap">
                  <button disabled={!draft.files[p.image] || depthBusy !== null} onClick={() => void makeDepth()}>
                    {p.depth ? 'Measure depth again' : 'Measure depth'}
                  </button>
                  <button disabled={!p.depth || depthBusy !== null} onClick={() => void popOut()}>
                    Cut out the subject
                  </button>
                  {p.depth && (
                    <button className="danger" onClick={() => updatePoster({ depth: undefined })}>
                      Remove 3D
                    </button>
                  )}
                </div>
                {depthBusy && (
                  <div className="progress" role="progressbar" aria-valuenow={Math.round(depthBusy.pct)} aria-valuemin={0} aria-valuemax={100}>
                    <div style={{ width: `${depthBusy.pct}%` }} />
                    <span>
                      {depthBusy.label} {Math.round(depthBusy.pct)}%
                    </span>
                  </div>
                )}
                {p.depth && urls[p.depth.src] && (
                  <div className="row">
                    <img className="depth-thumb" src={urls[p.depth.src]} alt="Depth map: white is near, black is far" />
                    <div style={{ flex: 1 }}>
                      <Slider
                        label="3D strength"
                        value={p.depth.amount}
                        min={0}
                        max={0.3}
                        step={0.005}
                        onChange={(v) => updatePoster({ depth: { ...latest.current.poster.depth!, amount: v } })}
                      />
                    </div>
                  </div>
                )}
                <Messages {...depthMsg} />
              </details>
            </Step>

            <Step id="step-video"               n={2}
              title="Video"
              summary={hasVideo ? (videoDuration ? `${videoDuration.toFixed(1)} s` : 'Added') : 'Plays on the picture'}
              done={hasVideo}
              open={openStep === 'video'}
              onOpen={() => toggle('video')}
              onNext={nextAfter('video')}
            >
              <p className="hint">
                MP4 · {LIMITS.videoMinSeconds}–{LIMITS.videoMaxSeconds} seconds · up to {mb(LIMITS.videoMaxBytes)}.
              </p>
              <FilePick label={busyVideo ? 'Checking…' : draft.files[studioVideo(p).src] ? 'Replace video' : 'Upload video'} accept="video/mp4" onFile={onMainVideo} disabled={busyVideo} />
              <Check label="Loop the video" checked={studioVideo(p).loop} onChange={(v) => updatePoster({ video: { ...studioVideo(p), loop: v } })} />
              <div className="field">
                <label htmlFor="video-entrance">Video reveal</label>
                <select id="video-entrance" value={entranceFor(p).style} onChange={(e) => updatePoster({
                  video: { ...studioVideo(p), entrance: { ...entranceFor(p), style: e.target.value as 'ink' | 'brush' | 'none' } },
                })}>
                  <option value="ink">Flowing ink</option>
                  <option value="brush">Brush strokes</option>
                  <option value="none">Plain video</option>
                </select>
              </div>
              {entranceFor(p).style !== 'none' && (
                <>
                  <InkPalette src={urls[p.image]} />
                  <div className="field">
                    <label htmlFor="ink-flow">Ink flow</label>
                    <select id="ink-flow" value={entranceFor(p).flow?.mode ?? (entranceFor(p).style === 'brush' ? 'ribbon' : 'mixed')}
                      onChange={(e) => updatePoster({ video: { ...studioVideo(p), entrance: { ...entranceFor(p),
                        flow: { ...entranceFor(p).flow, size: entranceFor(p).flow?.size ?? 1, mode: e.target.value as InkFlowMode } } } })}>
                      <option value="mixed">Smoke & splashes</option>
                      <option value="pour">Liquid sheets</option>
                      <option value="ribbon">Sweeping arcs</option>
                      <option value="splash">Fine splashes</option>
                    </select>
                  </div>
                  <div className="field">
                    <label htmlFor="ink-finish">Paint finish</label>
                    <select id="ink-finish" value={entranceFor(p).flow?.finish ?? 'wet'}
                      onChange={(e) => updatePoster({ video: { ...studioVideo(p), entrance: { ...entranceFor(p),
                        flow: { mode: entranceFor(p).style === 'brush' ? 'ribbon' : 'mixed', size: 1,
                          ...entranceFor(p).flow, finish: e.target.value as 'wet' | 'satin' | 'matte' } } } })}>
                      <option value="wet">Wet gloss</option>
                      <option value="satin">Soft satin</option>
                      <option value="matte">Matte paint</option>
                    </select>
                  </div>
                  <Slider label="Flow size" value={entranceFor(p).flow?.size ?? 1} min={0.4} max={1.6} step={0.1}
                    onChange={(size) => updatePoster({ video: { ...studioVideo(p), entrance: { ...entranceFor(p),
                      flow: { ...entranceFor(p).flow, mode: entranceFor(p).flow?.mode ?? (entranceFor(p).style === 'brush' ? 'ribbon' : 'mixed'), size } } } })} />
                  <p className="hint">Picture colours lift into liquid splashes, soft smoke and fine spray, then settle as the video opens.</p>
                  <Slider label="Reveal time" value={entranceFor(p).duration} min={0.6} max={4} step={0.1} unit="s"
                    onChange={(duration) => updatePoster({ video: { ...studioVideo(p), entrance: { ...entranceFor(p), duration } } })} />
                  <Slider label="Forward lift" value={entranceFor(p).lift} min={0} max={0.2} step={0.01}
                    onChange={(lift) => updatePoster({ video: { ...studioVideo(p), entrance: { ...entranceFor(p), lift } } })} />
                  <p className="hint">For subject depth, use Picture → Make it 3D, then add cut-out layers.</p>
                </>
              )}
              <Messages {...videoMsg} />
            </Step>
          </>
        )}

        <Step id="step-layers"           n={base + 1}
          title={p.unlisted ? 'On the card' : 'On the poster'}
          summary={count(p.layers.length, 'layer', 'layers')}
          optional
          done={p.layers.length > 0}
          open={openStep === 'layers'}
          onOpen={() => toggle('layers')}
          onNext={nextAfter('layers')}
        >
          <p className="hint">
            Add images or clips, then drag to place them in the preview.
          </p>
          <div className="row wrap">
            <FilePick label="Add image layer" accept="image/png,image/webp,image/jpeg" disabled={p.layers.length >= MAX_LAYERS} onFile={(f) => addMedia('image', 'layer', f)} />
            <FilePick label="Add video layer" accept="video/mp4,video/webm" disabled={p.layers.length >= MAX_LAYERS} onFile={(f) => addMedia('video', 'layer', f)} />
          </div>
          <Messages {...mediaMsg} />
          {p.layers.map((l, i) => (
            <details
              key={l.id}
              className={'item' + (selectedLayer === l.id ? ' selected' : '')}
              open={selectedLayer === l.id || (selectedLayer === null && i === p.layers.length - 1)}
              onToggle={(e) => {
                if ((e.target as HTMLDetailsElement).open) setSelectedLayer(l.id);
              }}
            >
              <summary>
                {l.kind === 'image' && urls[l.src] ? <img className="thumb" src={urls[l.src]} alt="" /> : <span className="thumb video">▶</span>}
                <span>{niceName(l.id)}</span>
              </summary>
              <MotionFields
                motion={l.motion}
                onChange={(m) => setLayer(i, { motion: m })}
                onDrawPath={() => {
                  setSelectedLayer(l.id);
                  setDrawingFor(l.id);
                }}
              />
              {drawingFor === l.id && (
                <p className="msg info">
                  Drawing: drag on the picture in the preview.{' '}
                  <button type="button" className="ghost-text" onClick={() => setDrawingFor(null)}>
                    Cancel
                  </button>
                </p>
              )}
              <details className="fine">
                <summary>Exact position and size</summary>
                <Slider label="Left–right" value={l.x} min={-2} max={2} step={0.01} onChange={(v) => setLayer(i, { x: v })} />
                <Slider label="Up–down" value={l.y} min={-2} max={2} step={0.01} onChange={(v) => setLayer(i, { y: v })} />
                <Slider label="Depth" value={l.z} min={-2} max={2} step={0.01} onChange={(v) => setLayer(i, { z: v })} />
                <Slider label="Size" value={l.width} min={0.02} max={4} step={0.01} onChange={(v) => setLayer(i, { width: v })} />
                <Slider label="Rotation" value={l.rotation} min={-180} max={180} step={1} unit="°" onChange={(v) => setLayer(i, { rotation: v })} />
                <Slider label="Opacity" value={l.opacity} min={0} max={1} step={0.01} onChange={(v) => setLayer(i, { opacity: v })} />
                {l.kind === 'video' && (
                  <Check label="See-through video (colour left, mask right)" checked={l.alphaPacked} onChange={(v) => setLayer(i, { alphaPacked: v })} />
                )}
              </details>
              <button className="danger" onClick={() => removeLayer(i)}>
                Remove layer
              </button>
            </details>
          ))}
        </Step>

        <Step id="step-effects"           n={base + 2}
          title="Effects"
          summary={count(effects.length, 'effect', 'effects')}
          optional
          done={effects.length > 0}
          open={openStep === 'effects'}
          onOpen={() => toggle('effects')}
          onNext={nextAfter('effects')}
        >
          <p className="hint">Tap to add. Effects follow the video and its beat.</p>
          <div className="effect-picks">
            {EFFECT_TYPES.map((t) => (
              <button key={t} className="effect-pick" onClick={() => addEffect(t)} disabled={effects.length >= 32}>
                <span className="effect-icon" aria-hidden>
                  {EFFECT_TEMPLATES[t].icon}
                </span>
                {EFFECT_TEMPLATES[t].label}
              </button>
            ))}
          </div>
          <button
            className="primary"
            disabled={!draft.files[studioVideo(p).src] || analysing !== null}
            onClick={() => void analyse()}
            title={draft.files[studioVideo(p).src] ? undefined : 'Add the video first'}
          >
            ✨ Add effects automatically
          </button>
          {analysing && (
            <div className="progress" role="progressbar" aria-valuenow={Math.round(analysing.pct)} aria-valuemin={0} aria-valuemax={100}>
              <div style={{ width: `${analysing.pct}%` }} />
              <span>
                {analysing.label} {Math.round(analysing.pct)}%
              </span>
            </div>
          )}
          <Messages errors={recipeErrors} info={recipeInfo ?? undefined} />
          {moments.length > 0 && (
            <ul className="moments">
              {moments.map((m, i) => (
                <li key={i}>
                  <span className="moment-t">{m.t.toFixed(1)} s</span> {m.what}
                </li>
              ))}
            </ul>
          )}
          {effects.length > 0 && (
            <ul className="effect-list" aria-label="Effects on this poster">
              {effects.map((e) => (
                <li key={e.id}>
                  <span aria-hidden>{EFFECT_TEMPLATES[e.type].icon}</span>
                  <span className="effect-name">{EFFECT_TEMPLATES[e.type].label}</span>
                  <span className="muted">
                    {e.time.start.toFixed(1)}–{e.time.end.toFixed(1)} s
                  </span>
                  <button className="ghost-text" onClick={() => setEffects(effects.filter((x) => x.id !== e.id))}>
                    Remove
                  </button>
                </li>
              ))}
            </ul>
          )}
          <details className="fine">
            <summary>Advanced: edit as text</summary>
            <p className="hint">
              The effects as data. Anything unknown or out of range is refused. Coming later: {PLANNED_EFFECT_TYPES.join(', ')}.
            </p>
            <textarea
              className="code"
              rows={12}
              spellCheck={false}
              value={recipeText}
              placeholder="Paste effects here, or insert the example."
              onChange={(e) => setRecipeText(e.target.value)}
              aria-label="Effect recipe JSON"
            />
            <div className="row wrap">
              <button onClick={() => setRecipeText(JSON.stringify(SAMPLE_RECIPE, null, 2))}>Insert example</button>
              <button className="primary" onClick={applyRecipe}>
                Check and apply
              </button>
            </div>
          </details>
        </Step>

        <Step id="step-room"           n={base + 3}
          title="Room around you"
          summary={count(p.room.items.length, 'item', 'items')}
          optional
          done={p.room.items.length > 0}
          open={openStep === 'room'}
          onOpen={() => toggle('room')}
        >
          <p className="hint">
            Place media around the viewer in the Room preview. The scanned picture marks the front.
          </p>
          <div className="row wrap">
            <FilePick label="Add image" accept="image/png,image/webp,image/jpeg" disabled={p.room.items.length >= MAX_ROOM_ITEMS} onFile={(f) => addMedia('image', 'room', f)} />
            <FilePick label="Add video" accept="video/mp4,video/webm" disabled={p.room.items.length >= MAX_ROOM_ITEMS} onFile={(f) => addMedia('video', 'room', f)} />
          </div>
          {p.room.items.map((it, i) => (
            <details
              key={it.id}
              className={'item' + (selectedItem === it.id ? ' selected' : '')}
              open={selectedItem === it.id || (selectedItem === null && i === p.room.items.length - 1)}
              onToggle={(e) => {
                if ((e.target as HTMLDetailsElement).open) setSelectedItem(it.id);
              }}
            >
              <summary>
                {it.kind === 'image' && urls[it.src] ? <img className="thumb" src={urls[it.src]} alt="" /> : <span className="thumb video">▶</span>}
                <span>{niceName(it.id)}</span>
              </summary>
              {it.kind === 'video' && <Check label="Play with sound" checked={it.sound} onChange={(v) => setItem(i, { sound: v })} />}
              <MotionFields motion={it.motion} onChange={(m) => setItem(i, { motion: m })} />
              <details className="fine">
                <summary>Exact position and size</summary>
                <Slider label="Angle" value={it.azimuth} min={-180} max={180} step={1} unit="°" onChange={(v) => setItem(i, { azimuth: v })} />
                <Slider label="Height" value={it.elevation} min={-80} max={80} step={1} unit="°" onChange={(v) => setItem(i, { elevation: v })} />
                <Slider label="Distance" value={it.distance} min={0.5} max={10} step={0.1} unit="m" onChange={(v) => setItem(i, { distance: v })} />
                <Slider label="Width" value={it.width} min={0.1} max={8} step={0.05} unit="m" onChange={(v) => setItem(i, { width: v })} />
                <Slider label="Opacity" value={it.opacity} min={0} max={1} step={0.01} onChange={(v) => setItem(i, { opacity: v })} />
                {it.kind === 'video' && (
                  <Check label="See-through video (colour left, mask right)" checked={it.alphaPacked} onChange={(v) => setItem(i, { alphaPacked: v })} />
                )}
              </details>
              <button className="danger" onClick={() => removeItem(i)}>
                Remove item
              </button>
            </details>
          ))}
        </Step>

        <div className="draft-foot">
          <span className="muted small">
            Media used: {mb(used)} of {mb(LIMITS.posterTotalBytes)}
          </span>
          <button
            className="danger"
            onClick={() => {
              if (window.confirm(`Delete “${p.title}” from this browser? This cannot be undone.`)) onDelete();
            }}
          >
            {p.unlisted ? 'Delete this gift' : 'Delete this poster'}
          </button>
        </div>
      </div>
      <aside className="draft-preview">
        <Preview
          poster={previewPoster}
          roomItems={previewRoomItems}
          selectedLayer={selectedLayer}
          onSelectLayer={setSelectedLayer}
          onLayerPatch={patchLayerById}
          drawingFor={drawingFor}
          onPathDrawn={(id, motion) => {
            const layer = latest.current.poster.layers.find((l) => l.id === id);
            if (layer) patchLayerById(id, { motion: { ...layer.motion, ...motion } });
            setDrawingFor(null);
          }}
          onDrawCancel={() => setDrawingFor(null)}
          selectedItem={selectedItem}
          onSelectItem={setSelectedItem}
          onItemPatch={patchItemById}
        />
      </aside>
      <aside className="draft-assistant">
        <AssistantPanel poster={p} files={draft.files} onApply={(next) => update({ poster: next })} />
      </aside>
    </div>
  );
}
