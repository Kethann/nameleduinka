import type { CloudStorage } from './cloudContract';

export function formatBytes(bytes: number): string {
  if (!(bytes > 0)) return '0 MB';
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  const mb = bytes / (1024 * 1024);
  if (mb < 1024) return `${mb < 10 ? mb.toFixed(1) : Math.round(mb)} MB`;
  return `${(mb / 1024).toFixed(2)} GB`;
}

export const STORAGE_COLORS = ['#f0a04b', '#e2634f', '#5cc0b5', '#8f7bf0', '#e8c95a', '#6aa6f0', '#d77fb8', '#9bd06a', '#c98d5a', '#7fd1e6'];
export interface StorageSegment { key: string; label: string; bytes: number; color: string; percent: number }

/**
 * Bar segments: one per project (largest first), then kept previous versions and
 * unfinished uploads. Every non-empty segment stays visible (at least 1%), and the
 * bar never claims more than 100%.
 */
export function storageSegments(s: CloudStorage): StorageSegment[] {
  const capacity = Math.max(1, s.capacity);
  const raw: Omit<StorageSegment, 'percent'>[] = [...s.projects]
    .sort((a, b) => b.bytes - a.bytes)
    .map((p, i) => ({ key: p.id, label: p.title, bytes: p.bytes, color: STORAGE_COLORS[i % STORAGE_COLORS.length]! }));
  const previous = s.projects.reduce((a, p) => a + p.previousBytes, 0);
  if (previous > 0) raw.push({ key: 'previous', label: 'Previous versions (kept briefly for safety)', bytes: previous, color: '#8a8178' });
  if (s.other > 0) raw.push({ key: 'other', label: 'Unfinished uploads (cleared automatically)', bytes: s.other, color: '#5d5650' });
  const shown = raw.filter((r) => r.bytes > 0);
  const percents = shown.map((r) => Math.max(1, (r.bytes / capacity) * 100));
  const total = percents.reduce((a, b) => a + b, 0);
  const scale = total > 100 ? 100 / total : 1;
  return shown.map((r, i) => ({ ...r, percent: percents[i]! * scale }));
}

export function storageSummary(s: CloudStorage): { used: string; capacity: string; free: string; projects: string; nearlyFull: boolean } {
  const free = Math.max(0, s.capacity - s.used);
  return {
    used: formatBytes(s.used), capacity: formatBytes(s.capacity), free: formatBytes(free),
    projects: `${s.projects.length} of ${s.projectLimit} projects`,
    nearlyFull: s.used / Math.max(1, s.capacity) > 0.85 || s.projects.length >= s.projectLimit,
  };
}
