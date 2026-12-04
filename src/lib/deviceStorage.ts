import { STORAGE_WARN_AT } from '../content/cloudContract';

/** This browser's own storage for saved projects: how much is used of what the device allows. */
export interface DeviceStorage { used: number; quota: number; share: number; nearlyFull: boolean }

export async function deviceStorage(): Promise<DeviceStorage | null> {
  try {
    const estimate = await navigator.storage?.estimate?.();
    if (!estimate?.quota) return null;
    const used = estimate.usage ?? 0;
    const share = used / estimate.quota;
    return { used, quota: estimate.quota, share, nearlyFull: share >= STORAGE_WARN_AT };
  } catch {
    return null; // not available (old browser, private mode): never block saving because of it
  }
}

/** False only when the device clearly has no room left for this many bytes. */
export async function fitsOnDevice(bytes: number): Promise<boolean> {
  const s = await deviceStorage();
  return !s || s.used + bytes <= s.quota;
}
