import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import puppeteer from 'puppeteer-core';
import { preview } from 'vite';
import { findChrome } from './chrome.mjs';

const server = await preview({ logLevel: 'error', preview: { host: '127.0.0.1', port: 5202 } });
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
  const click = async (text) => { const button = await page.waitForSelector(`button::-p-text(${text})`); await button.click(); };
  const input = async (label, file) => (await page.$(`input[aria-label="${label}"]`)).uploadFile(path.resolve(file));
  const saved = () => page.waitForFunction(() => document.querySelector('.lpv-finalize')?.textContent.includes('Finalized on this device'), { timeout: 180000 });
  const readDrafts = () => page.evaluate(async () => {
    const db = await new Promise((resolve, reject) => { const req = indexedDB.open('ar-poster', 1); req.onsuccess = () => resolve(req.result); req.onerror = () => reject(req.error); });
    try { return await new Promise((resolve, reject) => {
      const req = db.transaction('drafts').objectStore('drafts').getAll();
      req.onsuccess = () => resolve(req.result.map((draft) => ({ id: draft.id, poster: draft.poster, files: Object.keys(draft.files), target: draft.target?.length })));
      req.onerror = () => reject(req.error);
    }); } finally { db.close(); }
  });
  await page.waitForSelector('.lpv-finalize');
  await click('Finalize experience');
  await page.waitForFunction(() => document.querySelector('.lpv-finalize')?.textContent.includes('preview-only'));
  assert.equal((await readDrafts()).length, 0);
  await input('Upload artwork', 'public/content/ember-night/poster.png');
  await page.waitForFunction(() => document.querySelector('.lpv-toast')?.textContent.includes('Loaded artwork'));
  await input('Upload video clips', 'public/content/ember-night/video.mp4');
  await page.waitForFunction(() => document.querySelector('.lpv-toast')?.textContent.includes('Added 1 video'));
  await input('Upload photo layers', 'public/demo/photo/picture.jpg');
  await page.waitForFunction(() => document.querySelector('.lpv-toast')?.textContent.includes('Added 1 photo'));
  await click('Preview videos');
  await page.waitForFunction(() => document.querySelector('button[aria-pressed="true"]') &&
    [...document.querySelectorAll('button[aria-pressed="true"]')].some((el) => el.textContent === 'Preview videos'));
  await click('Preview photos');
  await page.waitForFunction(() => [...document.querySelectorAll('button[aria-pressed="true"]')].some((el) => el.textContent === 'Preview photos'));
  const setSlider = async (label, value) => page.evaluate((label, value) => {
    const row = [...document.querySelectorAll('.lpv-slider')].find((el) => el.querySelector('span')?.textContent === label);
    const input = row.querySelector('input');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, String(value));
    input.dispatchEvent(new Event('input', { bubbles: true }));
  }, label, value);
  await page.select('#gallery-layer', 'artwork');
  await setSlider('Layer size', 0.95);
  await page.select('#gallery-layer', 'video:0');
  const typeValue = async (label, text, key = 'Enter') => {
    const field = await page.$(`input[aria-label="${label} value"]`);
    await field.click({ clickCount: 3 });
    await page.keyboard.down('Control'); await page.keyboard.press('A'); await page.keyboard.up('Control');
    await page.keyboard.type(text); await page.keyboard.press(key);
  };
  await typeValue('Layer left / right', '0.47');
  assert.equal(await page.$eval('input[aria-label="Layer left / right"]', (el) => el.value), '0.45');
  await typeValue('Layer left / right', '1.8', 'Escape');
  assert.equal(await page.$eval('input[aria-label="Layer left / right value"]', (el) => el.value), '0.45');
  await typeValue('Layer left / right', '99');
  assert.equal(await page.$eval('input[aria-label="Layer left / right"]', (el) => el.value), '3');
  await click('Centre layer');
  assert.equal(await page.$eval('input[aria-label="Layer left / right"]', (el) => el.value), '0');
  await setSlider('Layer left / right', 0.4);
  await setSlider('Layer rotation', 15);
  await page.select('#gallery-layer', 'photo:0');
  await setSlider('Layer up / down', 0.25);
  await setSlider('Layer size', 0.8);
  await setSlider('Layer width', 1.2);
  await click('Restore proportions');
  assert.equal(await page.$eval('input[aria-label="Layer width"]', (el) => el.value), '1');
  assert.equal(await page.$eval('input[aria-label="Layer size"]', (el) => el.value), '0.8');
  await setSlider('Layer width', 1.2);
  await setSlider('Smoke left / right', -0.3);
  await page.evaluate(() => [...document.querySelectorAll('.lpv-check')].find((el) => el.textContent === 'Show smoke').querySelector('input').click());
  await page.$eval('[aria-label="Experience title"]', (el) => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, 'A finalized memory');
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await page.select('[aria-label="Default view mode"]', 'hand');
  await page.$eval('#wall-message', (el) => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(el, 'Every moment matters');
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await click('Finalize experience'); await saved();
  const first = (await readDrafts())[0];
  assert.equal(first.poster.title, 'A finalized memory');
  assert(first.target > 0); assert.equal(first.poster.gallery.settings.wallMessage, 'Every moment matters');
  assert.equal(first.poster.gallery.mode, 'photos'); assert.equal(first.poster.gallery.defaultMode, 'hand');
  assert.equal(first.files.length, 3);
  assert.equal(first.poster.gallery.settings.smokeEnabled, false);
  assert.equal(first.poster.gallery.settings.artworkPlacement.scale, 0.95);
  assert.equal(first.poster.gallery.settings.smokeX, -0.3);
  assert.equal(first.poster.gallery.settings.videoPlacements[0].x, 0.4);
  assert.equal(first.poster.gallery.settings.videoPlacements[0].rotation, 15);
  assert.equal(first.poster.gallery.settings.photoPlacements[0].y, 0.25);
  assert.equal(first.poster.gallery.settings.photoPlacements[0].scale, 0.8);
  assert.equal(first.poster.gallery.settings.photoPlacements[0].width, 1.2);
  console.log('PASS: finalization compiles a target and persists full settings, video and photo assets');

  await page.reload({ waitUntil: 'networkidle0' });
  await page.waitForSelector('[aria-label="Reopen saved gallery"]');
  await page.select('[aria-label="Reopen saved gallery"]', first.id);
  await page.waitForFunction(() => document.querySelector('#wall-message')?.value === 'Every moment matters');
  await page.waitForFunction(() => document.querySelector('.lpv-finalize')?.textContent.includes('Loaded finalized experience'));
  assert.equal(await page.$eval('[aria-label="Experience title"]', (el) => el.value), 'A finalized memory');
  await page.select('#gallery-layer', 'photo:0');
  assert.equal(await page.evaluate(() => [...document.querySelectorAll('.lpv-layer-controls .lpv-slider')]
    .find((el) => el.querySelector('span')?.textContent === 'Layer up / down').querySelector('input').value), '0.25');
  await page.$eval('.lpv-layer-controls', (el) => el.scrollIntoView());
  await page.waitForSelector('.lpv-toast', { hidden: true });
  await page.screenshot({ path: '.e2e/gallery-layer-controls-phone.png' });
  await input('Upload photo layers', 'public/content/ember-night/poster.png');
  await page.waitForFunction(() => document.querySelectorAll('#gallery-layer option').length === 4);
  await page.select('#gallery-layer', 'photo:1');
  await setSlider('Layer rotation', 30);
  await click('Reset selected layer');
  assert.equal(await page.evaluate(() => [...document.querySelectorAll('.lpv-layer-controls .lpv-slider')]
    .find((el) => el.querySelector('span')?.textContent === 'Layer rotation').querySelector('input').value), '0');
  await setSlider('Layer left / right', 0.6);
  await page.click('button[aria-label="Remove picture.jpg"]');
  await page.waitForFunction(() => document.querySelectorAll('#gallery-layer option').length === 3);
  await page.select('#gallery-layer', 'photo:0');
  assert.equal(await page.evaluate(() => [...document.querySelectorAll('.lpv-layer-controls .lpv-slider')]
    .find((el) => el.querySelector('span')?.textContent === 'Layer left / right').querySelector('input').value), '0.6');
  await page.$eval('#wall-message', (el) => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(el, 'A corrected memory');
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await click('Finalize experience'); await saved();
  assert.equal((await readDrafts()).length, 1, 'Corrections must update the saved experience, not duplicate it');
  assert.equal((await readDrafts())[0].poster.gallery.settings.wallMessage, 'A corrected memory');
  assert.equal((await readDrafts())[0].poster.gallery.settings.photoPlacements[0].x, 0.6);
  console.log('PASS: individual artwork/video/photo transforms and smoke settings save/reopen; reset and layer removal preserve the remaining placements');
  await page.click('[aria-label="Pause timeline"]');
  await page.$eval('[aria-label="Timeline scrubber"]', (el) => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, '960');
    el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true }));
  });

  // The creator and viewer use the same engine mode contract.
  await page.evaluate(() => {
    window.initialCanvas = document.querySelector('.lpv-canvas-host canvas');
    window.cameraStarts = 0;
    const original = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    window.nativeGetUserMedia = original;
    navigator.mediaDevices.getUserMedia = (...args) => { window.cameraStarts++; return original(...args); };
  });
  const chooseMode = async (label) => (await page.$(`.lpv-mode-switch button::-p-text(${label})`)).click();
  await chooseMode('Camera');
  await page.waitForFunction(() => document.querySelector('.lpv-canvas-host')?.dataset.viewMode === 'camera');
  await page.waitForSelector('.lpv-director.collapsed');
  assert.equal(await page.$eval('.lpv-canvas-host', (el) => el.dataset.roomVisible), 'false');
  assert(await page.$eval('.lpv-live-camera', (el) => !el.hidden && el.readyState >= 2 && el.srcObject.getVideoTracks()[0].readyState === 'live'));
  await page.evaluate(() => { window.sameStream = document.querySelector('.lpv-live-camera').srcObject; });
  await page.screenshot({ path: '.e2e/gallery-creator-camera.png' });
  await chooseMode('Hand'); await chooseMode('Camera');
  assert(await page.evaluate(() => window.sameStream === document.querySelector('.lpv-live-camera').srcObject && window.initialCanvas === document.querySelector('.lpv-canvas-host canvas')));
  assert.equal(await page.evaluate(() => window.cameraStarts), 1);
  await chooseMode('Hand');
  assert(await page.$eval('.lpv-live-camera', (el) => el.hidden));
  await page.screenshot({ path: '.e2e/gallery-creator-hand.png' });
  console.log('PASS: creator camera is live with no room shell; hand restores the room using the same renderer and camera stream');

  await page.click('.lpv-director a[href="#/"]');
  await page.waitForSelector('.lpv-start');
  assert(await page.evaluate(() => window.sameStream.getTracks().every((track) => track.readyState === 'ended')));
  await click('Scan image');
  await page.waitForFunction(() => document.querySelector('.lpv-scan-status')?.textContent.includes('Use the camera'));
  await click('Use camera');
  await page.waitForFunction(() => document.querySelector('.lpv-scan-status')?.textContent.includes('Ready to experience'), { timeout: 120000 });
  assert.equal(await page.$eval('.lpv-scan-card strong', (el) => el.textContent), 'A finalized memory');
  await click('Experience it');
  await page.waitForSelector('.lpv-scan-backdrop', { hidden: true, timeout: 60000 });
  await page.waitForSelector('.lpv-toast', { hidden: true });
  assert.equal(await page.$eval('.lpv-root', (el) => el.dataset.experienceId), first.id);
  assert.equal(await page.$('.lpv-director'), null);
  assert.equal(await page.$('input[type="file"]'), null);
  await page.screenshot({ path: '.e2e/gallery-finalized-viewer-hand.png' });
  await chooseMode('Camera');
  await page.waitForFunction(() => document.querySelector('.lpv-canvas-host')?.dataset.roomVisible === 'false');
  await page.screenshot({ path: '.e2e/gallery-finalized-viewer-camera.png' });
  for (const size of [{ width: 390, height: 844 }, { width: 844, height: 390 }]) {
    await page.setViewport(size);
    assert(await page.$eval('.lpv-mode-switch', (el) => {
      const r = el.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight;
    }));
  }
  await chooseMode('Hand');
  await page.evaluate(() => {
    const feed = document.querySelector('.lpv-live-camera').srcObject;
    feed.getVideoTracks()[0].dispatchEvent(new Event('ended'));
    navigator.mediaDevices.getUserMedia = async () => { throw new DOMException('Denied for test', 'NotAllowedError'); };
  });
  await chooseMode('Camera');
  await page.waitForFunction(() => document.querySelector('.lpv-mode-switch')?.textContent.includes('blocked'));
  assert.equal(await page.$eval('.lpv-canvas-host', (el) => el.dataset.roomVisible), 'true');
  await page.evaluate(() => {
    let starts = 0;
    navigator.mediaDevices.getUserMedia = async (...args) => {
      const feed = await window.nativeGetUserMedia(...args);
      if (starts++ === 0) {
        window.lateFeed = feed;
        await new Promise((resolve) => { window.releaseLateCamera = resolve; });
      }
      return feed;
    };
  });
  await chooseMode('Camera');
  await page.waitForFunction(() => !!window.releaseLateCamera);
  await chooseMode('Hand'); await chooseMode('Camera');
  await page.waitForFunction(() => document.querySelector('.lpv-canvas-host')?.dataset.viewMode === 'camera');
  await page.evaluate(() => { window.newestFeed = document.querySelector('.lpv-live-camera').srcObject; window.releaseLateCamera(); });
  await page.waitForFunction(() => window.lateFeed.getTracks().every((track) => track.readyState === 'ended'));
  assert(await page.evaluate(() => document.querySelector('.lpv-live-camera').srcObject === window.newestFeed));
  await page.goto(server.resolvedUrls.local[0] + '#/editor');
  await page.waitForFunction(() => window.newestFeed.getTracks().every((track) => track.readyState === 'ended'));
  console.log('PASS: a late camera permission result cannot replace a newer feed; leaving stops the live stream');
  console.log('PASS: viewer scans the finalized draft, opens its saved media, supports phone/landscape modes and camera-denied fallback');
  assert.deepEqual(errors, []);
} finally { await browser?.close(); await server.httpServer.close(); }
