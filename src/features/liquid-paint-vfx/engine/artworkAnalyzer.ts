import * as THREE from 'three';
import type { ArtworkPreset, PaletteSwatch } from '../types';

export const ART_WIDTH = 512;
export const ART_HEIGHT = 640;

export interface AnalyzedArtwork {
  canvas: HTMLCanvasElement;
  artTexture: THREE.CanvasTexture;
  layerTexture: THREE.DataTexture;
  layerBuffer: Uint8Array; // length ART_WIDTH * ART_HEIGHT, values 0..3
  palette: PaletteSwatch[];
  /** Sampled RGB (0..1) per semantic layer (0..3), multiple samples for marbling */
  layerColors: [THREE.Color[], THREE.Color[], THREE.Color[], THREE.Color[]];
  /** Normalized UV positions [u, v] per semantic layer (0..3) for origin anchors */
  layerAnchors: [Array<[number, number]>, Array<[number, number]>, Array<[number, number]>, Array<[number, number]>];
}

function rgbToHex(r: number, g: number, b: number): string {
  const toHex = (n: number) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0');
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

export function applyPaletteRichness(color: THREE.Color, richness: number, target = new THREE.Color()): THREE.Color {
  const hsl = { h: 0, s: 0, l: 0 };
  color.getHSL(hsl);
  hsl.s = Math.max(0, Math.min(1, hsl.s * richness));
  return target.setHSL(hsl.h, hsl.s, hsl.l);
}

/** Draw one of the 3 built-in procedural gallery artworks onto 512x640 canvas. */
export function drawProceduralArtwork(canvas: HTMLCanvasElement, preset: ArtworkPreset): void {
  canvas.width = ART_WIDTH;
  canvas.height = ART_HEIGHT;
  const ctx = canvas.getContext('2d')!;
  const w = ART_WIDTH;
  const h = ART_HEIGHT;

  if (preset === 'portrait') {
    // Painterly Portrait: teal/ochre background wash, warm terracotta/gold drape, skin tones, dark auburn hair, sharp eyes with catchlights
    const bg = ctx.createLinearGradient(0, 0, w, h);
    bg.addColorStop(0, '#1a4d54');
    bg.addColorStop(0.48, '#286468');
    bg.addColorStop(0.82, '#9e6b3b');
    bg.addColorStop(1, '#c48a47');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);

    // Painterly background wash dabs
    for (let i = 0; i < 65; i++) {
      const x = ((i * 97) % w);
      const y = ((i * 151) % h);
      const r = 40 + (i % 5) * 26;
      const g = ctx.createRadialGradient(x, y, 2, x, y, r);
      const warm = i % 3 === 0;
      g.addColorStop(0, warm ? 'rgba(218, 152, 74, 0.22)' : 'rgba(24, 92, 98, 0.24)');
      g.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
    }

    // Warm terracotta / gold drape shoulders
    const drape = ctx.createLinearGradient(w * 0.15, h * 0.62, w * 0.85, h);
    drape.addColorStop(0, '#b84b2c');
    drape.addColorStop(0.55, '#d87836');
    drape.addColorStop(1, '#7a2518');
    ctx.fillStyle = drape;
    ctx.beginPath();
    ctx.moveTo(w * 0.08, h);
    ctx.quadraticCurveTo(w * 0.22, h * 0.64, w * 0.5, h * 0.62);
    ctx.quadraticCurveTo(w * 0.78, h * 0.64, w * 0.92, h);
    ctx.closePath();
    ctx.fill();

    // Gold collar/fold highlights
    ctx.strokeStyle = 'rgba(248, 204, 112, 0.65)';
    ctx.lineWidth = 10;
    ctx.beginPath();
    ctx.moveTo(w * 0.28, h * 0.72);
    ctx.quadraticCurveTo(w * 0.5, h * 0.82, w * 0.74, h * 0.7);
    ctx.stroke();

    // Neck & Skin
    const skinGrad = ctx.createRadialGradient(w * 0.47, h * 0.4, 18, w * 0.5, h * 0.44, 145);
    skinGrad.addColorStop(0, '#f4c7a1');
    skinGrad.addColorStop(0.55, '#df9e74');
    skinGrad.addColorStop(1, '#a66242');
    ctx.fillStyle = skinGrad;
    ctx.fillRect(w * 0.41, h * 0.5, w * 0.18, h * 0.16);

    // Back hair volume (dark auburn)
    ctx.fillStyle = '#2d1210';
    ctx.beginPath();
    ctx.ellipse(w * 0.5, h * 0.39, 132, 175, 0, 0, Math.PI * 2);
    ctx.fill();

    // Face oval
    ctx.fillStyle = skinGrad;
    ctx.beginPath();
    ctx.ellipse(w * 0.5, h * 0.41, 92, 120, 0, 0, Math.PI * 2);
    ctx.fill();

    // Cheek blush & warm rim
    const cheek = ctx.createRadialGradient(w * 0.41, h * 0.45, 4, w * 0.41, h * 0.45, 34);
    cheek.addColorStop(0, 'rgba(218, 98, 76, 0.42)');
    cheek.addColorStop(1, 'rgba(218, 98, 76, 0)');
    ctx.fillStyle = cheek;
    ctx.beginPath();
    ctx.arc(w * 0.41, h * 0.45, 34, 0, Math.PI * 2);
    ctx.fill();

    // Auburn hair sweep
    const hairGrad = ctx.createLinearGradient(w * 0.3, h * 0.16, w * 0.7, h * 0.55);
    hairGrad.addColorStop(0, '#4a1b14');
    hairGrad.addColorStop(0.5, '#2b0e0b');
    hairGrad.addColorStop(1, '#682919');
    ctx.fillStyle = hairGrad;
    ctx.beginPath();
    ctx.moveTo(w * 0.31, h * 0.38);
    ctx.quadraticCurveTo(w * 0.36, h * 0.21, w * 0.53, h * 0.21);
    ctx.quadraticCurveTo(w * 0.72, h * 0.23, w * 0.7, h * 0.46);
    ctx.quadraticCurveTo(w * 0.65, h * 0.31, w * 0.5, h * 0.30);
    ctx.quadraticCurveTo(w * 0.38, h * 0.31, w * 0.31, h * 0.38);
    ctx.fill();

    // Sharp eyes with bright catchlights
    for (const ex of [w * 0.43, w * 0.57]) {
      const ey = h * 0.395;
      ctx.fillStyle = '#f8f2ea';
      ctx.beginPath();
      ctx.ellipse(ex, ey, 16, 8.5, 0, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = '#2b5e63';
      ctx.beginPath();
      ctx.arc(ex, ey, 7.5, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = '#0d090a';
      ctx.beginPath();
      ctx.arc(ex, ey, 4, 0, Math.PI * 2);
      ctx.fill();

      // Bright catchlight
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(ex - 2.5, ey - 2.5, 2.3, 0, Math.PI * 2);
      ctx.fill();

      // Brow
      ctx.strokeStyle = '#250c0a';
      ctx.lineWidth = 4.5;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(ex - 18, ey - 15);
      ctx.quadraticCurveTo(ex, ey - 21, ex + 18, ey - 14);
      ctx.stroke();
    }

    // Lips
    ctx.fillStyle = '#a83d32';
    ctx.beginPath();
    ctx.ellipse(w * 0.5, h * 0.505, 22, 8, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#f4b39c';
    ctx.beginPath();
    ctx.ellipse(w * 0.5, h * 0.508, 9, 2.5, 0, 0, Math.PI * 2);
    ctx.fill();
  } else if (preset === 'crimson') {
    // Crimson & Obsidian Ink sweeping ribbons
    const bg = ctx.createLinearGradient(0, 0, w, h);
    bg.addColorStop(0, '#f2eadc');
    bg.addColorStop(0.55, '#e2d2be');
    bg.addColorStop(1, '#c8b29b');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);

    // Sweeping obsidian ribbons
    ctx.lineCap = 'round';
    for (let i = 0; i < 6; i++) {
      ctx.strokeStyle = i % 2 === 0 ? '#141218' : '#2c222a';
      ctx.lineWidth = 28 - i * 3;
      ctx.beginPath();
      ctx.moveTo(-20, h * (0.18 + i * 0.12));
      ctx.bezierCurveTo(w * 0.35, h * (0.05 + i * 0.1), w * 0.65, h * (0.85 - i * 0.08), w + 20, h * (0.3 + i * 0.1));
      ctx.stroke();
    }

    // Vivid crimson ink arcs
    for (let i = 0; i < 5; i++) {
      const grad = ctx.createLinearGradient(0, h * 0.2, w, h * 0.8);
      grad.addColorStop(0, '#c81d32');
      grad.addColorStop(0.5, '#e63946');
      grad.addColorStop(1, '#7a0c18');
      ctx.strokeStyle = grad;
      ctx.lineWidth = 34 - i * 5;
      ctx.beginPath();
      ctx.moveTo(w * 0.1, h * (0.82 - i * 0.11));
      ctx.bezierCurveTo(w * 0.4, h * (0.12 + i * 0.09), w * 0.72, h * (0.72 - i * 0.05), w * 0.92, h * (0.16 + i * 0.13));
      ctx.stroke();
    }

    // Gold leaf accents
    ctx.fillStyle = '#f3c14b';
    for (let i = 0; i < 18; i++) {
      const x = w * 0.2 + ((i * 73) % (w * 0.6));
      const y = h * 0.2 + ((i * 119) % (h * 0.6));
      ctx.beginPath();
      ctx.arc(x, y, 4 + (i % 5) * 2.5, 0, Math.PI * 2);
      ctx.fill();
    }
  } else {
    // Sunlit Florals in ceramic vase
    const bg = ctx.createLinearGradient(0, 0, 0, h);
    bg.addColorStop(0, '#233b4d');
    bg.addColorStop(0.65, '#3b5b6b');
    bg.addColorStop(1, '#1e272e');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);

    // Sunlit warm shaft
    const sun = ctx.createRadialGradient(w * 0.68, h * 0.22, 10, w * 0.68, h * 0.22, 260);
    sun.addColorStop(0, 'rgba(255, 224, 150, 0.55)');
    sun.addColorStop(1, 'rgba(255, 224, 150, 0)');
    ctx.fillStyle = sun;
    ctx.fillRect(0, 0, w, h);

    // Table surface
    ctx.fillStyle = '#5c412d';
    ctx.fillRect(0, h * 0.76, w, h * 0.24);

    // Ceramic vase
    const vase = ctx.createLinearGradient(w * 0.34, h * 0.56, w * 0.66, h * 0.85);
    vase.addColorStop(0, '#d8d4c8');
    vase.addColorStop(0.5, '#9ab3b8');
    vase.addColorStop(1, '#3b535e');
    ctx.fillStyle = vase;
    ctx.beginPath();
    ctx.moveTo(w * 0.42, h * 0.54);
    ctx.quadraticCurveTo(w * 0.30, h * 0.70, w * 0.38, h * 0.84);
    ctx.lineTo(w * 0.62, h * 0.84);
    ctx.quadraticCurveTo(w * 0.70, h * 0.70, w * 0.58, h * 0.54);
    ctx.closePath();
    ctx.fill();

    // Stems & foliage
    ctx.strokeStyle = '#2d5e3b';
    ctx.lineWidth = 6;
    for (const bx of [0.35, 0.45, 0.52, 0.64, 0.72]) {
      ctx.beginPath();
      ctx.moveTo(w * 0.5, h * 0.56);
      ctx.quadraticCurveTo(w * (0.5 + (bx - 0.5) * 0.5), h * 0.38, w * bx, h * (0.24 + Math.abs(bx - 0.5) * 0.28));
      ctx.stroke();
    }

    // Blossoms
    const blooms = [
      { x: 0.36, y: 0.30, r: 46, c1: '#ff6b6b', c2: '#ffd166' },
      { x: 0.52, y: 0.22, r: 54, c1: '#f77f00', c2: '#fcbf49' },
      { x: 0.66, y: 0.33, r: 44, c1: '#e63946', c2: '#ffb5a7' },
      { x: 0.44, y: 0.41, r: 38, c1: '#ffd166', c2: '#ffffff' },
      { x: 0.61, y: 0.45, r: 34, c1: '#ef476f', c2: '#ffd166' },
    ];
    for (const b of blooms) {
      const cx = w * b.x;
      const cy = h * b.y;
      const g = ctx.createRadialGradient(cx, cy, 4, cx, cy, b.r);
      g.addColorStop(0, b.c2);
      g.addColorStop(0.65, b.c1);
      g.addColorStop(1, 'rgba(120,20,30,0.85)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(cx, cy, b.r, 0, Math.PI * 2);
      ctx.fill();
    }
  }
}

/**
 * Cover-fit an uploaded HTMLImageElement onto the 512x640 artwork canvas.
 * Returns where the picture sits on the canvas in texture UV (x0, y0, x1, y1; y up), so the
 * empty bars of a contain-fit can be made see-through in Camera view.
 */
export function drawImageCoverFit(canvas: HTMLCanvasElement, img: HTMLImageElement, contain = false,
  W = ART_WIDTH, H = ART_HEIGHT): [number, number, number, number] {
  canvas.width = W;
  canvas.height = H;
  const ART_WIDTH = W, ART_HEIGHT = H; // the same fit at any size (the display copy is sharper)
  const ctx = canvas.getContext('2d')!;
  const imgRatio = img.naturalWidth / Math.max(1, img.naturalHeight);
  if (contain) {
    const scale = Math.min(ART_WIDTH / img.naturalWidth, ART_HEIGHT / img.naturalHeight);
    const width = img.naturalWidth * scale, height = img.naturalHeight * scale;
    ctx.fillStyle = '#17141b'; ctx.fillRect(0, 0, ART_WIDTH, ART_HEIGHT);
    ctx.drawImage(img, (ART_WIDTH - width) / 2, (ART_HEIGHT - height) / 2, width, height);
    const mx = (ART_WIDTH - width) / 2 / ART_WIDTH, my = (ART_HEIGHT - height) / 2 / ART_HEIGHT;
    return [mx, my, 1 - mx, 1 - my];
  }
  const targetRatio = ART_WIDTH / ART_HEIGHT;
  let sx = 0;
  let sy = 0;
  let sw = img.naturalWidth;
  let sh = img.naturalHeight;
  if (imgRatio > targetRatio) {
    sw = img.naturalHeight * targetRatio;
    sx = (img.naturalWidth - sw) * 0.5;
  } else {
    sh = img.naturalWidth / targetRatio;
    sy = (img.naturalHeight - sh) * 0.5;
  }
  ctx.clearRect(0, 0, ART_WIDTH, ART_HEIGHT);
  ctx.drawImage(img, sx, sy, sw, sh, 0, 0, ART_WIDTH, ART_HEIGHT);
  return [0, 0, 1, 1];
}

/**
 * Perform 4-Layer Semantic Segmentation + 6-Color Dominant Palette Extraction.
 * Layer 0: Background Wash (border color similarity + radial distance)
 * Layer 1: Base Form / Skin (mid-tones)
 * Layer 2: Hair & Deep Shadows (low luminance)
 * Layer 3: Eyes, Catchlights & Fine Details (high local Sobel-lite gradient or bright central highlights)
 */
export function analyzeArtworkCanvas(canvas: HTMLCanvasElement, prev?: AnalyzedArtwork): AnalyzedArtwork {
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  const imgData = ctx.getImageData(0, 0, ART_WIDTH, ART_HEIGHT).data;
  const pixelCount = ART_WIDTH * ART_HEIGHT;

  // Estimate border background color from 4 corners / edges
  let br = 0;
  let bg = 0;
  let bb = 0;
  let borderSamples = 0;
  for (let x = 0; x < ART_WIDTH; x += 8) {
    for (const y of [2, ART_HEIGHT - 3]) {
      const idx = (y * ART_WIDTH + x) * 4;
      br += imgData[idx] ?? 0;
      bg += imgData[idx + 1] ?? 0;
      bb += imgData[idx + 2] ?? 0;
      borderSamples++;
    }
  }
  br /= borderSamples;
  bg /= borderSamples;
  bb /= borderSamples;

  const layerBuffer = prev?.layerBuffer ?? new Uint8Array(pixelCount);
  const layerTexData = new Uint8Array(pixelCount * 4);

  const layerColors: [THREE.Color[], THREE.Color[], THREE.Color[], THREE.Color[]] = [[], [], [], []];
  const layerAnchors: [Array<[number, number]>, Array<[number, number]>, Array<[number, number]>, Array<[number, number]>] = [[], [], [], []];

  // Quantized color histogram for 6-color dominant palette extraction (bin size 24)
  const bins = new Map<number, { count: number; rSum: number; gSum: number; bSum: number }>();

  const lumAt = (x: number, y: number) => {
    const cx = Math.max(0, Math.min(ART_WIDTH - 1, x));
    const cy = Math.max(0, Math.min(ART_HEIGHT - 1, y));
    const i = (cy * ART_WIDTH + cx) * 4;
    return (0.299 * (imgData[i] ?? 0) + 0.587 * (imgData[i + 1] ?? 0) + 0.114 * (imgData[i + 2] ?? 0)) / 255;
  };

  for (let y = 0; y < ART_HEIGHT; y++) {
    const ny = (y / ART_HEIGHT) * 2 - 1; // -1..1
    for (let x = 0; x < ART_WIDTH; x++) {
      const nx = (x / ART_WIDTH) * 2 - 1;
      const p = y * ART_WIDTH + x;
      const i = p * 4;
      const r = imgData[i] ?? 0;
      const g = imgData[i + 1] ?? 0;
      const b = imgData[i + 2] ?? 0;
      const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;

      // Sobel-lite gradient on 2px stride
      const gx = lumAt(x + 2, y) - lumAt(x - 2, y);
      const gy = lumAt(x, y + 2) - lumAt(x, y - 2);
      const grad = Math.sqrt(gx * gx + gy * gy);

      const radial = Math.sqrt(nx * nx * 0.9 + ny * ny * 0.75);
      const borderDist = Math.sqrt((r - br) ** 2 + (g - bg) ** 2 + (b - bb) ** 2) / 255;

      let layer: 0 | 1 | 2 | 3 = 1;
      if (grad > 0.22 || (lum > 0.86 && radial < 0.62)) {
        layer = 3; // Eyes, Catchlights & Fine Details
      } else if (borderDist < 0.20 && radial > 0.46) {
        layer = 0; // Background Wash
      } else if (lum < 0.28) {
        layer = 2; // Hair & Deep Shadows
      } else if (radial > 0.86 && borderDist < 0.34) {
        layer = 0;
      } else {
        layer = 1; // Base Form / Skin
      }

      layerBuffer[p] = layer;

      // Encode layer ID into R/G/B for shader lookup
      const tIdx = p * 4;
      layerTexData[tIdx] = layer === 0 ? 255 : 0;
      layerTexData[tIdx + 1] = layer === 1 ? 255 : 0;
      layerTexData[tIdx + 2] = layer === 2 ? 255 : 0;
      layerTexData[tIdx + 3] = layer === 3 ? 255 : 0;

      // Sample colors & UV anchors on an 8px grid
      if (x % 8 === 0 && y % 8 === 0) {
        if (layerColors[layer].length < 400) {
          layerColors[layer].push(new THREE.Color(r / 255, g / 255, b / 255));
          layerAnchors[layer].push([x / ART_WIDTH, 1 - y / ART_HEIGHT]);
        }
        const qr = Math.floor(r / 24);
        const qg = Math.floor(g / 24);
        const qb = Math.floor(b / 24);
        const key = (qr << 10) | (qg << 5) | qb;
        const entry = bins.get(key);
        if (entry) {
          entry.count++;
          entry.rSum += r;
          entry.gSum += g;
          entry.bSum += b;
        } else {
          bins.set(key, { count: 1, rSum: r, gSum: g, bSum: b });
        }
      }
    }
  }

  // Ensure every layer has at least a few fallback colors/anchors
  const fallbackColor = new THREE.Color(0.82, 0.56, 0.40);
  for (let l = 0; l < 4; l++) {
    const lc = layerColors[l]!;
    const la = layerAnchors[l]!;
    if (lc.length === 0) {
      lc.push(fallbackColor.clone());
      la.push([0.5, 0.5]);
    }
  }

  // Extract 6 visually distinct dominant palette swatches (Euclidean RGB distance > 48)
  const sortedBins = [...bins.values()].sort((a, b) => b.count - a.count);
  const palette: PaletteSwatch[] = [];
  for (const bin of sortedBins) {
    const r = Math.round(bin.rSum / bin.count);
    const g = Math.round(bin.gSum / bin.count);
    const b = Math.round(bin.bSum / bin.count);
    const tooClose = palette.some(
      (p) => Math.sqrt((p.r - r) ** 2 + (p.g - g) ** 2 + (p.b - b) ** 2) <= 48,
    );
    if (!tooClose) {
      palette.push({ hex: rgbToHex(r, g, b), r, g, b });
      if (palette.length >= 6) break;
    }
  }
  while (palette.length < 6) {
    const idx = palette.length;
    const c = layerColors[idx % 4]?.[0] ?? fallbackColor;
    const r = Math.round(c.r * 255);
    const g = Math.round(c.g * 255);
    const b = Math.round(c.b * 255);
    palette.push({ hex: rgbToHex(r, g, b), r, g, b });
  }

  const artTexture = prev?.artTexture ?? new THREE.CanvasTexture(canvas);
  artTexture.colorSpace = THREE.SRGBColorSpace;
  artTexture.needsUpdate = true;

  const layerTexture =
    prev?.layerTexture ??
    new THREE.DataTexture(layerTexData, ART_WIDTH, ART_HEIGHT, THREE.RGBAFormat, THREE.UnsignedByteType);
  if (prev?.layerTexture?.image?.data) {
    prev.layerTexture.image.data.set(layerTexData);
  }
  layerTexture.flipY = true;
  layerTexture.minFilter = THREE.LinearFilter;
  layerTexture.magFilter = THREE.LinearFilter;
  layerTexture.needsUpdate = true;

  return {
    canvas,
    artTexture,
    layerTexture,
    layerBuffer,
    palette,
    layerColors,
    layerAnchors,
  };
}
