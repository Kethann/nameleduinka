import type { GalleryViewMode } from '../../../content/gallerySettings';

export function GalleryModeSwitch({ mode, busy, notice, onChange }: {
  mode: GalleryViewMode; busy: boolean; notice: string; onChange: (mode: GalleryViewMode) => void;
}) {
  return <section className="lpv-mode-switch" aria-label="View mode">
    <div role="group" aria-label="Choose surroundings">
      <button type="button" aria-pressed={mode === 'camera'} disabled={busy} onClick={() => onChange('camera')}>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h4l2-3h4l2 3h4v13H4Z" /><circle cx="12" cy="13" r="4" /></svg>
        {busy ? 'Opening camera…' : 'Camera'}
      </button>
      <button type="button" aria-pressed={mode === 'hand'} onClick={() => onChange('hand')}>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 12V6a2 2 0 0 1 4 0v5-8a2 2 0 0 1 4 0v8-5a2 2 0 0 1 4 0v9c0 5-3 7-7 7-3 0-4-2-6-4l-4-5a2 2 0 0 1 3-3l2 2" /></svg>
        Hand
      </button>
    </div>
    <small role="status">{notice}</small>
  </section>;
}
