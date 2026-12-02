/** Rebuild the demo clip and target from the licensed, bundled real photograph. */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import ffmpeg from 'ffmpeg-static';
import puppeteer from 'puppeteer-core';
import { createServer } from 'vite';
import { findChrome } from './chrome.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dir = path.join(root, 'public/demo/photo');
// A smooth eight-second in/out zoom, not source footage or generated scenery.
execFileSync(ffmpeg, [
  '-y', '-loglevel', 'error', '-i', path.join(dir, 'picture.jpg'),
  '-vf', "scale=1600:2000,zoompan=z='1+0.06*(1-cos(2*PI*on/240))':x='iw/2-iw/zoom/2':y='ih/2-ih/zoom/2':d=240:s=640x800:fps=30,format=yuv420p",
  '-an', '-c:v', 'libx264', '-preset', 'medium', '-crf', '22', '-movflags', '+faststart',
  path.join(dir, 'motion.mp4'),
]);
const server = await createServer({ root, logLevel: 'error', server: { port: 5199, strictPort: false } });
await server.listen();
let browser;
try {
  browser = await puppeteer.launch({ executablePath: findChrome(), headless: true, protocolTimeout: 240000,
    args: ['--enable-unsafe-swiftshader', '--no-first-run'] });
  const page = await browser.newPage();
  const base = server.resolvedUrls.local[0];
  await page.goto(new URL('scripts/compile.html', base).href);
  await page.waitForFunction('window.compileReady === true', { timeout: 60000 });
  const result = await page.evaluate((url) => window.compileAll([url]), new URL('demo/photo/picture.jpg', base).href);
  fs.writeFileSync(path.join(dir, 'target.mind'), Buffer.from(result.base64, 'base64'));
  console.log('Photo target:', result.reports[0]);
  console.log('Estimating photo depth with the free local model…');
  const depth = await page.evaluate(async (url) => {
    const { estimateDepth } = await import('/src/analysis/depth.ts');
    const photo = await (await fetch(url)).blob();
    const { png } = await estimateDepth(photo);
    const bytes = new Uint8Array(await png.arrayBuffer());
    let bin = '';
    for (const byte of bytes) bin += String.fromCharCode(byte);
    return btoa(bin);
  }, new URL('demo/photo/picture.jpg', base).href);
  fs.writeFileSync(path.join(dir, 'depth.png'), Buffer.from(depth, 'base64'));
  console.log('Saved estimated relief map.');
} finally {
  await browser?.close();
  await server.close();
}
