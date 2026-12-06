import { useEffect, useMemo, useRef, useState } from 'react';
import { deleteDraft, duplicateDraft, listDrafts, renameDraft, type Draft } from '../../../content/drafts';
import { getCloudViews, listCloudProjects } from '../../../content/cloud';
import type { CloudProject } from '../../../content/cloudContract';
import type { ProjectViews } from '../../../content/viewStats';
import { buildContentPack } from '../../../content/exportPack';
import { DeviceStorageAlert } from './DeviceStorageAlert';
import { Icon } from './Icon';

type Sort = 'recent' | 'name';

/** "Edited 3 hours ago", in plain words. */
export function editedAgo(time: number, now = Date.now()): string {
  const s = Math.max(0, Math.round((now - time) / 1000));
  if (s < 60) return 'Edited just now';
  const m = Math.round(s / 60);
  if (m < 60) return `Edited ${m} minute${m === 1 ? '' : 's'} ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `Edited ${h} hour${h === 1 ? '' : 's'} ago`;
  const d = Math.round(h / 24);
  if (d < 30) return `Edited ${d} day${d === 1 ? '' : 's'} ago`;
  return `Edited ${new Date(time).toLocaleDateString()}`;
}

/** What a project holds, in a few words: "2 videos · 3 photos · 1 text". */
function contents(draft: Draft): string {
  const g = draft.poster.gallery;
  if (!g) return 'Older studio project';
  const parts: string[] = [];
  const add = (n: number, one: string) => { if (n) parts.push(`${n} ${one}${n === 1 ? '' : 's'}`); };
  add(g.clips.length, 'video'); add(g.photos.length, 'photo'); add(g.texts.length, 'text');
  add(g.settings.roomDecor?.length ?? 0, 'room item');
  return parts.join(' · ') || 'No layers yet';
}

/**
 * The creator's front page: every project saved in this browser (newest first), with its picture, what it
 * holds, whether it is online and how often it was viewed. Open, rename, copy, download or delete one, or
 * start a new project. Online status and views appear only when the online library can be reached.
 */
export function CreatorHome({ onOpen, onNew }: { onOpen: (id: string) => void; onNew: () => void }) {
  const [drafts, setDrafts] = useState<Draft[] | null>(null);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<Sort>('recent');
  const [online, setOnline] = useState<CloudProject[] | null>(null);
  const [views, setViews] = useState<ProjectViews[] | null>(null);
  const [menu, setMenu] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<{ id: string; title: string } | null>(null);
  const thumbs = useRef(new Map<string, string>());

  const reload = async () => {
    try { setDrafts(await listDrafts()); setError(''); }
    catch (e) { setDrafts([]); setError(e instanceof Error ? e.message : 'Could not read saved projects.'); }
  };
  useEffect(() => {
    void reload();
    // Extra information only: when the online library is unreachable (not signed in), nothing breaks.
    void listCloudProjects().then(setOnline).catch(() => setOnline(null));
    void getCloudViews().then(setViews).catch(() => setViews(null));
    const urls = thumbs.current;
    return () => { for (const url of urls.values()) URL.revokeObjectURL(url); urls.clear(); };
  }, []);
  // Close the open "more" menu with Escape or a tap elsewhere.
  useEffect(() => {
    if (!menu) return;
    const close = (event: Event) => {
      if (event instanceof KeyboardEvent && event.key !== 'Escape') return;
      if (event.type === 'pointerdown' && (event.target as Element | null)?.closest?.('.lpv-project-menu')) return;
      setMenu(null);
    };
    window.addEventListener('keydown', close);
    window.addEventListener('pointerdown', close);
    return () => { window.removeEventListener('keydown', close); window.removeEventListener('pointerdown', close); };
  }, [menu]);

  const thumb = (draft: Draft) => {
    const blob = draft.files[draft.poster.image];
    if (!blob) return undefined;
    const key = `${draft.id}:${draft.updatedAt}`;
    let url = thumbs.current.get(key);
    if (!url) { url = URL.createObjectURL(blob); thumbs.current.set(key, url); }
    return url;
  };

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = (drafts ?? []).filter((d) => !q || d.poster.title.toLowerCase().includes(q));
    return sort === 'name' ? [...list].sort((a, b) => a.poster.title.localeCompare(b.poster.title))
      : [...list].sort((a, b) => b.updatedAt - a.updatedAt);
  }, [drafts, query, sort]);
  const onlineIds = new Set((online ?? []).map((p) => p.id));
  const viewsOf = (id: string) => views?.find((v) => v.id === id)?.views ?? 0;
  const totalViews = (views ?? []).filter((v) => drafts?.some((d) => d.id === v.id)).reduce((sum, v) => sum + v.views, 0);

  const run = async (work: () => Promise<void>) => {
    setBusy(true); setMenu(null);
    try { await work(); } catch (e) { setMessage(e instanceof Error ? e.message : 'Something went wrong. Try again.'); }
    finally { setBusy(false); }
  };
  const duplicate = (draft: Draft) => run(async () => {
    const copy = await duplicateDraft(draft.id);
    await reload();
    setMessage(`Copied as "${copy.poster.title}". Both use the same scan picture: change the copy's picture before publishing both.`);
  });
  const remove = (draft: Draft) => run(async () => {
    if (!window.confirm(`Delete "${draft.poster.title}" and its media from this browser? This cannot be undone. Published copies are not removed.`)) return;
    await deleteDraft(draft.id);
    await reload();
    setMessage(`"${draft.poster.title}" deleted from this browser.`);
  });
  const download = (list: Draft[], name: string) => run(async () => {
    const blob = await buildContentPack(list);
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a'); link.href = url; link.download = name; link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 30000);
    setMessage('Content pack downloaded: the picture, media and settings in one file. Publishing online is a separate step.');
  });
  const saveName = () => {
    if (!renaming) return;
    const { id, title } = renaming;
    void run(async () => { await renameDraft(id, title); setRenaming(null); await reload(); setMessage('Renamed.'); });
  };

  return (
    <main className="lpv-creator-home" aria-labelledby="creator-home-title">
      <header className="lpv-home-head">
        <div className="lpv-home-brand"><span className="lpv-start-mark" aria-hidden="true">◈</span><span>Creator</span></div>
        <a className="lpv-glass-btn" href="#/" title="Open the public website, as viewers see it"><Icon name="eye" size={16} />Public site</a>
      </header>

      <section className="lpv-home-hero">
        <div>
          <h1 id="creator-home-title">Your projects</h1>
          <p>{drafts === null ? 'Loading…' : drafts.length
            ? `${drafts.length} project${drafts.length === 1 ? '' : 's'} in this browser${online ? ` · ${drafts.filter((d) => onlineIds.has(d.id)).length} online` : ''}${views && totalViews ? ` · ${totalViews} view${totalViews === 1 ? '' : 's'}` : ''}`
            : 'Make a picture come alive: people scan it and your videos, photos and words play around it.'}</p>
        </div>
        <button type="button" className="lpv-home-new" onClick={onNew} disabled={busy}><Icon name="plus" size={18} />New project</button>
      </section>

      {error && <p className="lpv-home-error" role="alert">{error}</p>}
      {message && <p className="lpv-home-message" role="status">{message}</p>}

      {drafts !== null && drafts.length === 0 && !error && <section className="lpv-home-empty" aria-label="How it works">
        <ol>
          <li><Icon name="image" size={20} /><b>Upload the picture</b><span>The poster, photo or print people will scan.</span></li>
          <li><Icon name="layers" size={20} /><b>Add layers and decorate</b><span>Videos, photos, words, frames and a photo wall.</span></li>
          <li><Icon name="cloud" size={20} /><b>Finalize and publish</b><span>Save it, then scan it from any phone.</span></li>
        </ol>
        <button type="button" className="lpv-home-new" onClick={onNew}><Icon name="plus" size={18} />Start your first project</button>
      </section>}

      {!!drafts?.length && <>
        <div className="lpv-home-tools">
          <input type="search" placeholder="Search projects" aria-label="Search projects" value={query} onChange={(e) => setQuery(e.target.value)} />
          <select aria-label="Sort projects" value={sort} onChange={(e) => setSort(e.target.value as Sort)}>
            <option value="recent">Recently edited</option><option value="name">Name</option>
          </select>
        </div>
        {!shown.length && <p className="lpv-home-message">No project matches “{query}”.</p>}
        <ul className="lpv-project-grid" aria-label="Saved projects">
          {shown.map((draft) => {
            const usable = !!draft.poster.gallery;
            const isOnline = onlineIds.has(draft.id);
            const url = thumb(draft);
            return <li key={draft.id} className={`lpv-project-card${usable ? '' : ' is-old'}`} data-project-id={draft.id}>
              <button type="button" className="lpv-project-open" disabled={!usable || busy} onClick={() => onOpen(draft.id)}
                aria-label={`Open ${draft.poster.title}`}>
                <span className="lpv-project-thumb">{url ? <img src={url} alt="" loading="lazy" decoding="async" /> : <Icon name="image" size={28} />}</span>
              </button>
              <div className="lpv-project-info">
                {renaming?.id === draft.id
                  ? <form className="lpv-project-rename" onSubmit={(e) => { e.preventDefault(); saveName(); }}>
                    <input aria-label="Project name" maxLength={80} value={renaming.title} autoFocus
                      onChange={(e) => setRenaming({ id: draft.id, title: e.target.value })} onKeyDown={(e) => { if (e.key === 'Escape') setRenaming(null); }} />
                    <button type="submit" className="lpv-chip active" disabled={busy}>Save</button>
                    <button type="button" className="lpv-chip" onClick={() => setRenaming(null)}>Cancel</button>
                  </form>
                  : <b className="lpv-project-title" title={draft.poster.title}>{draft.poster.title}</b>}
                <small>{contents(draft)}</small>
                <small>{editedAgo(draft.updatedAt)}</small>
                <div className="lpv-project-badges">
                  {isOnline ? <span className="lpv-badge is-online">Online{views ? ` · ${viewsOf(draft.id)} view${viewsOf(draft.id) === 1 ? '' : 's'}` : ''}</span>
                    : <span className="lpv-badge">This browser</span>}
                  {!usable && <span className="lpv-badge">Older format</span>}
                </div>
              </div>
              <div className="lpv-project-actions">
                <button type="button" className="lpv-chip active" disabled={!usable || busy} onClick={() => onOpen(draft.id)}>Open</button>
                <div className="lpv-project-menu">
                  <button type="button" className="lpv-chip" aria-label={`More for ${draft.poster.title}`} aria-haspopup="menu"
                    aria-expanded={menu === draft.id} disabled={busy} onClick={() => setMenu(menu === draft.id ? null : draft.id)}>•••</button>
                  {menu === draft.id && <div role="menu" className="lpv-project-menu-list">
                    {usable && <button type="button" role="menuitem" onClick={() => { setMenu(null); setRenaming({ id: draft.id, title: draft.poster.title }); }}>Rename</button>}
                    {usable && <button type="button" role="menuitem" onClick={() => { void duplicate(draft); }}>Duplicate</button>}
                    <button type="button" role="menuitem" onClick={() => { void download([draft], `${draft.poster.title.replace(/[^\w-]+/g, '-').slice(0, 40) || 'project'}.zip`); }}>Download content pack</button>
                    <button type="button" role="menuitem" className="is-danger" onClick={() => { void remove(draft); }}>Delete</button>
                  </div>}
                </div>
              </div>
            </li>;
          })}
        </ul>
        <footer className="lpv-home-foot">
          <button type="button" className="lpv-btn-sm" disabled={busy} onClick={() => { void download(drafts, 'arx-content-pack.zip'); }}>
            <Icon name="cloud" size={16} />Download all (content pack)</button>
          <DeviceStorageAlert refresh={drafts.length} />
        </footer>
      </>}
    </main>
  );
}
