import { useId, type ReactNode } from 'react';
import { MOTION_PRESETS, type Motion } from '../../content/schema';

export function Slider(props: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  unit?: string;
  onChange: (v: number) => void;
}) {
  const id = useId();
  const { label, value, min, max, step, unit, onChange } = props;
  const set = (raw: string) => {
    const n = Number(raw);
    if (raw.trim() === '' || !Number.isFinite(n)) return;
    onChange(Math.min(max, Math.max(min, n)));
  };
  return (
    <div className="field slider">
      <label htmlFor={id}>{label}</label>
      <input id={id} type="range" min={min} max={max} step={step} value={value} onChange={(e) => set(e.target.value)} />
      <input
        type="number"
        aria-label={`${label} value`}
        min={min}
        max={max}
        step={step}
        value={Number(value.toFixed(4))}
        onChange={(e) => set(e.target.value)}
      />
      {unit && <span className="unit">{unit}</span>}
    </div>
  );
}

export function Check(props: { label: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="field check">
      <input type="checkbox" checked={props.checked} onChange={(e) => props.onChange(e.target.checked)} />
      {props.label}
    </label>
  );
}

const PRESET_LABELS: Record<Motion['preset'], string> = {
  none: 'None',
  float: 'Float (up and down)',
  drift: 'Drift (side to side)',
  scale: 'Scale (pulse)',
  fade: 'Fade',
  flyIn: 'Fly in',
  path: 'Hand-drawn path',
};

export function MotionFields({
  motion,
  onChange,
  onDrawPath,
}: {
  motion: Motion;
  onChange: (m: Motion) => void;
  /** Start drawing a path in the preview. */
  onDrawPath?: () => void;
}) {
  const id = useId();
  const set = (patch: Partial<Motion>) => onChange({ ...motion, ...patch });
  return (
    <div className="motion">
      <div className="field">
        <label htmlFor={id}>Motion</label>
        <select id={id} value={motion.preset} onChange={(e) => set({ preset: e.target.value as Motion['preset'] })}>
          {MOTION_PRESETS.map((p) => (
            <option key={p} value={p}>
              {PRESET_LABELS[p]}
            </option>
          ))}
        </select>
      </div>
      {onDrawPath && (
        <button type="button" className="draw-btn" onClick={onDrawPath}>
          ✍ {motion.preset === 'path' && motion.path?.length ? 'Redraw path' : 'Draw a path'}
        </button>
      )}
      {motion.preset === 'path' && !motion.path?.length && (
        <p className="muted small">Press “Draw a path”, then drag on the poster in the preview. Your speed is kept.</p>
      )}
      {motion.preset !== 'none' && (
        <>
          <Slider label="Start" value={motion.start} min={0} max={60} step={0.1} unit="s" onChange={(v) => set({ start: v })} />
          <Slider label="Duration" value={motion.duration} min={0.1} max={20} step={0.1} unit="s" onChange={(v) => set({ duration: v })} />
          {motion.preset !== 'path' && (
            <Slider label="Amount" value={motion.amount} min={0} max={2} step={0.01} onChange={(v) => set({ amount: v })} />
          )}
          <Check label="Loop" checked={motion.loop} onChange={(v) => set({ loop: v })} />
        </>
      )}
    </div>
  );
}

export function Messages({ errors = [], warnings = [], info }: { errors?: string[]; warnings?: string[]; info?: ReactNode }) {
  if (!errors.length && !warnings.length && !info) return null;
  return (
    <div className="messages" role="status">
      {errors.map((m, i) => (
        <p key={'e' + i} className="msg error">
          {m}
        </p>
      ))}
      {warnings.map((m, i) => (
        <p key={'w' + i} className="msg warn">
          {m}
        </p>
      ))}
      {info && <p className="msg info">{info}</p>}
    </div>
  );
}

export function FilePick(props: { label: string; accept: string; onFile: (f: File) => void; disabled?: boolean }) {
  return (
    <label className={'file-pick' + (props.disabled ? ' disabled' : '')}>
      <input
        type="file"
        accept={props.accept}
        disabled={props.disabled}
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = ''; // allow picking the same file again
          if (f) props.onFile(f);
        }}
      />
      <span>{props.label}</span>
    </label>
  );
}
