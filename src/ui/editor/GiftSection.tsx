import { studioVideo } from '../../content/schema';
import { useMemo, useState, type ReactNode } from 'react';
import type { Draft } from '../../content/drafts';
import { compileTarget, detailReport } from '../../content/targets';
import { firstFrame, makeGiftCard, nfcSupported, printCard, writeNfc } from '../../gift/card';
import { Messages } from './fields';

const SITE_KEY = 'poster-ar.gift-site';

/** The address printed on cards: the published site, not the local dev server. */
function defaultSite() {
  return localStorage.getItem(SITE_KEY) ?? location.host;
}

export function giftLink(site: string, id: string) {
  const clean = site.replace(/^https?:\/\//, '').replace(/\/+$/, '');
  const base = /^(localhost|127\.|\d+\.\d+\.\d+\.\d+)/.test(clean) ? `${location.protocol}//${clean}` : `https://${clean}`;
  // Keep the app's path (e.g. when hosted in a sub-folder) on this site's own links.
  const path = clean === location.host ? location.pathname : '/';
  return `${base}${path}#/gift/${id}`;
}

interface Props {
  draft: Draft;
  getLatest: () => Draft;
  update: (patch: Partial<Draft>) => void;
  cardUrl: string | undefined;
  /** The video upload control (owned by the parent, which runs the checks). */
  videoPicker: ReactNode;
}

function seedFrom(id: string) {
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 16777619);
  return h >>> 0;
}

