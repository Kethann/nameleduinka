import { describe, expect, it } from 'vitest';
import { LOADING_WORDS, LoadingWords, shuffledOrder } from '../src/lib/loadingWords';

function memory() {
  const data = new Map<string, string>();
  return { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => { data.set(k, v); } };
}
function seeded(seed: number) {
  return () => { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 4294967296; };
}

describe('art loading words', () => {
  it('has 50 different art words, all ending in -ing', () => {
    expect(LOADING_WORDS).toHaveLength(50);
    expect(new Set(LOADING_WORDS).size).toBe(50);
    for (const word of LOADING_WORDS) expect(word).toMatch(/^[A-Z][a-z]+ing$/);
  });
  it('shuffles every word exactly once', () => {
    const order = shuffledOrder(50, seeded(7));
    expect([...order].sort((a, b) => a - b)).toEqual(Array.from({ length: 50 }, (_, i) => i));
    expect(order).not.toEqual(Array.from({ length: 50 }, (_, i) => i));
  });
  it('continues where the last scan stopped, even after closing and reopening', () => {
    const store = memory();
    const first = new LoadingWords(store, seeded(3));
    const firstScan = Array.from({ length: 15 }, () => first.take());
    const reopened = new LoadingWords(store, seeded(99));
    const secondScan = Array.from({ length: 35 }, () => reopened.take());
    const all = [...firstScan, ...secondScan];
    expect(new Set(all).size).toBe(50); // words 16..50 follow 1..15 with no repeats
  });
  it('starts a fresh shuffle after all 50 without showing the same word twice in a row', () => {
    const words = new LoadingWords(memory(), seeded(11));
    const seen = Array.from({ length: 200 }, () => words.take());
    for (let i = 1; i < seen.length; i++) expect(seen[i]).not.toBe(seen[i - 1]);
    expect(new Set(seen.slice(50, 100)).size).toBe(50);
  });
  it('ignores damaged saved data and still works without storage', () => {
    const store = memory();
    store.setItem('arx-loading-words', '{"order":[1,1,1],"next":2}');
    expect(LOADING_WORDS).toContain(new LoadingWords(store).take());
    expect(LOADING_WORDS).toContain(new LoadingWords(null).take());
  });
});
