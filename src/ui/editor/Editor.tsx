import { useCallback, useEffect, useRef, useState } from 'react';
import { deleteDraft, draftProblems, listDrafts, saveDraft, type Draft } from '../../content/drafts';
import { buildContentPack } from '../../content/exportPack';
import { giftId } from '../../gift/card';
import { isPhotoDemo, loadPhotoDemo, PHOTO_CREDIT } from '../../content/photoDemo';
import { DraftEditor } from './DraftEditor';
import './editor.css';

/** Plan limit for one creator. */
const MAX_POSTERS = 5;

function slugify(title: string) {
  return (
    title
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 40) || 'poster'
  );
}

function emptyDraft(title: string, taken: Set<string>, gift = false): Draft {
  const base = slugify(title);
  let id = gift ? giftId() : base;
  for (let i = 2; taken.has(id); i++) id = gift ? giftId() : `${base}-${i}`;
  return {
    id,
    poster: {
      id,
      title,
      image: '',
      aspect: 1.5,
      video: { src: '', loop: true },
      unlisted: gift,
      gift: gift ? { message: '', from: '' } : undefined,
      layers: [],
      room: { items: [] },
    },
    files: {},
    target: null,
    updatedAt: Date.now(),
  };
}

type SaveState = 'saved' | 'saving' | 'error';

