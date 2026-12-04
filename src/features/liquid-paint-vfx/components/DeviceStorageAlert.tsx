import { useEffect, useState } from 'react';
import { formatBytes } from '../../../content/storageMeter';
import { deviceStorage, type DeviceStorage } from '../../../lib/deviceStorage';

/** Warns once this device's space for saved projects is 90% used. Silent otherwise. */
export function DeviceStorageAlert({ refresh = 0 }: { refresh?: number }) {
  const [state, setState] = useState<DeviceStorage | null>(null);
  useEffect(() => { let on = true; void deviceStorage().then((s) => { if (on) setState(s); }); return () => { on = false; }; }, [refresh]);
  if (!state?.nearlyFull) return null;
  return <p className="lpv-storage-warn" role="alert">
    This device's storage is {Math.min(100, Math.round(state.share * 100))}% full. Only {formatBytes(Math.max(0, state.quota - state.used))} left for saved projects.
  </p>;
}
