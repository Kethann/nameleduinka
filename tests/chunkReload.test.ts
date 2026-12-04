import { describe, expect, it, vi } from 'vitest';
import { reloadForNewBuild } from '../src/lib/chunkReload';

function memory() {
  const data = new Map<string, string>();
  return { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => { data.set(k, v); } };
}

describe('reload after a deploy removed old code files', () => {
  it('reloads once, then not again within 30 seconds, then again later', () => {
    const store = memory();
    const reload = vi.fn();
    expect(reloadForNewBuild(store, reload, 1_000_000)).toBe(true);
    expect(reloadForNewBuild(store, reload, 1_010_000)).toBe(false);
    expect(reloadForNewBuild(store, reload, 1_031_000)).toBe(true);
    expect(reload).toHaveBeenCalledTimes(2);
  });
  it('never reloads when it cannot remember, so there is no loop', () => {
    const reload = vi.fn();
    expect(reloadForNewBuild(null, reload)).toBe(false);
    const broken = { getItem: () => { throw new Error('blocked'); }, setItem: () => undefined };
    expect(reloadForNewBuild(broken, reload)).toBe(false);
    expect(reload).not.toHaveBeenCalled();
  });
  it('treats a stored time from the future (clock change) as old', () => {
    const store = memory();
    store.setItem('arx-chunk-reload-at', '9999999999999');
    const reload = vi.fn();
    expect(reloadForNewBuild(store, reload, 1_000)).toBe(true);
  });
});
