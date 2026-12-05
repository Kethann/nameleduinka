import { useEffect, useState } from 'react';
import type { Draft } from '../../../content/drafts';
import { getCloudStorage, getCloudViews, listCloudProjects, publishCloudProject, removeCloudProject } from '../../../content/cloud';
import type { ProjectViews } from '../../../content/viewStats';
import { CLOUD_API, type CloudProject, type CloudStorage } from '../../../content/cloudContract';
import { StorageMeter } from './StorageMeter';

export function CloudPublishing({ draft, disabled, onBusy }: { draft?: Draft; disabled: boolean; onBusy: (busy: boolean) => void }) {
  const [projects, setProjects] = useState<CloudProject[]>([]);
  const [selected, setSelected] = useState('');
  const [ready, setReady] = useState(false);
  const [message, setMessage] = useState('Sign in and refresh to publish finalized projects.');
  const [busy, setBusy] = useState(false);
  const [storage, setStorage] = useState<CloudStorage | null>(null);
  // Storage is extra information: a failure here never blocks publishing.
  const [views, setViews] = useState<ProjectViews[] | null>(null);
  const refreshStorage = () => {
    void getCloudStorage().then(setStorage).catch(() => undefined);
    // Views are for the creator only (this panel sits behind Cloudflare Access); viewers never see them.
    void getCloudViews().then(setViews).catch(() => undefined);
  };
  useEffect(() => {
    let active = true;
    void listCloudProjects().then((items) => { if (active) { setProjects(items); setReady(true); setMessage('Online library ready. Published projects can be scanned on other devices.'); void refreshStorage(); } })
      .catch((error: Error) => { if (active) setMessage(error.message); });
    return () => { active = false; };
  }, []);
  const run = async (action: () => Promise<void>) => {
    setBusy(true); onBusy(true);
    try { await action(); }
    catch (error) { setReady(false); setMessage(error instanceof Error ? error.message : 'Could not reach cloud storage.'); }
    finally { setBusy(false); onBusy(false); }
  };
  const publish = () => run(async () => {
    if (!draft) return;
    const existing = projects.find((p) => p.id === draft.id);
    if (!window.confirm(`${existing ? 'Update' : 'Publish'} "${draft.poster.title}" online? Its picture, videos and layers will be publicly accessible.`)) return;
    setMessage('Uploading and checking files. Keep this page open…');
    const published = await publishCloudProject(draft, existing?.revision);
    setProjects((items) => [...items.filter((p) => p.id !== published.id), published]);
    setSelected(published.id);
    void refreshStorage();
    setMessage('Published online. Scan it from any phone.');
  });
  const remove = () => run(async () => {
    const project = projects.find((p) => p.id === selected);
    if (!project || !window.confirm(`Remove "${project.title}" from the public website and delete its cloud media? This cannot be undone. Local finalized projects stay in this browser.`)) return;
    await removeCloudProject(project);
    setProjects((items) => items.filter((p) => p.id !== project.id)); setSelected('');
    void refreshStorage();
    setMessage('Removed from the public website. Your local project was not deleted.');
  });
  return <details className="lpv-cloud-publishing" open>
    <summary>Publish online</summary>
    <small>Only kethanartzz@gmail.com can publish. Anyone can view.</small>
    <a className="lpv-editor-link" href={`${CLOUD_API}/session`} target="_blank" rel="noreferrer">Sign in to Cloudflare Access</a>
    <button type="button" className="lpv-btn-wide" disabled={disabled || busy} onClick={() => { void run(async () => {
      const items = await listCloudProjects(); setProjects(items); setReady(true); setMessage('Online library refreshed.'); void refreshStorage();
    }); }}>Refresh online list</button>
    <button type="button" className="lpv-btn-wide primary" disabled={disabled || busy || !ready || !draft} onClick={() => { void publish(); }}>
      {busy ? 'Please wait…' : projects.some((p) => p.id === draft?.id) ? 'Update published project' : 'Publish finalized project'}
    </button>
    <small role="status">{message}</small>
    {storage && <StorageMeter storage={storage} />}
    {views && !!projects.length && <ViewsList projects={projects} views={views} />}
    <small>As many projects as fit · up to 95 MB per project.</small>
    {!!projects.length && <>
      <label>Online projects<select aria-label="Online projects" value={selected} disabled={disabled || busy} onChange={(e) => setSelected(e.target.value)}>
        <option value="">Choose a published project</option>
        {projects.map((p) => <option key={p.id} value={p.id}>{p.title}</option>)}
      </select></label>
      <button type="button" className="lpv-btn-wide lpv-delete-project" disabled={disabled || busy || !selected} onClick={() => { void remove(); }}>Remove online project</button>
    </>}
  </details>;
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** Creator only: how often each published project was opened, and on what. */
function ViewsList({ projects, views }: { projects: CloudProject[]; views: ProjectViews[] }) {
  return <div className="lpv-views" aria-label="Views">
    <b>Views <small>(only you see this)</small></b>
    <ul>
      {projects.map((p) => {
        const v = views.find((x) => x.id === p.id);
        const total = v?.views ?? 0;
        const devices = v ? [
          v.devices.phone ? plural(v.devices.phone, 'phone') : '',
          v.devices.tablet ? plural(v.devices.tablet, 'tablet') : '',
          v.devices.desktop ? plural(v.devices.desktop, 'computer') : '',
        ].filter(Boolean).join(' · ') : '';
        const systems = v ? Object.entries(v.systems).filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1]).map(([k, n]) => `${k} ${n}`).join(' · ') : '';
        return <li key={p.id}>
          <span className="lpv-views-title">{p.title}</span>
          <span className="lpv-views-count">{plural(total, 'view')}</span>
          {total > 0 && <small>{devices}{systems ? ` — ${systems}` : ''}{v?.lastViewAt ? ` · last ${new Date(v.lastViewAt).toLocaleDateString()}` : ''}</small>}
        </li>;
      })}
    </ul>
  </div>;
}
