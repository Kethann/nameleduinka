/**
 * Art words shown one after another while a scan loads ("Sketching…",
 * "Glazing…"). They are shuffled once, then shown in that order; the place is
 * remembered, so the next scan continues where the last one stopped. After
 * all 50, a new shuffle starts.
 */
export const LOADING_WORDS = [
  'Sketching', 'Doodling', 'Inking', 'Etching', 'Brushing', 'Blending', 'Glazing', 'Gilding', 'Framing', 'Shading',
  'Tinting', 'Stippling', 'Dabbing', 'Swirling', 'Layering', 'Mixing', 'Weaving', 'Sculpting', 'Chiselling', 'Moulding',
  'Carving', 'Burnishing', 'Varnishing', 'Polishing', 'Priming', 'Smudging', 'Marbling', 'Embossing', 'Stencilling', 'Collaging',
  'Printing', 'Developing', 'Focusing', 'Composing', 'Curating', 'Daydreaming', 'Imagining', 'Musing', 'Wondering', 'Shimmering',
  'Glimmering', 'Glowing', 'Colouring', 'Unfolding', 'Blooming', 'Unveiling', 'Awakening', 'Conjuring', 'Crafting', 'Sparkling',
] as const;

const KEY = 'arx-loading-words';
interface Store { getItem(key: string): string | null; setItem(key: string, value: string): void }
interface Saved { order: number[]; next: number }

/** Fisher–Yates shuffle of 0..n-1. */
export function shuffledOrder(n: number, random: () => number = Math.random): number[] {
  const order = Array.from({ length: n }, (_, i) => i);
  for (let i = n - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [order[i], order[j]] = [order[j]!, order[i]!];
  }
  return order;
}

function valid(saved: unknown, n: number): saved is Saved {
  if (!saved || typeof saved !== 'object') return false;
  const { order, next } = saved as Saved;
  return Array.isArray(order) && order.length === n && new Set(order).size === n
    && order.every((i) => Number.isInteger(i) && i >= 0 && i < n) && Number.isInteger(next) && next >= 0 && next <= n;
}

/** A word sequence that survives closing the scanner (and reloads, when storage works). */
export class LoadingWords {
  private state: Saved;
  constructor(private readonly store: Store | null, private readonly random: () => number = Math.random, private readonly words: readonly string[] = LOADING_WORDS) {
    let saved: unknown = null;
    try { saved = JSON.parse(store?.getItem(KEY) ?? 'null'); } catch { saved = null; }
    this.state = valid(saved, words.length) ? saved : { order: shuffledOrder(words.length, random), next: 0 };
  }

  /** The next word, in the shuffled order; reshuffles after the last one without repeating the same word twice in a row. */
  take(): string {
    if (this.state.next >= this.words.length) {
      const last = this.state.order[this.words.length - 1];
      let order = shuffledOrder(this.words.length, this.random);
      if (order[0] === last && order.length > 1) order = [...order.slice(1), order[0]!];
      this.state = { order, next: 0 };
    }
    const word = this.words[this.state.order[this.state.next]!]!;
    this.state = { ...this.state, next: this.state.next + 1 };
    try { this.store?.setItem(KEY, JSON.stringify(this.state)); } catch { /* keeps going in memory */ }
    return word;
  }
}

let shared: LoadingWords | null = null;
/** One sequence for the whole page, so every scan continues the same list. */
export function loadingWords(): LoadingWords {
  if (!shared) {
    let store: Store | null = null;
    try { store = window.localStorage; } catch { store = null; }
    shared = new LoadingWords(store);
  }
  return shared;
}
