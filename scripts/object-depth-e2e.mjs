import assert from 'node:assert/strict';
import path from 'node:path';
import puppeteer from 'puppeteer-core';
import { preview } from 'vite';
import { findChrome } from './chrome.mjs';

// Picture hides while its layers play and soaks back in afterwards; Object shows no room.
const server = await preview({ logLevel: 'error', preview: { host: '127.0.0.1', port: 5209 } });
let browser;
try {
  browser = await puppeteer.launch({ executablePath: findChrome(), headless: true, args: [
    '--enable-unsafe-swiftshader', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream',
    `--use-file-for-fake-video-capture=${path.resolve('.e2e/camera.y4m')}`, '--no-first-run',
  ] });
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
  await page.setViewport({ width: 390, height: 844 });
  await page.goto(server.resolvedUrls.local[0] + '#/editor/gallery', { waitUntil: 'networkidle0' });
  const input = async (label, file) => (await page.$(`input[aria-label="${label}"]`)).uploadFile(path.resolve(file));
  const host = (key) => page.$eval('.lpv-canvas-host', (el, key) => el.dataset[key], key);
  const chooseMode = async (label) => (await page.$(`.lpv-mode-switch button::-p-text(${label})`)).click();
  const scrub = (value) => page.$eval('[aria-label="Timeline scrubber"]', (el, value) => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, String(value));
    el.dispatchEvent(new Event('input', { bubbles: true }));
  }, value);
  const pickDisplay = async (label) => {
    if (await page.$('.lpv-director.collapsed')) { await page.click('.lpv-director-toggle'); await page.waitForSelector('.lpv-director-body'); }
    await page.evaluate((label) => {
    const button = [...document.querySelectorAll('[aria-label="What is it"] button')].find((el) => el.textContent.startsWith(label));
      button.scrollIntoView({ block: 'center' }); button.click();
    }, label);
  };
  const hideLevel = () => host('pictureHide').then(Number);

  await page.waitForSelector('.lpv-finalize');
  await input('Upload artwork', 'public/content/ember-night/poster.png');
  await page.waitForSelector('[aria-label="Timeline scrubber"]');
  await input('Upload photo layers', 'public/demo/photo/picture.jpg');
  await page.waitForFunction(() => document.querySelector('.lpv-toast')?.textContent.includes('Added 1 photo'));
  await chooseMode('Hand');
  await page.waitForFunction(() => document.querySelector('.lpv-canvas-host')?.dataset.viewMode === 'hand');
  await page.click('[aria-label="Pause timeline"]');

  await scrub(350);
  await page.waitForFunction(() => Number(document.querySelector('.lpv-canvas-host').dataset.pictureHide) > 0.85, { timeout: 15000 });
  assert.equal(await host('roomVisible'), 'true', 'Pictures keep the gallery room in Hand view');
  await page.screenshot({ path: '.e2e/picture-hidden-while-playing.png' });
  await scrub(1000);
  await page.waitForFunction(() => Number(document.querySelector('.lpv-canvas-host').dataset.pictureHide) < 0.05, { timeout: 15000 });
  await page.screenshot({ path: '.e2e/picture-absorbed-after.png' });
  console.log('PASS: the scanned picture steps aside while layers play and soaks back in afterwards');

  await pickDisplay('Object');
  await page.waitForFunction(() => document.querySelector('.lpv-canvas-host')?.dataset.display === 'object');
  assert.equal(await host('roomVisible'), 'false', 'Objects never show the 3D room');
  await scrub(350);
  await page.waitForFunction(() => Number(document.querySelector('.lpv-canvas-host').dataset.pictureHide) > 0.85, { timeout: 15000 });
  await page.screenshot({ path: '.e2e/object-hand-no-room.png' });
  assert.match(await page.$eval('.lpv-mode-switch', (el) => el.textContent), /no room/);
  await chooseMode('Camera');
  await page.waitForFunction(() => document.querySelector('.lpv-canvas-host')?.dataset.viewMode === 'camera');
  assert.equal(await host('roomVisible'), 'false');
  await chooseMode('Hand');
  await page.waitForFunction(() => document.querySelector('.lpv-canvas-host')?.dataset.viewMode === 'hand');
  assert.equal(await host('roomVisible'), 'false', 'Returning to Hand keeps objects roomless');
  await pickDisplay('Picture');
  await page.waitForFunction(() => document.querySelector('.lpv-canvas-host')?.dataset.roomVisible === 'true');
  console.log('PASS: objects show no room in Hand or Camera view; switching back to Picture restores the room');
  assert.equal(await hideLevel() >= 0, true);

  // A video can be trimmed and split into frame layers, which then list as picture layers.
  const photosBefore = await page.$$eval('[data-order-key^="photo:"]', (rows) => rows.length);
  await input('Upload video clips', 'public/content/ember-night/video.mp4');
  await page.waitForSelector('[role="dialog"][aria-label="Use this video"]');
  await page.waitForFunction(() => Number(document.querySelector('[aria-label="Video end"]')?.max) > 0.5);
  const setRange = (label, value) => page.$eval(`[aria-label="${label}"]`, (el, value) => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, String(value));
    el.dispatchEvent(new Event('input', { bubbles: true }));
  }, value);
  await setRange('Video start', 0.5);
  await page.click('.lpv-video-sheet [aria-label="Add it as"] button:nth-child(2)');
  await page.waitForSelector('[aria-label="Number of frames"]');
  await setRange('Number of frames', 3);
  await page.screenshot({ path: '.e2e/video-split-frames.png' });
  await page.click('.lpv-video-sheet-actions .primary');
  await page.waitForFunction((n) => document.querySelectorAll('[data-order-key^="photo:"]').length === n + 3, { timeout: 30000 }, photosBefore);
  assert.equal(await page.$('[role="dialog"][aria-label="Use this video"]'), null);
  console.log('PASS: a chosen part of a video splits into three frame layers');
  assert.deepEqual(errors, []);
} finally { await browser?.close(); await server.httpServer.close(); }
