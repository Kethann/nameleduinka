import type { CloudStorage } from '../../../content/cloudContract';
import { formatBytes, storageSegments, storageSummary } from '../../../content/storageMeter';

/** Online storage at a glance: one coloured block per project, and what is still free. */
export function StorageMeter({ storage }: { storage: CloudStorage }) {
  const summary = storageSummary(storage);
  const segments = storageSegments(storage);
  return <section className="lpv-storage" aria-label="Cloud storage">
    <div className="lpv-storage-head">
      <span>Cloud storage</span>
      <span>{summary.projects}</span>
    </div>
    <p className="lpv-storage-total"><strong>{summary.used}</strong> of {summary.capacity} used</p>
    <div className="lpv-storage-bar" role="img" aria-label={`${summary.used} of ${summary.capacity} used, ${summary.free} free`}>
      {segments.map((s) => <span key={s.key} style={{ width: `${s.percent}%`, background: s.color }} title={`${s.label}: ${formatBytes(s.bytes)}`} />)}
    </div>
    <ul className="lpv-storage-legend">
      {segments.map((s) => <li key={s.key}><i style={{ background: s.color }} /><span>{s.label}</span><b>{formatBytes(s.bytes)}</b></li>)}
      <li className="free"><i /><span>Free</span><b>{summary.free}</b></li>
    </ul>
    {!storage.measured && <small>Sizes could not be measured on this server.</small>}
    {summary.nearlyFull && <p className="lpv-storage-warn" role="alert">Storage {summary.percent}% full. Only {summary.free} left. Remove an online project you no longer need.</p>}
  </section>;
}
