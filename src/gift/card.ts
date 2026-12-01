/**
 * Printable gift cards. The card is the AR trigger: the video's first frame sits
 * in a window, surrounded by a dense, unique decorative frame (detail makes it
 * easy to recognise, and a random seed makes every card different), with the
 * message underneath. When scanned, the video plays exactly inside the window.
 */

export interface CardLayout {
  /** Card height / width. */
  aspect: number;
  /** The video window, in poster widths from the card centre (y up). */
  rect: { x: number; y: number; width: number; height: number };
  /** Same window as fractions of the card, for drawing (from the top-left). */
  window: { left: number; top: number; width: number; height: number };
  /** Message strip, fractions of the card from the top. */
  strip: { top: number; height: number };
}

const SIDE = 0.08; // frame width on the left, right and top, in card widths
const STRIP = 0.24; // message strip under the window, in card widths

/** Where everything goes on a card for a video of the given shape (height / width). */
export function cardLayout(videoAspect: number): CardLayout {
  const va = Math.min(Math.max(videoAspect, 0.3), 3);
  const winW = 1 - SIDE * 2;
  const winH = winW * va;
  const cardH = SIDE + winH + STRIP; // in card widths
  const round = (v: number) => Math.round(v * 10000) / 10000;
  return {
    aspect: round(cardH),
    rect: {
      x: 0,
      y: round(cardH / 2 - (SIDE + winH / 2)),
      width: round(winW),
      height: round(winH),
    },
    window: { left: SIDE, top: SIDE / cardH, width: winW, height: winH / cardH },
    strip: { top: (SIDE + winH) / cardH, height: STRIP / cardH },
  };
}

/** A short random id that is hard to guess, for private gift links. */
export function giftId(): string {
  const alphabet = 'abcdefghijkmnpqrstuvwxyz23456789';
  const bytes = crypto.getRandomValues(new Uint8Array(12));
  return 'gift-' + Array.from(bytes, (b) => alphabet[b % alphabet.length]).join('');
}

/** Grab the first frame of a video file (the print must match it). */
export async function firstFrame(file: Blob): Promise<{ canvas: HTMLCanvasElement; aspect: number }> {
  const url = URL.createObjectURL(file);
  const v = document.createElement('video');
  v.muted = true;
  v.playsInline = true;
  v.preload = 'auto';
  try {
    await new Promise<void>((resolve, reject) => {
      v.onloadeddata = () => resolve();
      v.onerror = () => reject(new Error('This browser cannot read that video.'));
      v.src = url;
    });
    if (v.currentTime !== 0) {
      v.currentTime = 0;
      await new Promise<void>((r) => (v.onseeked = () => r()));
    }
    const c = document.createElement('canvas');
    c.width = v.videoWidth;
    c.height = v.videoHeight;
    c.getContext('2d')!.drawImage(v, 0, 0);
    return { canvas: c, aspect: v.videoHeight / v.videoWidth };
  } finally {
    URL.revokeObjectURL(url);
    v.removeAttribute('src');
    v.load();
  }
}

