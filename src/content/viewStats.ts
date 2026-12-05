/**
 * Views count for published projects. Viewers send one small, anonymous "seen" note per opening
 * (device kind and system only: no IP, no name, no exact model). Only the creator can read the totals.
 * Plain TypeScript: shared by the browser, the Worker and the tests.
 */
export const DEVICE_KINDS = ['phone', 'tablet', 'desktop'] as const;
export const SYSTEMS = ['iOS', 'Android', 'Windows', 'macOS', 'Linux', 'Other'] as const;
export type DeviceKind = typeof DEVICE_KINDS[number];
export type SystemName = typeof SYSTEMS[number];
export interface ViewNote { device: DeviceKind; system: SystemName }
export interface ProjectViews {
  id: string;
  views: number;
  devices: Record<DeviceKind, number>;
  systems: Record<SystemName, number>;
  /** Milliseconds since 1970 of the last view, or 0. */
  lastViewAt: number;
}

export const emptyViews = (id: string): ProjectViews => ({
  id, views: 0, lastViewAt: 0,
  devices: { phone: 0, tablet: 0, desktop: 0 },
  systems: { iOS: 0, Android: 0, Windows: 0, macOS: 0, Linux: 0, Other: 0 },
});

/** Which kind of device and system this is, from what any browser tells every website. */
export function describeDevice(ua: string, touchPoints: number, shortSide: number): ViewNote {
  const iPad = /iPad/.test(ua) || (/Macintosh/.test(ua) && touchPoints > 1);
  const system: SystemName = /iPhone|iPod/.test(ua) || iPad ? 'iOS'
    : /Android/.test(ua) ? 'Android'
    : /Windows/.test(ua) ? 'Windows'
    : /Macintosh|Mac OS X/.test(ua) ? 'macOS'
    : /Linux|CrOS/.test(ua) ? 'Linux' : 'Other';
  const device: DeviceKind = /iPhone|iPod/.test(ua) || (/Android/.test(ua) && /Mobile/.test(ua)) ? 'phone'
    : iPad || /Android|Tablet/.test(ua) ? 'tablet'
    : touchPoints > 1 && shortSide > 0 && shortSide < 500 ? 'phone' : 'desktop';
  return { device, system };
}

/** A note from the network is only accepted when both values are known names. */
export function parseViewNote(input: unknown): ViewNote | null {
  const v = input as Partial<ViewNote> | null;
  if (!v || typeof v !== 'object') return null;
  if (!DEVICE_KINDS.includes(v.device as DeviceKind) || !SYSTEMS.includes(v.system as SystemName)) return null;
  return { device: v.device as DeviceKind, system: v.system as SystemName };
}

/** Add one view to a project's totals (older or damaged totals are repaired, never trusted blindly). */
export function addView(current: unknown, id: string, note: ViewNote, now: number): ProjectViews {
  const base = emptyViews(id);
  const c = current as Partial<ProjectViews> | null;
  const num = (x: unknown) => (typeof x === 'number' && Number.isFinite(x) && x >= 0 ? Math.floor(x) : 0);
  const out: ProjectViews = {
    id,
    views: num(c?.views),
    lastViewAt: num(c?.lastViewAt),
    devices: { ...base.devices },
    systems: { ...base.systems },
  };
  for (const k of DEVICE_KINDS) out.devices[k] = num(c?.devices?.[k]);
  for (const k of SYSTEMS) out.systems[k] = num(c?.systems?.[k]);
  out.views += 1;
  out.devices[note.device] += 1;
  out.systems[note.system] += 1;
  out.lastViewAt = now;
  return out;
}

const VIEW_KEY = 'arx-viewed:';
/** One opening counts once: the same project again within 30 minutes in this tab (Replay, re-scan) does not. */
export const VIEW_REPEAT_MS = 30 * 60 * 1000;

/** Send the anonymous view note. Never throws and never delays the experience. */
export function recordView(id: string): void {
  try {
    const key = VIEW_KEY + id;
    const last = Number(sessionStorage.getItem(key) ?? 0);
    if (Date.now() - last < VIEW_REPEAT_MS) return;
    sessionStorage.setItem(key, String(Date.now()));
  } catch { /* private mode: still count */ }
  const note = describeDevice(navigator.userAgent, navigator.maxTouchPoints || 0, Math.min(screen.width, screen.height));
  void fetch(new URL(`/api/views/${encodeURIComponent(id)}`, document.baseURI), {
    method: 'POST', keepalive: true, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(note),
  }).catch(() => undefined);
}