export function GiftSection({ draft, getLatest, update, cardUrl, videoPicker }: Props) {
  const p = draft.poster;
  const gift = p.gift ?? { message: '', from: '' };
  const [site, setSite] = useState(defaultSite);
  const [busy, setBusy] = useState<number | null>(null);
  const [msg, setMsg] = useState<{ errors: string[]; warnings: string[]; info?: string }>({ errors: [], warnings: [] });
  const link = giftLink(site, p.id);
  const hasVideo = !!draft.files[studioVideo(p).src];
  const hasCard = !!draft.files[p.image] && !!draft.target;

  const detail = useMemo(() => {
    try {
      return draft.target ? detailReport(draft.target) : null;
    } catch {
      return null;
    }
  }, [draft.target]);

  const setGift = (patch: Partial<typeof gift>) => {
    const cur = getLatest();
    update({ poster: { ...cur.poster, gift: { ...(cur.poster.gift ?? { message: '', from: '' }), ...patch } } });
  };

  async function makeCard() {
    const cur = getLatest();
    const video = cur.files[studioVideo(cur.poster).src];
    if (!video) return;
    setMsg({ errors: [], warnings: [] });
    setBusy(0);
    try {
      const { canvas, aspect } = await firstFrame(video);
      const shortLink = link.replace(/^https?:\/\//, '');
      const { png, layout } = await makeGiftCard({
        frame: canvas,
        videoAspect: aspect,
        message: cur.poster.gift?.message ?? '',
        from: cur.poster.gift?.from ?? '',
        link: shortLink,
        seed: seedFrom(cur.id),
      });
      setBusy(5);
      const { data } = await compileTarget(png, (pct) => setBusy(5 + pct * 0.95));
      const path = `${cur.id}/card.png`;
      const now = getLatest();
      const files = { ...now.files };
      if (now.poster.image && now.poster.image !== path) delete files[now.poster.image];
      files[path] = png;
      update({
        files,
        target: data,
        poster: { ...now.poster, image: path, aspect: layout.aspect, video: { ...studioVideo(now.poster), rect: layout.rect } },
      });
      const report = detailReport(data);
      setMsg({
        errors: [],
        warnings: report.level === 'good' ? [] : [report.message],
        info: 'Card ready. Print it (postcard size or larger), keep it flat, and check it scans before you give it.',
      });
    } catch (e) {
      setMsg({ errors: ['Could not make the card: ' + (e instanceof Error ? e.message : String(e))], warnings: [] });
    } finally {
      setBusy(null);
    }
  }

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(link);
      setMsg({ errors: [], warnings: [], info: 'Link copied.' });
    } catch {
      setMsg({ errors: ['Copy failed. Select the link and copy it by hand.'], warnings: [] });
    }
  }

  async function nfc() {
    setMsg({ errors: [], warnings: [], info: 'Hold an NFC tag to the back of your phone…' });
    try {
      await writeNfc(link);
      setMsg({ errors: [], warnings: [], info: 'Link written to the tag. Stick it on the gift.' });
    } catch (e) {
      setMsg({ errors: ['Writing the tag failed: ' + (e instanceof Error ? e.message : String(e))], warnings: [] });
    }
  }

  return (
    <div className="gift-section">
      <p className="hint">
        Record a personal video. The app makes a unique card; when the receiver points a phone at it, your video plays on the
        card. For an object, put the link on an NFC tag and stick it on the gift.
      </p>

      <h4>1. Your video</h4>
      <p className="hint">MP4, up to 60 seconds and 24 MB. Its first frame is printed on the card.</p>
      {videoPicker}

      <h4>2. Message</h4>
      <div className="field">
        <label htmlFor="gift-message">Message on the card</label>
        <input
          id="gift-message"
          maxLength={140}
          value={gift.message}
          placeholder="Happy birthday, Sam!"
          onChange={(e) => setGift({ message: e.target.value })}
        />
      </div>
      <div className="field">
        <label htmlFor="gift-from">From</label>
        <input id="gift-from" maxLength={60} value={gift.from} placeholder="Alex" onChange={(e) => setGift({ from: e.target.value })} />
      </div>
      <div className="field">
        <label htmlFor="gift-site">Website address printed on the card</label>
        <input
          id="gift-site"
          value={site}
          onChange={(e) => {
            setSite(e.target.value);
            localStorage.setItem(SITE_KEY, e.target.value);
          }}
        />
        <span className="muted small">Use your published address (for example poster-ar.pages.dev).</span>
      </div>

      <h4>3. Card</h4>
      <div className="row wrap">
        <button className="primary" disabled={!hasVideo || busy !== null} onClick={() => void makeCard()}>
          {hasCard ? 'Make the card again' : 'Make gift card'}
        </button>
        {!hasVideo && <span className="muted small">Add your video first.</span>}
      </div>
      {busy !== null && (
        <div className="progress" role="progressbar" aria-valuenow={Math.round(busy)} aria-valuemin={0} aria-valuemax={100}>
          <div style={{ width: `${busy}%` }} />
          <span>Making the card… {Math.round(busy)}%</span>
        </div>
      )}
      {hasCard && cardUrl && (
        <div className="gift-card-row">
          <img className="gift-card" src={cardUrl} alt="Your gift card" />
          <div className="gift-actions">
            {detail && (
              <p className={'msg ' + (detail.level === 'good' ? 'ok' : detail.level === 'fair' ? 'warn' : 'error')}>
                Recognition: {detail.level}
              </p>
            )}
            <button
              onClick={() => {
                try {
                  printCard(draft.files[p.image]!, p.title);
                } catch (e) {
                  setMsg({ errors: [e instanceof Error ? e.message : String(e)], warnings: [] });
                }
              }}
            >
              Print card
            </button>
            <a className="button-link" href={cardUrl} download={`${p.title || 'gift'}-card.png`}>
              Download card
            </a>
          </div>
        </div>
      )}

      <h4>4. Share</h4>
      <div className="field">
        <label htmlFor="gift-link">Private gift link</label>
        <div className="row">
          <input id="gift-link" readOnly value={link} style={{ flex: 1 }} onFocus={(e) => e.target.select()} />
          <button onClick={() => void copyLink()}>Copy</button>
        </div>
      </div>
      <div className="row wrap">
        <a className="button-link" href={`#/gift/${p.id}`} target="_blank" rel="noreferrer">
          Try it on this device
        </a>
        {nfcSupported() ? (
          <button onClick={() => void nfc()}>Write link to NFC tag</button>
        ) : (
          <span className="muted small">NFC tags: write the link with Chrome on Android, or a free NFC app on iPhone.</span>
        )}
      </div>
      <p className="muted small">
        Before sending, publish it: Download content pack, unzip into <code>public/</code>, then deploy. The gift is not listed
        with your posters; only people with the link (or the card) can open it.
      </p>
      <Messages errors={msg.errors} warnings={msg.warnings} info={msg.info} />
    </div>
  );
}
