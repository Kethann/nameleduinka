import Anthropic from '@anthropic-ai/sdk';
import { extractJson, LIBRARY_SPEC, RESPONSE_FORMAT } from './changes';

/**
 * AI providers for the creator assistant. The creator picks one:
 * - ollama: free open models running on your own computer (default)
 * - openai: any OpenAI-compatible server (LM Studio, OpenRouter, Groq, a vLLM box…)
 * - claude: Anthropic's Claude with your own API key
 * Settings (including any key) are stored only in this browser.
 */

export type ProviderKind = 'ollama' | 'openai' | 'claude';

export interface AiSettings {
  kind: ProviderKind;
  baseUrl: string;
  model: string;
  apiKey: string;
  /** Send the poster image and key video frames (needs a vision-capable model). */
  sendImages: boolean;
}

export const PROVIDER_DEFAULTS: Record<ProviderKind, Omit<AiSettings, 'kind' | 'apiKey' | 'sendImages'>> = {
  ollama: { baseUrl: 'http://localhost:11434', model: 'qwen2.5vl:7b' },
  openai: { baseUrl: 'http://localhost:1234/v1', model: '' },
  claude: { baseUrl: '', model: 'claude-opus-5-5' },
};

const STORAGE_KEY = 'poster-ar.ai-settings';

export function loadSettings(): AiSettings {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const s = JSON.parse(raw) as Partial<AiSettings>;
      if (s.kind && s.kind in PROVIDER_DEFAULTS) {
        return { ...PROVIDER_DEFAULTS[s.kind], apiKey: '', sendImages: true, ...s, kind: s.kind } as AiSettings;
      }
    }
  } catch {
    /* fall through to defaults */
  }
  return { kind: 'ollama', ...PROVIDER_DEFAULTS.ollama, apiKey: '', sendImages: true };
}

export function saveSettings(s: AiSettings) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(s));
}

export interface ChatTurn {
  role: 'user' | 'assistant';
  text: string;
}

export interface AiImage {
  /** e.g. "image/jpeg" */
  mime: 'image/jpeg' | 'image/png';
  base64: string;
  label: string;
}

export interface AskInput {
  /** The poster as the AI should see it (see posterForAi). */
  poster: unknown;
  /** Optional analysis summary (beats, moments, palette). */
  analysis?: unknown;
  images: AiImage[];
  history: ChatTurn[];
  instruction: string;
}

const SYSTEM = `You are the creative assistant inside a web AR poster editor. A printed poster is recognised by the
phone camera; its video plays on it, layers float at different depths, effects (particles, wet paint) play in sync
with the video, and a room of media surrounds the viewer. Help the creator by changing placement, motion and effects.
Be accurate: use the video timing, beats and the pictures you are given; place effects where things happen.

${LIBRARY_SPEC}

${RESPONSE_FORMAT}`;

function userPrompt(input: AskInput) {
  return [
    'CURRENT POSTER (JSON):',
    JSON.stringify(input.poster),
    input.analysis ? `\nVIDEO ANALYSIS (JSON):\n${JSON.stringify(input.analysis)}` : '',
    input.images.length ? `\nPICTURES: ${input.images.map((i) => i.label).join('; ')}` : '',
    `\nREQUEST: ${input.instruction}`,
  ].join('\n');
}

export interface AskResult {
  reply: string;
  changes: { recipe?: unknown; layers?: unknown[]; room?: unknown[] };
}

export async function ask(settings: AiSettings, input: AskInput, signal?: AbortSignal): Promise<AskResult> {
  const images = settings.sendImages ? input.images : [];
  const text =
    settings.kind === 'claude'
      ? await askClaude(settings, input, images, signal)
      : settings.kind === 'ollama'
        ? await askOllama(settings, input, images, signal)
        : await askOpenAI(settings, input, images, signal);
  const json = extractJson(text) as Record<string, unknown>;
  return {
    reply: typeof json.reply === 'string' ? json.reply : '(no reply text)',
    changes: {
      recipe: json.recipe ?? undefined,
      layers: Array.isArray(json.layers) ? json.layers : undefined,
      room: Array.isArray(json.room) ? json.room : undefined,
    },
  };
}

// ---- Claude (official SDK) -----------------------------------------------------

