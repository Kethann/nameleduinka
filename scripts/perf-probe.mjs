import path from 'node:path';
import puppeteer from 'puppeteer-core';
import { preview } from 'vite';
import { findChrome } from './chrome.mjs';

// Frame-rate probe: phone-sized creator (3× screen, high tier), picture + video + photos playing in Hand view.
// Prints average frame time and the share of long frames at two moments (layers flying, picture forming).
// Headless Chrome draws on the CPU (SwiftShader), so compare runs with each other, not with a phone.
const port = Number(process.env.PORT ?? 5231);
const server = await preview({ logLevel: 'error', preview: { host: '127.0.0.1', port } });
let browser;
try {
  browser = await puppeteer.launch({ executablePath: findChrome(), headless: true, args: ['--enable-unsafe-swiftshader', '--no-first-run'] });
  const page = await browser.newPage();
  await page.setViewport({ width: 390, height: 844, deviceScaleFactor: Number(process.env.DPR ?? 3), isMobile: true, hasTouch: true });
  await page.goto(server.resolvedUrls.local[0] + '?tier=high#/editor/gallery', { waitUntil: 'networkidle0' });
  const input = async (label, file) => (await page.$(`input[aria-label="${label}"]`)).uploadFile(path.resolve(file));
  await input('Upload artwork', 'public/content/ember-night/poster.png');
  await page.waitForSelector('[aria-label="Timeline scrubber"]');
  await input('Upload video clips', 'public/content/ember-night/video.mp4');
  const sheet = await page.waitForSelector('.lpv-video-sheet-actions .primary', { timeout: 4000 }).catch(() => null);
  if (sheet) { await page.waitForFunction(() => Number(document.querySelector('[aria-label="Video end"]')?.max) > 0.5); await sheet.click(); }
  await page.waitForFunction(() => document.querySelector('.lpv-toast')?.textContent.includes('video'));
  await input('Upload photo layers', 'public/demo/photo/picture.jpg');
  await page.waitForFunction(() => document.querySelector('.lpv-toast')?.textContent.includes('photo'));
  await (await page.$('.lpv-mode-switch button::-p-text(Hand)')).click();
  const measure = async (at) => {
    await page.$eval('[aria-label="Timeline scrubber"]', (el, v) => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, String(v));
      el.dispatchEvent(new Event('input', { bubbles: true }));
    }, at);
    await new Promise((r) => setTimeout(r, 1500));
    return page.evaluate(() => new Promise((resolve) => {
      const times = []; let last = performance.now(); const end = last + 5000;
      const tick = (now) => { times.push(now - last); last = now; if (now < end) requestAnimationFrame(tick); else {
        const avg = times.reduce((a, b) => a + b, 0) / times.length;
        resolve({ frames: times.length, avgMs: +avg.toFixed(1), longShare: +(times.filter((t) => t > 50).length / times.length).toFixed(2),
          canvasPx: (() => { const c = document.querySelector('.lpv-canvas-host canvas'); return `${c.width}x${c.height}`; })() });
      } };
      requestAnimationFrame(tick);
    }));
  };
  console.log(JSON.stringify({ flying: await measure(300), forming: await measure(700) }));
} finally { await browser?.close(); await server.httpServer.close(); }