export default function Editor() {
  const [drafts, setDrafts] = useState<Draft[] | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [save, setSave] = useState<SaveState>('saved');
  const [exporting, setExporting] = useState(false);
  const [importingPhoto, setImportingPhoto] = useState(false);
  const photoBusy = useRef(false);
  const timers = useRef(new Map<string, number>());
  const pending = useRef(new Map<string, Draft>());

  useEffect(() => {
    listDrafts()
      .then((d) => {
        setDrafts(d);
        setSelected(d[0]?.id ?? null);
      })
      .catch((e) => {
        setError(e instanceof Error ? e.message : String(e));
        setDrafts([]);
      });
  }, []);

  const flush = useCallback(async (id: string) => {
    const d = pending.current.get(id);
    if (!d) return;
    pending.current.delete(id);
    const t = timers.current.get(id);
    if (t) window.clearTimeout(t);
    timers.current.delete(id);
    try {
      await saveDraft(d);
      if (pending.current.size === 0) setSave('saved');
    } catch (e) {
      setSave('error');
      setError('Saving failed: ' + (e instanceof Error ? e.message : String(e)));
    }
  }, []);

  // Save shortly after the last change, so slider drags do not hammer storage.
  const onChange = useCallback(
    (d: Draft) => {
      setDrafts((all) => (all ? all.map((x) => (x.id === d.id ? d : x)) : all));
      pending.current.set(d.id, d);
      setSave('saving');
      const t = timers.current.get(d.id);
      if (t) window.clearTimeout(t);
      timers.current.set(d.id, window.setTimeout(() => void flush(d.id), 400));
    },
    [flush],
  );

  // Save anything pending before leaving the editor or closing the tab.
  useEffect(() => {
    const flushAll = () => {
      for (const id of [...pending.current.keys()]) void flush(id);
    };
    window.addEventListener('pagehide', flushAll);
    return () => {
      window.removeEventListener('pagehide', flushAll);
      flushAll();
    };
  }, [flush]);

  async function create(gift = false) {
    if (!drafts) return;
    if (drafts.length >= MAX_POSTERS) {
      setError(`You can have up to ${MAX_POSTERS} posters and gifts. Delete one to make room.`);
      return;
    }
    const title = window.prompt(gift ? 'Who is the gift for?' : 'Poster title', gift ? 'A gift for you' : 'My poster')?.trim();
    if (!title) return;
    const d = emptyDraft(title.slice(0, 120), new Set(drafts.map((x) => x.id)), gift);
    try {
      await saveDraft(d);
      setDrafts([...drafts, d]);
      setSelected(d.id);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  async function importPhoto() {
    if (!drafts || photoBusy.current) return;
    const existing = drafts.find(isPhotoDemo);
    if (existing) { setSelected(existing.id); return; }
    if (drafts.length >= MAX_POSTERS) {
      setError('Delete a poster to make room for the photo demo.');
      return;
    }
    photoBusy.current = true;
    setImportingPhoto(true);
    setError(null);
    try {
      const d = await loadPhotoDemo(new Set(drafts.map((x) => x.id)));
      await saveDraft(d);
      setDrafts((all) => [...(all ?? []), d]);
      setSelected(d.id);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      photoBusy.current = false;
      setImportingPhoto(false);
    }
  }

  async function remove(id: string) {
    const t = timers.current.get(id);
    if (t) window.clearTimeout(t);
    timers.current.delete(id);
    pending.current.delete(id);
    try {
      await deleteDraft(id);
      const rest = (drafts ?? []).filter((d) => d.id !== id);
      setDrafts(rest);
      setSelected(rest[0]?.id ?? null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  async function exportPack() {
    if (!drafts) return;
    setExporting(true);
    setError(null);
    try {
      for (const id of [...pending.current.keys()]) await flush(id);
      const blob = await buildContentPack(drafts);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'poster-content-pack.zip';
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 10000);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setExporting(false);
    }
  }

  const current = drafts?.find((d) => d.id === selected) ?? null;
  const readyCount = drafts?.filter((d) => draftProblems(d).length === 0).length ?? 0;

  return (
    <div className="editor">
      <header className="editor-top">
        <a href="#/" className="link">
          ← Scanner
        </a>
        <h1>Creator</h1>
        <a href="#/editor/gallery" className="button-link">Gallery &amp; VFX tools</a>
        <span className={'save ' + save} aria-live="polite">
          {save === 'saved' ? 'Saved on this device' : save === 'saving' ? 'Saving…' : 'Not saved'}
        </span>
      </header>
      {error && (
        <p className="msg error banner" role="alert">
          {error}{' '}
          <button className="ghost-text" onClick={() => setError(null)}>
            Dismiss
          </button>
        </p>
      )}
      <div className="editor-body">
        <nav className="draft-list" aria-label="Your posters">
          {drafts === null && <p className="muted">Loading…</p>}
          {drafts?.map((d) => {
            const ready = draftProblems(d).length === 0;
            return (
              <button key={d.id} aria-current={d.id === selected} className="draft-tab" onClick={() => setSelected(d.id)}>
                <span>
                  {d.poster.unlisted ? '🎁 ' : ''}
                  {d.poster.title || d.id}
                </span>
                <span className={'dot ' + (ready ? 'ready' : 'todo')} title={ready ? 'Ready' : 'Not finished'} />
              </button>
            );
          })}
          <button className="primary" onClick={() => void create()} disabled={!drafts || importingPhoto || drafts.length >= MAX_POSTERS}>
            + New poster
          </button>
          <button onClick={() => void create(true)} disabled={!drafts || importingPhoto || drafts.length >= MAX_POSTERS}>
            🎁 New gift
          </button>
          <button onClick={() => void importPhoto()} disabled={!drafts || importingPhoto}
            data-testid="photo-demo" aria-busy={importingPhoto}>
            {importingPhoto ? 'Loading photo…' : 'Try real photo'}
          </button>
          <p className="muted small">
            {drafts?.length ?? 0} of {MAX_POSTERS} posters
          </p>
          <hr />
          <a className="button-link" href={current?.poster.gallery ? '#/' : './?source=drafts#/scan'} aria-disabled={readyCount === 0}>
            Scan my drafts{readyCount ? ` (${readyCount})` : ''}
          </a>
          <button onClick={exportPack} disabled={exporting || readyCount === 0}>
            {exporting ? 'Packing…' : 'Download content pack'}
          </button>
          <p className="muted small">
            To publish, unzip the pack into the site's <code>public/</code> folder (replacing <code>content/</code>) and
            deploy.
          </p>
        </nav>
        <main className="draft-area">
          {current && isPhotoDemo(current) && (
            <aside className="photo-demo-guide" aria-label="Photo demo guide">
              <div>
                <strong>A real photo, brought to life</strong>
                <p>Tap Replay reveal. Picture colours flow out as ink. Try different flows and sizes in Video.</p>
                <details>
                  <summary>About this demo &amp; how to scan</summary>
                  <p>The 8-second silent clip gently zooms this photograph; it is not filmed footage.
                    The palette-coloured streams and forward lift are live effects. A free model estimated the photo's depth; this is not a full 3D scene.
                    Adjust or remove the relief in Picture → Make it 3D.</p>
                  <p>Open the original picture on another screen or print it. On this device, choose Scan my drafts and point the camera at it.</p>
                  <p>Photo by <a href={PHOTO_CREDIT} target="_blank" rel="noreferrer">Marlon Martinez / Pexels</a>.</p>
                </details>
              </div>
              <a className="button-link" href={`${import.meta.env.BASE_URL}demo/photo/picture.jpg`} target="_blank" rel="noreferrer">
                Open scan picture
              </a>
            </aside>
          )}
          {current ? (
            current.poster.gallery ? <section className="panel">
              <h2>{current.poster.title}</h2>
              <p>This finalized gallery uses the same saved media and settings in Viewer.</p>
              <p>Open Gallery &amp; VFX tools and choose it under Reopen saved gallery to make corrections.</p>
              <div className="row wrap">
                <a className="button-link" href="#/editor/gallery">Edit gallery</a>
                <a className="button-link" href="#/">Open Viewer</a>
                <button onClick={() => void remove(current.id)}>Delete gallery</button>
              </div>
            </section> : <DraftEditor key={current.id} draft={current} onChange={onChange} onDelete={() => void remove(current.id)} />
          ) : (
            drafts && (
              <div className="empty">
                <h2>Make your first poster</h2>
                <p className="muted">Upload the poster image and its video, then add layers, effects and a room.</p>
                <div className="row wrap" style={{ justifyContent: 'center' }}>
                  <button className="primary big" onClick={() => void create()}>
                    + New poster
                  </button>
                  <button className="big" onClick={() => void create(true)}>
                    🎁 New gift
                  </button>
                </div>
              </div>
            )
          )}
        </main>
      </div>
    </div>
  );
}
