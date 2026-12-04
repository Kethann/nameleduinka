import { describe, expect, it } from 'vitest';
import { formatBytes, storageSegments, storageSummary } from '../src/content/storageMeter';
import type { CloudStorage } from '../src/content/cloudContract';

const MB = 1024 * 1024;
const base = (over: Partial<CloudStorage> = {}): CloudStorage => ({ used: 0, capacity: 500 * MB, projects: [], other: 0, measured: true, ...over });

describe('cloud storage meter', () => {
  it('formats sizes simply', () => {
    expect(formatBytes(0)).toBe('0 MB');
    expect(formatBytes(300)).toBe('1 KB');
    expect(formatBytes(5.5 * MB)).toBe('5.5 MB');
    expect(formatBytes(142 * MB)).toBe('142 MB');
    expect(formatBytes(2048 * MB)).toBe('2.00 GB');
  });
  it('shows one block per project, largest first, plus previous versions and leftovers', () => {
    const s = base({ used: 70 * MB, other: 2 * MB, projects: [
      { id: 'a', title: 'Small', bytes: 10 * MB, previousBytes: 0 },
      { id: 'b', title: 'Big', bytes: 40 * MB, previousBytes: 18 * MB }] });
    const seg = storageSegments(s);
    expect(seg.map((x) => x.key)).toEqual(['b', 'a', 'previous', 'other']);
    expect(seg[0]!.percent).toBeCloseTo(8, 5);
    expect(new Set(seg.map((x) => x.color)).size).toBe(4);
  });
  it('keeps tiny projects visible and never overflows the bar', () => {
    expect(storageSegments(base({ projects: [{ id: 'a', title: 'Tiny', bytes: 10, previousBytes: 0 }] }))[0]!.percent).toBe(1);
    const full = storageSegments(base({ capacity: 10, projects: Array.from({ length: 10 }, (_, i) => ({ id: `${i}`, title: `${i}`, bytes: 5, previousBytes: 0 })) }));
    expect(full.reduce((a, x) => a + x.percent, 0)).toBeCloseTo(100, 6);
    expect(storageSegments(base({ projects: [{ id: 'empty', title: 'Empty', bytes: 0, previousBytes: 0 }] }))).toEqual([]);
  });
  it('summarises used, free and project count, and warns when nearly full', () => {
    const s = storageSummary(base({ used: 100 * MB, projects: [{ id: 'a', title: 'A', bytes: 100 * MB, previousBytes: 0 }] }));
    expect(s).toMatchObject({ used: '100 MB', capacity: '500 MB', free: '400 MB', projects: '1 project', percent: 20, nearlyFull: false });
    // Warns from 90% full, not before; no project count limit.
    expect(storageSummary(base({ used: 440 * MB })).nearlyFull).toBe(false);
    expect(storageSummary(base({ used: 450 * MB }))).toMatchObject({ nearlyFull: true, percent: 90 });
    expect(storageSummary(base({ used: 10 * MB, projects: Array.from({ length: 40 }, (_, i) => ({ id: `${i}`, title: `${i}`, bytes: 1, previousBytes: 0 })) }))).toMatchObject({ projects: '40 projects', nearlyFull: false });
    expect(storageSummary(base({ used: 600 * MB })).free).toBe('0 MB');
  });
});
