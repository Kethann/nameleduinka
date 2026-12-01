import type { ReactNode } from 'react';

/** One step of the creator. Only one step is open at a time, so the page stays short. */
export function Step(props: {
  /** Element id, for the shortcut bar. */
  id?: string;
  n: number;
  title: string;
  /** Shown when closed: what is in this step, or what is left to do. */
  summary?: string;
  done: boolean;
  optional?: boolean;
  open: boolean;
  onOpen: () => void;
  onNext?: () => void;
  children: ReactNode;
}) {
  const { id, n, title, summary, done, optional, open, onOpen, onNext, children } = props;
  return (
    <section id={id} className={'step' + (open ? ' open' : '') + (done ? ' done' : '')}>
      <button type="button" className="step-head" aria-expanded={open} onClick={onOpen}>
        <span className="step-n" aria-label={done ? 'Done' : `Step ${n}`}>
          {done ? '✓' : n}
        </span>
        <span className="step-title">{title}</span>
        <span className="step-summary">{summary ?? (optional ? 'Optional' : '')}</span>
      </button>
      {open && (
        <div className="step-body">
          {children}
          {onNext && (
            <div className="step-next">
              <button type="button" onClick={onNext}>
                Next step
              </button>
            </div>
          )}
        </div>
      )}
    </section>
  );
}

/** "layer-2" → "Layer 2", "cutout-1" → "Cut-out 1", "item-3" → "Item 3". */
export function niceName(id: string): string {
  const m = /^(layer|cutout|item)-(\d+)$/.exec(id);
  if (!m) return id;
  const word = m[1] === 'cutout' ? 'Cut-out' : m[1] === 'item' ? 'Item' : 'Layer';
  return `${word} ${m[2]}`;
}
