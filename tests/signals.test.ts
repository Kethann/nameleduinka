import { afterEach, describe, expect, it, vi } from 'vitest';
import { anySignal, timeoutSignal } from '../src/lib/signals';

const nativeAny = (AbortSignal as unknown as { any?: unknown }).any;
const nativeTimeout = AbortSignal.timeout;
afterEach(() => {
  Object.assign(AbortSignal, { any: nativeAny, timeout: nativeTimeout });
  vi.useRealTimers();
});

describe('abort signals on older phones', () => {
  it('combines signals without AbortSignal.any', () => {
    Object.assign(AbortSignal, { any: undefined });
    const a = new AbortController(); const b = new AbortController();
    const both = anySignal([a.signal, b.signal]);
    expect(both.aborted).toBe(false);
    b.abort('stop');
    expect(both.aborted).toBe(true);
    expect(both.reason).toBe('stop');
    const already = new AbortController(); already.abort('early');
    expect(anySignal([new AbortController().signal, already.signal]).reason).toBe('early');
  });
  it('times out without AbortSignal.timeout', () => {
    vi.useFakeTimers();
    Object.assign(AbortSignal, { timeout: undefined });
    const signal = timeoutSignal(1000);
    vi.advanceTimersByTime(999); expect(signal.aborted).toBe(false);
    vi.advanceTimersByTime(1); expect(signal.aborted).toBe(true);
    expect((signal.reason as DOMException).name).toBe('TimeoutError');
  });
});
