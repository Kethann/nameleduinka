import { useEffect, useState } from 'react';
import { imagePalette } from '../../analysis/imagePalette';

export function InkPalette({ src }: { src?: string }) {
  const [colours, setColours] = useState<string[]>([]);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let alive = true;
    setColours([]); setFailed(false);
    if (src) void imagePalette(src).then((palette) => {
      if (alive) setColours(palette.map(({ rgb }) => '#' + rgb.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')));
    }).catch(() => { if (alive) setFailed(true); });
    return () => { alive = false; };
  }, [src]);
  return (
    <div className="ink-palette" aria-label="Ink colours from your picture">
      <span className="muted small">Picture colours</span>
      {colours.map((colour) => <span key={colour} className="ink-swatch" style={{ backgroundColor: colour }}
        title={colour} role="img" aria-label={`Ink colour ${colour}`} />)}
      {!colours.length && <span className="hint">{failed ? 'Cannot read colours. Try uploading the picture again.' : src ? 'Reading…' : 'Add a picture first.'}</span>}
    </div>
  );
}
