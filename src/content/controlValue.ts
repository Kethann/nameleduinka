/** Keep typed controls finite, bounded and on the same steps as their sliders. */
export function controlValue(text: string, current: number, min: number, max: number, step: number): number {
  if (!text.trim()) return current;
  const value = Number(text);
  if (!Number.isFinite(value)) return current;
  const bounded = Math.max(min, Math.min(max, value));
  const snapped = min + Math.round((bounded - min) / step) * step;
  return Number(Math.max(min, Math.min(max, snapped)).toFixed(6));
}
