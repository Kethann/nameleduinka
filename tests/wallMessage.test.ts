import { describe, expect, it, vi } from 'vitest';
import { WALL_MESSAGE_LIMIT, wrapWallMessage } from '../src/content/wallMessage';
import { WallMessage } from '../src/features/liquid-paint-vfx/engine/wallMessage';
import { DEFAULT_VFX_SETTINGS } from '../src/features/liquid-paint-vfx/types';

describe('wall handwriting layout', () => {
  const measure = (s: string) => Array.from(s).length * 10;
  it('wraps words, newlines, empty lines and long unbroken text without losing characters', () => {
    expect(wrapWallMessage('Happy birthday\n\nLove you', measure, 90)).toEqual(['Happy', 'birthday', '', 'Love you']);
    expect(wrapWallMessage('abcdefghijk', measure, 40)).toEqual(['abcd', 'efgh', 'ijk']);
    expect(wrapWallMessage('🌷🌷🌷', measure, 20)).toEqual(['🌷🌷', '🌷']);
    expect(wrapWallMessage('', measure, 20)).toEqual(['']);
  });
  it('bounds pasted input', () => {
    const lines = wrapWallMessage('x'.repeat(10000), measure, 80);
    expect(lines.join('')).toHaveLength(WALL_MESSAGE_LIMIT);
    expect(lines.every((line) => measure(line) <= 80)).toBe(true);
  });
  it('uses a single wall decal, updates placement and safely cancels a late font load', async () => {
    let loaded!: () => void;
    const context = { clearRect: vi.fn(), measureText: (s: string) => ({ width: s.length * 30 }),
      save: vi.fn(), translate: vi.fn(), rotate: vi.fn(), fillText: vi.fn(), restore: vi.fn() };
    vi.stubGlobal('document', {
      createElement: () => ({ width: 0, height: 0, getContext: () => context }),
      fonts: { load: () => new Promise<void>((resolve) => { loaded = resolve; }) },
    });
    try {
      const message = new WallMessage(DEFAULT_VFX_SETTINGS);
      expect(message.mesh.visible).toBe(false);
      message.update({ ...DEFAULT_VFX_SETTINGS, wallMessage: 'For you', messageSide: 'right' });
      expect(message.mesh.visible).toBe(true);
      expect(message.mesh.position.x).toBeGreaterThan(1.3);
      expect(context.fillText).toHaveBeenCalledWith('For you', 0, 0);
      const dispose = vi.spyOn(message.mesh.geometry, 'dispose');
      message.dispose();
      message.dispose();
      const calls = context.clearRect.mock.calls.length;
      loaded();
      await Promise.resolve();
      expect(context.clearRect).toHaveBeenCalledTimes(calls);
      expect(dispose).toHaveBeenCalledTimes(1);
    } finally { vi.unstubAllGlobals(); }
  });
});
