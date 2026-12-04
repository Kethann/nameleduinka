import { studioVideo } from '../../content/schema';
import { useEffect, useRef, useState } from 'react';
import { applyChanges, posterForAi } from '../../ai/changes';
import {
  ask,
  listOllamaModels,
  loadSettings,
  PROVIDER_DEFAULTS,
  saveSettings,
  type AiImage,
  type AiSettings,
  type ChatTurn,
  type ProviderKind,
} from '../../ai/providers';
import { analyzeVideo } from '../../analysis/analyzeVideo';
import { recipeFromAnalysis } from '../../analysis/recipeFromAnalysis';
import type { Poster } from '../../content/schema';

interface Props {
  poster: Poster;
  files: Record<string, Blob>;
  onApply: (poster: Poster) => void;
}

interface LogEntry {
  role: 'user' | 'assistant' | 'note';
  text: string;
}

const PROVIDER_LABEL: Record<ProviderKind, string> = {
  ollama: 'Ollama (free, on this computer)',
  openai: 'OpenAI-compatible server (LM Studio, OpenRouter…)',
  claude: 'Claude (your Anthropic API key)',
};

const EXAMPLES = [
  'Add embers where the fire appears, flying towards the viewer on the big hits',
  'Make the star float slowly and move it in front, top right',
  'Spread the room items evenly around the viewer',
];

/** A JPEG of a still image or a video frame, small enough to send to an AI. */
async function toJpeg(source: CanvasImageSource, w: number, h: number): Promise<string> {
  const scale = Math.min(1, 512 / Math.max(w, h));
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w * scale));
  c.height = Math.max(1, Math.round(h * scale));
  c.getContext('2d')!.drawImage(source, 0, 0, c.width, c.height);
  return c.toDataURL('image/jpeg', 0.8).split(',')[1]!;
}

async function videoFrames(file: Blob, times: number[]): Promise<AiImage[]> {
  const url = URL.createObjectURL(file);
  const v = document.createElement('video');
  v.muted = true;
  v.preload = 'auto';
  v.src = url;
  try {
    await new Promise<void>((res, rej) => {
      v.onloadeddata = () => res();
      v.onerror = () => rej(new Error('video'));
    });
    const out: AiImage[] = [];
    for (const t of times) {
      v.currentTime = Math.min(Math.max(0, t), Math.max(0, v.duration - 0.05));
      await new Promise<void>((res) => (v.onseeked = () => res()));
      out.push({ mime: 'image/jpeg', base64: await toJpeg(v, v.videoWidth, v.videoHeight), label: `video frame at ${t.toFixed(1)} s` });
    }
    return out;
  } finally {
    URL.revokeObjectURL(url);
    v.removeAttribute('src');
    v.load();
  }
}

