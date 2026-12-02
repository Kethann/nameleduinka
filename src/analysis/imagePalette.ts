/** Small, deterministic colour analysis; no server or AI model. Coordinates are image UVs (y down). */
export interface ImagePigment {
  rgb: [number, number, number];
  u: number;
  v: number;
  weight: number;
  /** Actual opaque pixels near this colour's regions, not an averaged location in empty space. */
  samples?: ImagePigmentSample[];
}
export interface ImagePigmentSample {
  u: number; v: number;
  rgb: [number, number, number];
  nearby: [number, number, number];
}

export function paletteFromPixels(data: ArrayLike<number>, width: number, height: number, limit = 6): ImagePigment[] {
  if (width < 1 || height < 1 || data.length < width * height * 4) return [];
  const bins = new Map<number, { n: number; r: number; g: number; b: number; x: number; y: number }>();
  let total = 0;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const i = (y * width + x) * 4;
    if (data[i + 3]! < 128) continue;
    const r = data[i]!, g = data[i + 1]!, b = data[i + 2]!;
    const key = (r >> 5) * 64 + (g >> 5) * 8 + (b >> 5);
    const bin = bins.get(key) ?? { n: 0, r: 0, g: 0, b: 0, x: 0, y: 0 };
    bin.n++; bin.r += r; bin.g += g; bin.b += b; bin.x += x; bin.y += y;
    bins.set(key, bin); total++;
  }
  const candidates = [...bins.values()].map((bin): ImagePigment => ({
    rgb: [bin.r / bin.n, bin.g / bin.n, bin.b / bin.n],
    u: (bin.x / bin.n + 0.5) / width, v: (bin.y / bin.n + 0.5) / height, weight: bin.n / total,
  })).sort((a, b) => {
    // Keep the dominant tones, but do not lose a small colourful accent among many grey bins.
    const score = (p: ImagePigment) => p.weight ** 0.6 * (1 + (Math.max(...p.rgb) - Math.min(...p.rgb)) / 255);
    return score(b) - score(a);
  });
  const chosen: ImagePigment[] = [];
  for (const p of candidates) {
    if (chosen.length && p.weight < 0.005) continue;
    if (chosen.every((c) => Math.hypot(...p.rgb.map((v, i) => v - c.rgb[i]!)) > 42)) chosen.push(p);
    if (chosen.length >= Math.max(1, Math.min(8, limit))) break;
  }
  for (const pigment of chosen) {
    const key = (pigment.rgb[0] >> 5) * 64 + (pigment.rgb[1] >> 5) * 8 + (pigment.rgb[2] >> 5);
    const offsets = [[0, 0], [-0.2, -0.2], [0.2, 0.2], [-0.2, 0.2]];
    pigment.samples = offsets.map(([du, dv]) => {
      let best = -1, distance = Infinity;
      for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
        const i = (y * width + x) * 4;
        if (data[i + 3]! < 128 || (data[i]! >> 5) * 64 + (data[i + 1]! >> 5) * 8 + (data[i + 2]! >> 5) !== key) continue;
        const d = ((x + 0.5) / width - pigment.u - du!) ** 2 + ((y + 0.5) / height - pigment.v - dv!) ** 2;
        if (d < distance) { distance = d; best = i; }
      }
      // Every selected bin contains a visible pixel; keep neighbouring colour samples visible too.
      const x = (best / 4) % width, y = Math.floor(best / 4 / width);
      let neighbour = best;
      for (const dx of [2, -2, 1, -1]) {
        if (x + dx < 0 || x + dx >= width) continue;
        const i = best + dx * 4;
        if (data[i + 3]! >= 128) { neighbour = i; break; }
      }
      return { u: (x + 0.5) / width, v: (y + 0.5) / height,
        rgb: [data[best]!, data[best + 1]!, data[best + 2]!],
        nearby: [data[neighbour]!, data[neighbour + 1]!, data[neighbour + 2]!] };
    });
  }
  return chosen;
}

export async function imagePalette(src: string): Promise<ImagePigment[]> {
  const img = new Image();
  img.crossOrigin = 'anonymous';
  img.src = src;
  await img.decode();
  const scale = 96 / Math.max(img.naturalWidth, img.naturalHeight);
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
  canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('Image colour analysis needs canvas.');
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  return paletteFromPixels(ctx.getImageData(0, 0, canvas.width, canvas.height).data, canvas.width, canvas.height);
}