function mulberry(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Pick vivid colours from the frame for the decoration. */
function paletteFrom(frame: HTMLCanvasElement): string[] {
  const c = document.createElement('canvas');
  c.width = 24;
  c.height = 24;
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(frame, 0, 0, 24, 24);
  const px = ctx.getImageData(0, 0, 24, 24).data;
  const cols: [number, number, number, number][] = [];
  for (let i = 0; i < px.length; i += 4) {
    const r = px[i]!;
    const g = px[i + 1]!;
    const b = px[i + 2]!;
    const sat = Math.max(r, g, b) - Math.min(r, g, b);
    cols.push([r, g, b, sat]);
  }
  cols.sort((a, b) => b[3] - a[3]);
  const out = cols.slice(0, 6).map(([r, g, b]) => `rgb(${r},${g},${b})`);
  return [...out, '#ffd166', '#ef476f', '#06d6a0', '#118ab2', '#ffffff'];
}

export interface CardInput {
  frame: HTMLCanvasElement;
  videoAspect: number;
  message: string;
  from: string;
  /** Printed small under the message, so the receiver knows where to go. */
  link: string;
  seed: number;
}

/** Draw the card. Returns a PNG and its layout. */
export async function makeGiftCard(input: CardInput): Promise<{ png: Blob; layout: CardLayout }> {
  const layout = cardLayout(input.videoAspect);
  const W = 1200;
  const H = Math.round(W * layout.aspect);
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d')!;
  const rnd = mulberry(input.seed);
  const colours = paletteFrom(input.frame);
  const pick = () => colours[Math.floor(rnd() * colours.length)]!;

  // Background and a dense, unique pattern (lots of corners = easy to recognise).
  ctx.fillStyle = '#14121c';
  ctx.fillRect(0, 0, W, H);
  for (let i = 0; i < 900; i++) {
    const x = rnd() * W;
    const y = rnd() * H;
    const s = 6 + rnd() * 34;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(rnd() * Math.PI * 2);
    ctx.fillStyle = pick();
    ctx.strokeStyle = pick();
    ctx.lineWidth = 2 + rnd() * 3;
    const k = rnd();
    if (k < 0.3) ctx.fillRect(-s / 2, -s / 4, s, s / 2);
    else if (k < 0.55) {
      ctx.beginPath();
      ctx.arc(0, 0, s / 2, 0, Math.PI * 2);
      rnd() < 0.5 ? ctx.fill() : ctx.stroke();
    } else if (k < 0.8) {
      ctx.beginPath();
      for (let j = 0; j < 5; j++) {
        const a = (j / 5) * Math.PI * 2;
        const r = j % 2 ? s / 4 : s / 2;
        ctx.lineTo(Math.cos(a * 2) * r, Math.sin(a * 2) * r);
      }
      ctx.closePath();
      ctx.fill();
    } else {
      ctx.beginPath();
      ctx.moveTo(-s, 0);
      ctx.quadraticCurveTo(0, -s, s, 0);
      ctx.stroke();
    }
    ctx.restore();
  }

  // The window: exactly the first frame of the video.
  const wx = layout.window.left * W;
  const wy = layout.window.top * H;
  const ww = layout.window.width * W;
  const wh = layout.window.height * H;
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(wx - 8, wy - 8, ww + 16, wh + 16);
  ctx.drawImage(input.frame, wx, wy, ww, wh);

  // Message strip.
  const sy = layout.strip.top * H;
  const sh = layout.strip.height * H;
  ctx.fillStyle = 'rgba(10, 10, 16, 0.82)';
  roundRect(ctx, W * 0.05, sy + sh * 0.08, W * 0.9, sh * 0.8, 28);
  ctx.fill();
  ctx.fillStyle = '#ffffff';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const message = input.message.trim() || 'A gift for you';
  ctx.font = `700 ${fitFont(ctx, message, W * 0.82, 64)}px system-ui, "Segoe UI", sans-serif`;
  ctx.fillText(message, W / 2, sy + sh * 0.34);
  if (input.from.trim()) {
    ctx.font = '500 38px system-ui, "Segoe UI", sans-serif';
    ctx.fillStyle = '#ffd9a0';
    ctx.fillText(`from ${input.from.trim()}`, W / 2, sy + sh * 0.56);
  }
  ctx.font = '400 26px system-ui, "Segoe UI", sans-serif';
  ctx.fillStyle = '#c9c4d8';
  ctx.fillText(`Open ${input.link} and point your camera at this card`, W / 2, sy + sh * 0.76);

  const png = await new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Could not create the card image'))), 'image/png'),
  );
  return { png, layout };
}

function fitFont(ctx: CanvasRenderingContext2D, text: string, maxWidth: number, start: number) {
  let size = start;
  while (size > 24) {
    ctx.font = `700 ${size}px system-ui, "Segoe UI", sans-serif`;
    if (ctx.measureText(text).width <= maxWidth) break;
    size -= 2;
  }
  return size;
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

/** Open the card in a print-ready page (sized to a postcard). */
export function printCard(png: Blob, title: string) {
  const url = URL.createObjectURL(png);
  const w = window.open('', '_blank');
  if (!w) {
    URL.revokeObjectURL(url);
    throw new Error('Allow pop-ups for this site to print the card.');
  }
  w.document.title = title;
  w.document.body.style.margin = '0';
  const style = w.document.createElement('style');
  style.textContent =
    '@page{margin:10mm}body{display:flex;justify-content:center}img{width:120mm;max-width:100%;height:auto}';
  w.document.head.appendChild(style);
  const img = w.document.createElement('img');
  img.alt = title;
  img.onload = () => {
    w.focus();
    w.print();
  };
  img.src = url;
  w.document.body.appendChild(img);
  w.addEventListener('afterprint', () => URL.revokeObjectURL(url));
}

/** Android Chrome can write the gift link onto an NFC tag. */
export function nfcSupported(): boolean {
  return typeof window !== 'undefined' && 'NDEFReader' in window;
}

export async function writeNfc(url: string): Promise<void> {
  const Reader = (window as unknown as { NDEFReader: new () => { write: (m: unknown) => Promise<void> } }).NDEFReader;
  const reader = new Reader();
  await reader.write({ records: [{ recordType: 'url', data: url }] });
}
