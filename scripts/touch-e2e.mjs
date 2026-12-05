import assert from 'node:assert/strict';
import path from 'node:path';
import puppeteer, { KnownDevices } from 'puppeteer-core';
import { preview } from 'vite';
import { findChrome } from './chrome.mjs';

const server = await preview({ logLevel: 'error', preview: { host: '127.0.0.1', port: 5206 } });
let browser;
try {
  browser = await puppeteer.launch({ executablePath: findChrome(), headless: true, args: ['--enable-unsafe-swiftshader'] });
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.emulate(KnownDevices['iPhone 13']);
  const base = server.resolvedUrls.local[0];
  await page.goto(base, { waitUntil: 'networkidle0' });
  await page.tap('.lpv-start-actions button');
  await page.waitForSelector('.lpv-scan-card');
  assert.equal(await page.$eval('.lpv-scan-card button', (el) => document.activeElement === el), true);
  await page.keyboard.down('Shift'); await page.keyboard.press('Tab'); await page.keyboard.up('Shift');
  assert(await page.evaluate(() => document.activeElement?.closest('.lpv-scan-card') !== null));
  await page.keyboard.press('Escape');
  await page.waitForSelector('.lpv-start');
  await page.goto(base + '?tier=low#/editor/gallery', { waitUntil: 'networkidle0' });
  await page.waitForSelector('.lpv-canvas-host canvas');
  await (await page.$('input[aria-label="Upload artwork"]')).uploadFile(path.resolve('public/content/ember-night/poster.png'));
  await page.waitForSelector('.lpv-empty-stage', { hidden: true });
  await page.waitForSelector('.lpv-finalize input');
  assert.equal(await page.$eval('.lpv-finalize input', (el) => getComputedStyle(el).fontSize), '16px');
  await page.tap('.lpv-mode-switch button[aria-pressed="true"]');
  await page.waitForFunction(() => document.querySelector('.lpv-director')?.getBoundingClientRect().height < 100);
  // Layout size stays a full touch target; the 3 s idle shrink is only visual and any touch restores it.
  assert(await page.$eval('.lpv-mode-switch button', (el) => el.offsetHeight >= 48));
  await page.waitForFunction(() => document.querySelector('.lpv-root')?.classList.contains('lpv-idle'), { timeout: 8000 });
  await page.touchscreen.tap(5, 300);
  await page.waitForFunction(() => !document.querySelector('.lpv-root')?.classList.contains('lpv-idle'));
  await page.evaluate(() => {
    window.touchCount = 0;
    window.touchCanvas = document.querySelector('canvas');
    window.touchCanvas.addEventListener('pointermove', (event) => {
      if (event.isTrusted && event.pointerType === 'touch') window.touchCount++;
    });
  });
  const cdp = await page.createCDPSession();
  await page.screenshot({ path: '.e2e/touch-before.png' });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: 130, y: 420 }] });
  for (let i = 1; i <= 12; i++) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: 130 + i * 10, y: 420 + i * 2 }] });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  assert(await page.evaluate(() => window.touchCount >= 3 && window.touchCanvas === document.querySelector('canvas') && scrollY === 0));
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ id: 1, x: 140, y: 420 }, { id: 2, x: 230, y: 420 }] });
  for (let i = 1; i <= 6; i++) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ id: 1, x: 140 - i * 4, y: 420 }, { id: 2, x: 230 + i * 4, y: 420 }] });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await page.screenshot({ path: '.e2e/touch-after.png' });
  await page.$eval('.lpv-canvas-host', (el) => { el.style.width = '300px'; });
  await page.waitForFunction(() => {
    const canvas = document.querySelector('.lpv-canvas-host canvas');
    // 300 CSS px at the low-tier cap (1.5×), or a little less while adaptive quality steps down under load (min 0.85×).
    return canvas && canvas.width >= 255 && canvas.width <= 450 && Math.round(canvas.getBoundingClientRect().width) === 300;
  });
  await page.$eval('.lpv-canvas-host', (el) => { el.style.width = ''; });
  await page.setViewport({ width: 844, height: 390, isMobile: true, hasTouch: true, deviceScaleFactor: 3 });
  await page.waitForFunction(() => Math.round(document.querySelector('canvas').getBoundingClientRect().width) === 844 - 368);
  assert(await page.evaluate(() => {
    const mode = document.querySelector('.lpv-mode-switch').getBoundingClientRect();
    const director = document.querySelector('.lpv-director').getBoundingClientRect();
    return !document.querySelector('.lpv-hud-tl') && director.bottom <= mode.top && director.right <= mode.left;
  }), 'Landscape controls must not overlap');
  await page.screenshot({ path: '.e2e/touch-landscape.png' });
  await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }]);
  assert.equal(await page.$eval('.lpv-root button', (el) => getComputedStyle(el).transitionDuration), '0s');
  assert.deepEqual(errors, []);
  console.log('PASS: touch drag/pinch, retained renderer, coarse controls, dialog focus/Escape, reduced motion, low-tier DPR and container resize');
} finally { await browser?.close(); await server.httpServer.close(); }
