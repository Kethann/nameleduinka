/**
 * Play order of a gallery's flying layers. Keys look like "video:0", "photo:2", "text:1".
 * The creator drags rows to set the order; anything not in the saved order (new
 * uploads, older projects) follows in the default interleaved order.
 */
export type LayerKind = 'video' | 'photo' | 'text';
export interface LayerRef { kind: LayerKind; index: number }
export type LayerCounts = Record<LayerKind, number>;
export const LAYER_KEY = /^(video|photo|text):(\d{1,2})$/;

export const layerKey = (ref: LayerRef) => `${ref.kind}:${ref.index}`;

/** Default order: interleave the kinds (v0, p0, t0, v1, p1, …) so a mixed stack alternates. */
export function defaultLayerOrder(counts: LayerCounts): LayerRef[] {
  const lists = (['video', 'photo', 'text'] as const).map((kind) =>
    Array.from({ length: counts[kind] }, (_, index) => ({ kind, index })));
  const out: LayerRef[] = [];
  for (let round = 0; lists.some((list) => round < list.length); round++) {
    for (const list of lists) if (round < list.length) out.push(list[round]!);
  }
  return out;
}

/** The creator's saved order, cleaned: unknown, out-of-range or repeated keys are dropped; missing layers are appended. */
export function orderedLayers(counts: LayerCounts, saved: readonly string[] = []): LayerRef[] {
  const seen = new Set<string>();
  const out: LayerRef[] = [];
  for (const key of saved) {
    const m = LAYER_KEY.exec(key);
    if (!m || seen.has(key)) continue;
    const ref = { kind: m[1] as LayerKind, index: Number(m[2]) };
    if (ref.index >= counts[ref.kind]) continue;
    seen.add(key); out.push(ref);
  }
  for (const ref of defaultLayerOrder(counts)) if (!seen.has(layerKey(ref))) out.push(ref);
  return out;
}

/** Keep the saved order valid after a layer is removed: later layers of that kind shift down by one. */
export function removeFromOrder(saved: readonly string[], kind: LayerKind, index?: number): string[] {
  return saved.flatMap((key) => {
    const m = LAYER_KEY.exec(key);
    if (!m || m[1] !== kind) return [key];
    const i = Number(m[2]);
    if (index === undefined || i === index) return [];
    return [i > index ? `${kind}:${i - 1}` : key];
  });
}

/** Move one entry of a list to another position. */
export function moveItem<T>(list: readonly T[], from: number, to: number): T[] {
  const next = [...list];
  if (from < 0 || from >= next.length) return next;
  const [item] = next.splice(from, 1);
  next.splice(Math.max(0, Math.min(next.length, to)), 0, item!);
  return next;
}