export function AssistantPanel({ poster, files, onApply }: Props) {
  const [settings, setSettings] = useState<AiSettings>(loadSettings);
  const [showSettings, setShowSettings] = useState(false);
  const [models, setModels] = useState<string[]>([]);
  const [log, setLog] = useState<LogEntry[]>([]);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  /** The poster before and after the last AI change. Undo is offered only while nothing else has changed since. */
  const [undo, setUndo] = useState<{ before: Poster; after: Poster } | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  // The reply can take a while; apply it to the poster as it is then, so edits made meanwhile are kept.
  const latestPoster = useRef(poster);
  latestPoster.current = poster;
  const context = useRef<{ key: string; analysis: unknown; frames: AiImage[] } | null>(null);
  const logEnd = useRef<HTMLDivElement>(null);

  // Effects must return nothing: newer browsers make scroll methods return a
  // Promise, which React would mistake for a cleanup function.
  useEffect(() => {
    saveSettings(settings);
  }, [settings]);
  useEffect(() => {
    void logEnd.current?.scrollIntoView({ block: 'nearest' });
  }, [log]);
  useEffect(() => () => abortRef.current?.abort(), []);

  const set = (patch: Partial<AiSettings>) => setSettings((s) => ({ ...s, ...patch }));

  async function refreshModels() {
    try {
      const m = await listOllamaModels(settings.baseUrl);
      setModels(m);
      if (m.length && !m.includes(settings.model)) set({ model: m[0]! });
      if (!m.length) setLog((l) => [...l, { role: 'note', text: 'Ollama is running but has no models. Run: ollama pull qwen2.5vl:7b' }]);
    } catch (e) {
      setLog((l) => [...l, { role: 'note', text: e instanceof Error ? e.message : String(e) }]);
    }
  }

  /** Analysis and pictures for the AI, computed once per video. */
  async function gatherContext(): Promise<{ analysis: unknown; frames: AiImage[] }> {
    const video = files[studioVideo(poster).src];
    const image = files[poster.image];
    const key = `${studioVideo(poster).src}|${video?.size}|${poster.image}|${image?.size}`;
    if (context.current?.key === key) return context.current;
    let analysis: unknown = null;
    const frames: AiImage[] = [];
    if (image) {
      const bmp = await createImageBitmap(image);
      frames.push({ mime: 'image/jpeg', base64: await toJpeg(bmp, bmp.width, bmp.height), label: 'the printed poster' });
      bmp.close();
    }
    if (video) {
      const a = await analyzeVideo(video);
      const { moments } = recipeFromAnalysis(a);
      analysis = {
        duration: Math.round(a.duration * 100) / 100,
        beats: a.beats.slice(0, 120),
        loudest: a.peaks,
        sceneCuts: a.cuts,
        palette: a.palette,
        moments,
        brightestSpots: a.frames
          .filter((_, i) => i % 5 === 0)
          .map((f) => ({ t: f.t, u: +f.hotU.toFixed(2), v: +f.hotV.toFixed(2), warmth: +f.warmth.toFixed(2) })),
      };
      const times = (a.peaks.length ? a.peaks : [a.duration * 0.25, a.duration * 0.5, a.duration * 0.75]).slice(0, 3);
      frames.push(...(await videoFrames(video, times)));
    }
    context.current = { key, analysis, frames };
    return context.current;
  }

  async function send(text: string) {
    const instruction = text.trim();
    if (!instruction || busy) return;
    setInput('');
    setLog((l) => [...l, { role: 'user', text: instruction }]);
    const controller = new AbortController();
    abortRef.current = controller;
    try {
      setBusy('Looking at your poster and video…');
      const ctx = await gatherContext();
      setBusy(`Asking ${settings.kind === 'claude' ? 'Claude' : settings.model || 'the model'}…`);
      const history: ChatTurn[] = log
        .filter((e): e is LogEntry & { role: 'user' | 'assistant' } => e.role !== 'note')
        .slice(-8)
        .map((e) => ({ role: e.role, text: e.text }));
      const result = await ask(
        settings,
        { poster: posterForAi(poster), analysis: ctx.analysis, images: ctx.frames, history, instruction },
        controller.signal,
      );
      const now = latestPoster.current;
      const outcome = applyChanges(now, result.changes);
      const entries: LogEntry[] = [{ role: 'assistant', text: result.reply }];
      if (outcome.applied.length) {
        setUndo({ before: now, after: outcome.poster });
        onApply(outcome.poster);
        entries.push({ role: 'note', text: 'Applied: ' + outcome.applied.join(', ') });
      }
      if (outcome.rejected.length) entries.push({ role: 'note', text: 'Not applied (failed checks): ' + outcome.rejected.slice(0, 6).join(' · ') });
      setLog((l) => [...l, ...entries]);
    } catch (e) {
      if ((e as { name?: string }).name !== 'AbortError') {
        setLog((l) => [...l, { role: 'note', text: e instanceof Error ? e.message : String(e) }]);
      }
    } finally {
      setBusy(null);
      abortRef.current = null;
    }
  }

  return (
    <section className="card assistant" id="ai-helper">
      <div className="row">
        <h3 style={{ flex: 1 }}>AI helper</h3>
        <button className="ghost-text" onClick={() => setShowSettings((v) => !v)} aria-expanded={showSettings}>
          {showSettings ? 'Hide settings' : 'Settings'}
        </button>
      </div>
      <p className="muted small">
        Describe a change to your layout or effects. Changes are checked and can be undone.
      </p>

      {showSettings && (
        <div className="assistant-settings">
          <div className="field">
            <label htmlFor="ai-kind">Model provider</label>
            <select
              id="ai-kind"
              value={settings.kind}
              onChange={(e) => {
                const kind = e.target.value as ProviderKind;
                setSettings((s) => ({ ...s, kind, ...PROVIDER_DEFAULTS[kind], apiKey: kind === s.kind ? s.apiKey : '' }));
              }}
            >
              {(Object.keys(PROVIDER_LABEL) as ProviderKind[]).map((k) => (
                <option key={k} value={k}>
                  {PROVIDER_LABEL[k]}
                </option>
              ))}
            </select>
          </div>
          {settings.kind !== 'claude' && (
            <div className="field">
              <label htmlFor="ai-url">Server address</label>
              <input id="ai-url" value={settings.baseUrl} onChange={(e) => set({ baseUrl: e.target.value })} />
            </div>
          )}
          <div className="field">
            <label htmlFor="ai-model">Model</label>
            <div className="row">
              <input
                id="ai-model"
                list="ai-models"
                value={settings.model}
                onChange={(e) => set({ model: e.target.value })}
                style={{ flex: 1 }}
              />
              {settings.kind === 'ollama' && <button onClick={() => void refreshModels()}>Find models</button>}
            </div>
            <datalist id="ai-models">
              {models.map((m) => (
                <option key={m} value={m} />
              ))}
            </datalist>
          </div>
          {settings.kind !== 'ollama' && (
            <div className="field">
              <label htmlFor="ai-key">{settings.kind === 'claude' ? 'Anthropic API key' : 'API key (if your server needs one)'}</label>
              <input id="ai-key" type="password" autoComplete="off" value={settings.apiKey} onChange={(e) => set({ apiKey: e.target.value })} />
              <span className="muted small">Stored only in this browser and sent only to that provider.</span>
            </div>
          )}
          <label className="field check">
            <input type="checkbox" checked={settings.sendImages} onChange={(e) => set({ sendImages: e.target.checked })} />
            Send the poster and key frames (needs a vision model, e.g. qwen2.5vl, llama3.2-vision, gemma3, Claude)
          </label>
          {settings.kind === 'ollama' && (
            <p className="muted small">
              Free: install Ollama, then run <code>ollama pull qwen2.5vl:7b</code>. Paid: Claude uses your own API key.
            </p>
          )}
        </div>
      )}

      <div className="chat" aria-live="polite">
        {log.length === 0 && (
          <details className="fine">
            <summary>Try an example</summary>
            <div className="examples">
              {EXAMPLES.map((ex) => (
                <button key={ex} className="example" onClick={() => setInput(ex)}>
                  {ex}
                </button>
              ))}
            </div>
          </details>
        )}
        {log.map((e, i) => (
          <p key={i} className={'chat-' + e.role}>
            {e.text}
          </p>
        ))}
        {busy && <p className="chat-note">{busy}</p>}
        <div ref={logEnd} />
      </div>

      <div className="row">
        <textarea
          className="chat-input"
          rows={2}
          value={input}
          placeholder="Describe a change…"
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            // Not while an input method is composing a word (Chinese, Japanese, Korean keyboards).
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              void send(input);
            }
          }}
          aria-label="Message to the AI assistant"
        />
        {busy ? (
          <button onClick={() => abortRef.current?.abort()}>Stop</button>
        ) : (
          <button className="primary" disabled={!input.trim()} onClick={() => void send(input)}>
            Send
          </button>
        )}
      </div>
      {undo && undo.after === poster && (
        <button
          onClick={() => {
            onApply(undo.before);
            setUndo(null);
            setLog((l) => [...l, { role: 'note', text: 'Undone.' }]);
          }}
        >
          Undo last AI change
        </button>
      )}
    </section>
  );
}
