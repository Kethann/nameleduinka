import { useEffect, useRef } from 'react';

interface InnerParticleFieldProps {
  /** URL of the aligned/matched image to sample adaptive stippled particles from. */
  imageUrl: string;
  /** Optional raw 224x224 RGBA buffer from the perspective-cropped frame. */
  rgba224?: Uint8ClampedArray | null;
  /** Active distortion intensity (0 = crisp image, 1 = full shimmering particle wave). */
  active: boolean;
}

interface StippleDot {
  bx: number; // normalized base x (0..1)
  by: number; // normalized base y (0..1)
  color: string;
  phase: number;
  size: number;
  /** Seconds after the start when this dot appears: random, so the scan fills in like scattered light. */
  born: number;
  /** 0 for normal dots; for dark parts of the picture, how strongly it glows in and out. */
  glow: number;
  /** Its own glow speed. */
  rate: number;
}

export function InnerParticleField({ imageUrl, rgba224, active }: InnerParticleFieldProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !active) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let disposed = false;
    let rafId = 0;
    const dots: StippleDot[] = [];

    let backdrop = 'rgba(7, 10, 18, 0.30)';
    const buildDotsFromRgba = (data: Uint8ClampedArray, w: number, h: number) => {
      dots.length = 0;
      const step = 4; // 56x56 = ~3,136 shimmering stippled pixel dots
      // The picture's own palette: its brighter colours. Dark parts glow in these instead of showing black dots.
      const palette: [number, number, number][] = [];
      let sr = 0, sg = 0, sb = 0, n = 0;
      for (let i = 0; i < data.length; i += 4 * 37) {
        const r = data[i] ?? 0, g = data[i + 1] ?? 0, b = data[i + 2] ?? 0;
        sr += r; sg += g; sb += b; n++;
        if ((0.299 * r + 0.587 * g + 0.114 * b) / 255 > 0.3 && palette.length < 64) palette.push([r, g, b]);
      }
      if (!palette.length) palette.push([186, 160, 255]);
      // The backdrop is a deep shade of the picture itself, not a fixed navy.
      if (n) backdrop = `rgba(${Math.round(sr / n * 0.12)}, ${Math.round(sg / n * 0.12)}, ${Math.round(sb / n * 0.12)}, 0.32)`;
      let seed = 7;
      const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
      for (let y = 2; y < h - 2; y += step) {
        for (let x = 2; x < w - 2; x += step) {
          const i = (y * w + x) * 4;
          const r = data[i] ?? 0;
          const g = data[i + 1] ?? 0;
          const b = data[i + 2] ?? 0;
          const a = data[i + 3] ?? 255;
          if (a < 40) continue;
          const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
          const dark = lum < 0.14;
          const pal = palette[Math.floor(rnd() * palette.length)]!;
          dots.push({
            bx: x / w,
            by: y / h,
            color: dark ? `rgb(${pal[0]},${pal[1]},${pal[2]})` : `rgb(${r},${g},${b})`,
            phase: rnd() * Math.PI * 2,
            size: dark ? 1.2 + rnd() * 1.2 : 1.3 + lum * 1.4,
            born: rnd() * 1.1,
            glow: dark ? 0.6 + rnd() * 0.4 : 0,
            rate: 0.8 + rnd() * 2.6,
          });
        }
      }
    };

    const startLoop = () => {
      const t0 = performance.now();
      const render = (now: number) => {
        if (disposed) return;
        rafId = requestAnimationFrame(render);

        const rect = canvas.getBoundingClientRect();
        const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
        const w = Math.max(1, Math.round(rect.width * dpr));
        const h = Math.max(1, Math.round(rect.height * dpr));
        if (canvas.width !== w || canvas.height !== h) {
          canvas.width = w;
          canvas.height = h;
        }

        const t = (now - t0) / 1000;
        ctx.save();
        // Strictly contain all particles within the frame border (zero spill outside!)
        ctx.beginPath();
        ctx.rect(0, 0, w, h);
        ctx.clip();

        ctx.globalAlpha = 1;
        ctx.fillStyle = backdrop;
        ctx.fillRect(0, 0, w, h);

        const pad = 2 * dpr;
        for (let i = 0; i < dots.length; i++) {
          const d = dots[i]!;
          const cx = d.bx - 0.5;
          const cy = d.by - 0.5;
          const dist = Math.sqrt(cx * cx + cy * cy);

          // Fluid organic wave + subtle swirl ripple inside the frame
          const wave = Math.sin(dist * 14 - t * 3.1 + d.phase * 0.4);
          const swirlAngle = t * 1.1 + dist * 4.5;
          const amp = 0.022 * (0.35 + 0.65 * Math.sin(t * 1.6 + d.bx * 5.0));

          const nx = Math.max(0.01, Math.min(0.99, d.bx + Math.cos(swirlAngle + d.phase) * amp + wave * 0.008));
          const ny = Math.max(0.01, Math.min(0.99, d.by + Math.sin(swirlAngle + d.phase) * amp + wave * 0.008));

          const diam = d.size * dpr;
          const half = diam * 0.5;
          const px = Math.max(pad, Math.min(w - pad - diam, nx * w - half));
          const py = Math.max(pad, Math.min(h - pad - diam, ny * h - half));

          // Each dot fades in at its own random moment, so the scan starts as scattered light.
          const appear = Math.min(1, Math.max(0, (t - d.born) / 0.35));
          if (appear <= 0) continue;
          // Dots in the dark parts glow in and out at their own pace, with rests in between.
          const pulse = d.glow ? Math.max(0, Math.sin(t * d.rate + d.phase)) ** 2 : 0;
          const base = d.glow ? 0.12 + 0.88 * pulse * d.glow : 0.65 + 0.35 * Math.sin(t * 4.5 + d.phase * 2.0);
          ctx.globalAlpha = base * appear;
          ctx.fillStyle = d.color;
          ctx.fillRect(px, py, diam, diam);
        }
        ctx.restore();
      };
      rafId = requestAnimationFrame(render);
    };

    if (rgba224 && rgba224.length >= 224 * 224 * 4) {
      buildDotsFromRgba(rgba224, 224, 224);
      startLoop();
    } else if (imageUrl) {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => {
        if (disposed) return;
        const off = document.createElement('canvas');
        off.width = 224;
        off.height = 224;
        const octx = off.getContext('2d', { willReadFrequently: true })!;
        octx.drawImage(img, 0, 0, 224, 224);
        buildDotsFromRgba(octx.getImageData(0, 0, 224, 224).data, 224, 224);
        startLoop();
      };
      img.src = imageUrl;
    }

    return () => {
      disposed = true;
      cancelAnimationFrame(rafId);
    };
  }, [imageUrl, rgba224, active]);

  if (!active) return null;
  return <canvas ref={canvasRef} className="lpv-inner-particles" aria-hidden="true" />;
}
