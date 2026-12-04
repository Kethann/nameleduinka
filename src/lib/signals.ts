/**
 * AbortSignal helpers that also work on older phones (AbortSignal.any needs
 * iOS 17.4 / Chrome 116; AbortSignal.timeout needs iOS 16 / Chrome 103).
 */
export function timeoutSignal(ms: number): AbortSignal {
  if (typeof AbortSignal.timeout === 'function') return AbortSignal.timeout(ms);
  const controller = new AbortController();
  setTimeout(() => controller.abort(new DOMException('The operation timed out.', 'TimeoutError')), ms);
  return controller.signal;
}

export function anySignal(signals: AbortSignal[]): AbortSignal {
  const native = (AbortSignal as typeof AbortSignal & { any?: (s: AbortSignal[]) => AbortSignal }).any;
  if (typeof native === 'function') return native.call(AbortSignal, signals);
  const controller = new AbortController();
  const stop = (signal: AbortSignal) => {
    controller.abort(signal.reason);
    for (const s of signals) s.removeEventListener('abort', onAbort);
  };
  function onAbort(this: AbortSignal) { stop(this); }
  for (const s of signals) {
    if (s.aborted) { stop(s); break; }
    s.addEventListener('abort', onAbort, { once: true });
  }
  return controller.signal;
}