async function askClaude(settings: AiSettings, input: AskInput, images: AiImage[], signal?: AbortSignal): Promise<string> {
  if (!settings.apiKey) throw new Error('Add your Anthropic API key in the assistant settings.');
  const client = new Anthropic({
    apiKey: settings.apiKey,
    // The key is the creator's own, kept in their browser, sent only to Anthropic.
    dangerouslyAllowBrowser: true,
  });
  const messages: Anthropic.Beta.BetaMessageParam[] = input.history.map((t) => ({ role: t.role, content: t.text }));
  messages.push({
    role: 'user',
    content: [
      ...images.map(
        (img): Anthropic.Beta.BetaImageBlockParam => ({
          type: 'image',
          source: { type: 'base64', media_type: img.mime, data: img.base64 },
        }),
      ),
      { type: 'text', text: userPrompt(input) },
    ],
  });
  try {
    const response = await client.beta.messages.create(
      {
        model: settings.model || 'claude-opus-5-5',
        max_tokens: 16000,
        system: SYSTEM,
        messages,
        // If a request is declined by a safety classifier, retry on a suitable model.
        betas: ['server-side-fallback-2026-07-01'],
        fallbacks: 'default',
      },
      { signal },
    );
    if (response.stop_reason === 'refusal') {
      throw new Error('Claude declined this request. Try rephrasing it.');
    }
    const out = response.content
      .filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === 'text')
      .map((b) => b.text)
      .join('\n');
    if (!out) throw new Error('Claude returned no text.');
    return out;
  } catch (error) {
    if (error instanceof Anthropic.AuthenticationError) throw new Error('Your Anthropic API key was not accepted.');
    if (error instanceof Anthropic.RateLimitError) throw new Error('Claude is rate limited right now. Wait a moment and try again.');
    if (error instanceof Anthropic.BadRequestError) throw new Error('Claude rejected the request: ' + error.message);
    if (error instanceof Anthropic.APIConnectionError) throw new Error('Could not reach Claude. Check your connection.');
    throw error;
  }
}

// ---- Ollama (free, local, open models) ------------------------------------------

async function askOllama(settings: AiSettings, input: AskInput, images: AiImage[], signal?: AbortSignal): Promise<string> {
  const base = settings.baseUrl.replace(/\/+$/, '');
  const res = await safeFetch(
    `${base}/api/chat`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: settings.model,
        stream: false,
        format: 'json',
        options: { temperature: 0.2 },
        messages: [
          { role: 'system', content: SYSTEM },
          ...input.history.map((t) => ({ role: t.role, content: t.text })),
          { role: 'user', content: userPrompt(input), images: images.length ? images.map((i) => i.base64) : undefined },
        ],
      }),
      signal,
    },
    'Ollama',
  );
  const data = (await res.json()) as { message?: { content?: string }; error?: string };
  if (data.error) throw new Error('Ollama: ' + data.error);
  return data.message?.content ?? '';
}

export async function listOllamaModels(baseUrl: string): Promise<string[]> {
  const res = await safeFetch(`${baseUrl.replace(/\/+$/, '')}/api/tags`, {}, 'Ollama');
  const data = (await res.json()) as { models?: { name: string }[] };
  return (data.models ?? []).map((m) => m.name);
}

// ---- OpenAI-compatible servers --------------------------------------------------

async function askOpenAI(settings: AiSettings, input: AskInput, images: AiImage[], signal?: AbortSignal): Promise<string> {
  if (!settings.model) throw new Error('Enter the model name for your server.');
  const base = settings.baseUrl.replace(/\/+$/, '');
  const res = await safeFetch(
    `${base}/chat/completions`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(settings.apiKey ? { Authorization: `Bearer ${settings.apiKey}` } : {}),
      },
      body: JSON.stringify({
        model: settings.model,
        temperature: 0.2,
        messages: [
          { role: 'system', content: SYSTEM },
          ...input.history.map((t) => ({ role: t.role, content: t.text })),
          {
            role: 'user',
            content: [
              ...images.map((i) => ({ type: 'image_url', image_url: { url: `data:${i.mime};base64,${i.base64}` } })),
              { type: 'text', text: userPrompt(input) },
            ],
          },
        ],
      }),
      signal,
    },
    'The AI server',
  );
  const data = (await res.json()) as { choices?: { message?: { content?: string } }[]; error?: { message?: string } };
  if (data.error) throw new Error(data.error.message ?? 'AI server error');
  return data.choices?.[0]?.message?.content ?? '';
}

async function safeFetch(url: string, init: RequestInit, who: string): Promise<Response> {
  let res: Response;
  try {
    res = await fetch(url, init);
  } catch (e) {
    if ((e as { name?: string }).name === 'AbortError') throw e;
    const hint =
      who === 'Ollama'
        ? ` Start Ollama first. If this page is not on localhost, set OLLAMA_ORIGINS to this site's address (${location.origin}) and restart Ollama.`
        : ' Check the address, and that the server allows requests from this site (CORS).';
    throw new Error(`${who} is not reachable at ${new URL(url).origin}.${hint}`);
  }
  if (!res.ok) {
    let detail = '';
    try {
      detail = (await res.text()).slice(0, 300);
    } catch {
      /* ignore */
    }
    throw new Error(`${who} answered ${res.status}. ${detail}`);
  }
  return res;
}
