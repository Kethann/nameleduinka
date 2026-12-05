import { afterEach, describe, expect, it, vi } from 'vitest';
import { EditHistory } from '../src/content/editHistory';

describe('creator edit history', () => {
  afterEach(() => vi.unstubAllGlobals());
  it('restores independent snapshots without retaining mutable references', () => {
    const history = new EditHistory<{ position: { x: number } }>();
    const state = { position: { x: 1 } };
    history.record(state, 'position', 0);
    state.position.x = 9;
    expect(history.undo()).toEqual({ position: { x: 1 } });
    expect(history.canUndo).toBe(false);
  });
  it('falls back safely when an older browser has no structuredClone', () => {
    vi.stubGlobal('structuredClone', undefined);
    const history = new EditHistory<{ settings: { scale: number } }>();
    const state = { settings: { scale: 1 } };
    history.record(state, 'size', 0);
    state.settings.scale = 2;
    expect(history.undo()).toEqual({ settings: { scale: 1 } });
  });
  it('groups continuous input but separates controls and later edits', () => {
    const history = new EditHistory<number>();
    history.record(0, 'size', 0); history.record(1, 'size', 100);
    history.record(2, 'position', 200); history.record(3, 'position', 900);
    expect(history.undo()).toBe(3);
    expect(history.undo()).toBe(2);
    expect(history.undo()).toBe(0);
    expect(history.undo()).toBeUndefined();
  });
  it('starts a fresh step after undo and bounds retained edits', () => {
    const history = new EditHistory<number>(2);
    history.record(0, 'x', 0); history.record(1, 'y', 1); history.record(2, 'z', 2);
    expect(history.undo()).toBe(2);
    history.record(4, 'z', 3);
    expect(history.undo()).toBe(4);
    expect(history.undo()).toBe(1);
    expect(history.undo()).toBeUndefined();
  });
  it('clears at media and project boundaries', () => {
    const history = new EditHistory<number>();
    history.record(1, 'x'); history.clear();
    expect(history.canUndo).toBe(false);
    expect(history.undo()).toBeUndefined();
  });
});
