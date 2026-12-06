import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import puppeteer from 'puppeteer-core';
import { preview } from 'vite';
import { findChrome } from './chrome.mjs';
import { revealClick } from './reveal.mjs';

const server = await preview({ logLevel: 'error', preview: { host: '127.0.0.1', port: 5201 } });
let browser;
try {
  browser = await puppeteer.launch({ executablePath: findChrome(), headless: true, args: [
    '--enable-unsafe-swiftshader', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream',
    `--use-file-for-fake-video-capture=${path.resolve('.e2e/camera.y4m')}`, '--no-first-run',
  ] });
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`${m.text()} ${m.location().url ?? ''}`); });
  await page.setViewport({ width: 1280, height: 900 });
  await page.goto(server.resolvedUrls.local[0], { waitUntil: 'networkidle0' });
  const click = (text) => revealClick(page, `button::-p-text(${text})`);
  const disabled = () => page.$eval('button::-p-text(Experience it)', (b) => b.disabled);
  const status = async (text, timeout = 90000) => page.waitForFunction((s) => document.querySelector('.lpv-scan-status')?.textContent.includes(s), { timeout }, text);
  assert.equal(await page.$('.lpv-director'), null);
  assert(await page.$('.lpv-start'), 'Public starts on a plain entry page');
  assert.equal(await page.$('canvas'), null, 'No demo renderer on the start page');
  assert.equal(await page.$('a[href*="editor"]'), null);
  await page.screenshot({ path: '.e2e/public-start-desktop.png' });
  await page.setViewport({ width: 390, height: 844 });
  await page.screenshot({ path: '.e2e/public-start-phone.png' });
  for (const [width, height] of [[320, 740], [390, 844], [768, 1024], [844, 390], [1280, 900]]) {
    await page.setViewport({ width, height });
    assert(await page.evaluate(() => {
      const card = document.querySelector('.lpv-start-content').getBoundingClientRect();
      const actions = [...document.querySelectorAll('.lpv-start-actions > *')].map((el) => el.getBoundingClientRect());
      return document.documentElement.scrollWidth <= innerWidth && card.left >= 0 && card.right <= innerWidth
        && actions.every((r) => r.height >= 44 && r.left >= card.left && r.right <= card.right)
        && Math.abs(actions[0].top - actions[1].top) < 1 && Math.abs(actions[0].height - actions[1].height) < 1
        && actions[1].left > actions[0].right && actions[0].width > actions[1].width
        && document.querySelector('.lpv-start-upload').textContent.trim() === ''
        && document.querySelector('.lpv-start-upload input').getAttribute('aria-label') === 'Upload image';
    }), `Aligned public start controls at ${width}x${height}`);
  }
  await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }]);
  assert.equal(await page.$eval('.lpv-start-actions button', (el) => getComputedStyle(el).transitionDuration), '0s');
  await page.emulateMediaFeatures([]);
  await page.setViewport({ width: 1280, height: 900 });
  await click('Scan image'); await page.waitForSelector('.lpv-scan-card'); assert(await page.$eval('.lpv-scan-card .lpv-btn-row', (el) => el.hidden), 'Scan image goes straight to the camera, no second choice');
  const publicPage = await browser.newPage();
  const publicUrl = new URL(server.resolvedUrls.local[0]);
  publicUrl.hostname = 'public.localhost'; publicUrl.pathname = '/creator/gallery';
  await publicPage.goto(publicUrl.href, { waitUntil: 'networkidle0' });
  await publicPage.waitForSelector('.lpv-director');
  await publicPage.reload({ waitUntil: 'networkidle0' });
  assert(await publicPage.$('.lpv-director'), 'Direct creator route survives reload on a website hostname');
  await publicPage.goto(new URL('/creator', publicUrl).href, { waitUntil: 'networkidle0' });
  await publicPage.waitForSelector('.lpv-creator-home');
  await publicPage.click('a[href="#/"]');
  await publicPage.waitForSelector('.lpv-start');
  assert.equal(await publicPage.$('a[href*="editor"]'), null);
  await publicPage.close();
  assert.equal(await page.$('[aria-label="Timeline scrubber"]'), null);
  await page.evaluate(() => {
    const transfer = new DataTransfer();
    transfer.items.add(new File(['bad'], 'viewer-upload.png', { type: 'image/png' }));
    document.querySelector('.lpv-root').dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: transfer }));
  });
  assert.equal(await page.$('.lpv-toast'), null, 'Viewer file drops must not edit the artwork');
  assert(await page.$('input[aria-label="Picture to match"]'));
  await status('Ready to experience', 120000);
  await click('Experience it');
  await page.waitForSelector('.lpv-scan-backdrop', { hidden: true }).catch(async (error) => {
    console.error({ errors, text: await page.evaluate(() => document.body.innerText.slice(-4000)) });
    throw error;
  });
  await page.screenshot({ path: '.e2e/gallery-viewer-desktop.png' });
  // Viewer Pause / Play / Replay really control the experience.
  const progressNow = () => page.$eval('.lpv-canvas-host', (el) => Number(el.dataset.progress));
  const settle = () => new Promise((r) => setTimeout(r, 400));
  await click('Pause'); await settle();
  const paused = await progressNow(); await settle();
  assert.equal(await progressNow(), paused, 'Pause stops the timeline');
  await page.waitForSelector('.lpv-viewer-playback button::-p-text(Play)');
  await click('Play'); await settle();
  assert(await progressNow() > paused, 'Play resumes the timeline');
  await page.evaluate(() => new Promise((r) => setTimeout(r, 1500)));
  await click('Replay'); await settle();
  assert(await progressNow() < 0.06, 'Replay starts again from the beginning');
  assert(await page.$('.lpv-viewer-playback button::-p-text(Pause)'), 'Replay plays straight away');
  await page.setViewport({ width: 390, height: 844 });
  assert(await page.$eval('.lpv-viewer-nav', (el) => {
    const r = el.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth;
  }));
  await page.screenshot({ path: '.e2e/gallery-viewer-phone.png' });
  // The small corner buttons stay on screen and do not cover the playback controls.
  for (const label of ['Scan another picture', 'Upload another picture']) assert(await page.$eval(`[aria-label="${label}"]`, (el) => {
    const r = el.getBoundingClientRect(); const bar = document.querySelector('.lpv-viewer-playback').getBoundingClientRect();
    return r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom < bar.top && r.width >= 44;
  }), `${label} is reachable in the corner`);
  // Upload another picture from the corner: it is matched and prepared like a scan.
  await (await page.$('input[aria-label="Another picture to experience"]')).uploadFile(path.resolve('public/content/ember-night/poster.png'));
  await status('Ready to experience');
  await click('Experience it');
  await page.waitForSelector('.lpv-scan-backdrop', { hidden: true }).catch(async (e) => { await page.screenshot({ path: '.e2e/upload-another-fail.png' }); throw e; });
  await page.waitForSelector('.lpv-viewer-quick');
  await click('Home'); await page.waitForSelector('.lpv-start');
  assert.equal(await page.$('canvas'), null, 'Home releases the experience renderer');
  await (await page.$('input[aria-label="Upload image"]')).uploadFile(path.resolve('public/content/ember-night/poster.png'));
  await status('Ready to experience');
  assert.equal(await disabled(), false, 'Public upload must match and fully load before entry');
  await click('Experience it');
  await page.waitForSelector('.lpv-viewer-nav');
  assert.equal(await page.$('.lpv-director'), null);
  // The whole run plays through without stopping halfway, ends on the revealed final picture with Play
  // showing, and Play then starts cleanly from the beginning (picture hidden again, Pause showing).
  const host = (key) => page.$eval('.lpv-canvas-host', (el, k) => el.dataset[k], key);
  await page.waitForFunction(() => Number(document.querySelector('.lpv-canvas-host')?.dataset.progress) >= 0.999, { timeout: 240000, polling: 500 });
  await page.waitForFunction(() => Number(document.querySelector('.lpv-canvas-host')?.dataset.pictureHide) <= 0.02, { timeout: 20000 });
  await page.waitForSelector('.lpv-viewer-playback button::-p-text(Play)', { timeout: 5000 });
  await page.screenshot({ path: '.e2e/gallery-viewer-end.png' });
  // The Play button must be the element really under the finger (not covered by the Camera/Hand switch).
  assert(await page.$eval('.lpv-play-toggle', (b) => { const r = b.getBoundingClientRect(); return b.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)); }), 'Play/Pause is not covered on a phone');
  await click('Play'); await new Promise((r) => setTimeout(r, 500));
  assert(Number(await host('progress')) < 0.06, 'Play after the end starts from the beginning');
  assert(Number(await host('pictureHide')) > 0.9, 'The final picture is hidden again at the new start');
  assert(await page.$('.lpv-viewer-playback button::-p-text(Pause)'), 'Play after the end is playing');
  await click('Home'); await page.waitForSelector('.lpv-start');
  await click('Scan image'); await page.waitForSelector('.lpv-scan-card');
  await click('Close'); await page.waitForSelector('.lpv-start');
  await page.evaluate(() => { location.hash = '#/editor/gallery'; });
  await page.waitForSelector('.lpv-director');
  assert(await page.$('input[type="file"]'), 'Creator retains upload tools');
  assert(await page.$('[aria-label="Timeline scrubber"]'));
  assert(await page.evaluate(() => {
    const director = document.querySelector('.lpv-director').getBoundingClientRect();
    return !document.querySelector('.lpv-hud-tl') && director.top >= 0 && director.left >= 0 && director.right <= innerWidth;
  }), 'Phone creator panels must not overlap');
  await page.screenshot({ path: '.e2e/gallery-creator-phone.png' });
  await page.setViewport({ width: 1280, height: 900 });
  console.log('PASS: plain public entry, matching upload, camera, Home/cancel cleanup and separate direct creator website routes');
  await page.evaluate(() => { window.galleryCanvas = document.querySelector('.lpv-canvas-host canvas'); });
  await click('Test saved picture');
  await status('Use the camera');
  assert(await disabled());
  let releaseVideo;
  let holdVideo = true;
  let corruptVideo = false;
  let giftManifest = false;
  await page.setCacheEnabled(false);
  await page.setRequestInterception(true);
  page.on('request', (request) => {
    if (giftManifest && request.url().endsWith('/content/manifest.json')) {
      const manifest = JSON.parse(fs.readFileSync('public/content/manifest.json', 'utf8'));
      manifest.posters[0].unlisted = true;
      manifest.posters[0].gift = { message: 'A little joy, just for you.', from: 'Kethan' };
      void request.respond({ status: 200, contentType: 'application/json', body: JSON.stringify(manifest) });
    } else if (corruptVideo && request.url().endsWith('/ember-night/video.mp4')) {
      void request.respond({ status: 200, contentType: 'video/mp4', body: 'not a decodable video' });
    } else if (holdVideo && request.url().endsWith('/ember-night/video.mp4')) {
      holdVideo = false; releaseVideo = () => request.continue();
    } else void request.continue();
  });
  const upload = await page.$('input[aria-label="Picture to match"]');
  await upload.uploadFile(path.resolve('public/content/ember-night/poster.png'));
  await status('Downloading and checking');
  assert(await disabled(), 'Enter must remain disabled while a media download is pending');
  // While it loads: the uploaded picture under the dot scan, and art words that keep changing (no long status text).
  assert(await page.$('.lpv-scan-aligned-frame .lpv-scan-picture'), 'The uploaded picture shows during the dot scan');
  const firstWord = await page.$eval('.lpv-scan-word', (el) => el.textContent);
  assert.match(firstWord, /^[A-Z][a-z]+ing…$/);
  await page.waitForFunction((w) => document.querySelector('.lpv-scan-word')?.textContent !== w, { timeout: 5000 }, firstWord);
  assert.equal(await page.$eval('.lpv-scan-status', (el) => el.innerText.trim().endsWith('…')), true, 'Only the word is visible while loading');
  await page.screenshot({ path: '.e2e/gallery-scan-loading.png' });
  const downloadDeadline = Date.now() + 10000;
  while (!releaseVideo) {
    assert(Date.now() < downloadDeadline, 'Expected the preparation video request');
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  await releaseVideo();
  await status('Ready to experience');
  assert.equal(await disabled(), false);
  // Loading includes measuring this device: by the time Experience it turns on, the sharpness is chosen
  // and the experience is loaded, waiting paused at its start (hidden calibration left no trace).
  assert(Number(await page.$eval('.lpv-canvas-host', (el) => el.dataset.pixelRatio)) > 0, 'speed measured while preparing');
  assert.equal(await page.$eval('.lpv-canvas-host canvas', (el) => el.style.opacity), '');
  fs.mkdirSync('.e2e', { recursive: true });
  await page.screenshot({ path: '.e2e/gallery-scan-ready.png' });
  await click('Experience it');
  await page.waitForSelector('.lpv-scan-backdrop', { hidden: true, timeout: 60000 });
  assert(await page.evaluate(() => window.galleryCanvas === document.querySelector('.lpv-canvas-host canvas')));
  await page.screenshot({ path: '.e2e/gallery-scan-open.png' });
  console.log('PASS: real image feature match, readiness gate, video loaded and existing renderer preserved');
  await click('Test saved picture');
  await status('Use the camera');
  await page.setViewport({ width: 390, height: 844 });
  await page.screenshot({ path: '.e2e/gallery-scan-phone.png' });
  assert(await page.$eval('.lpv-scan-card', (el) => {
    const r = el.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight;
  }));
  await click('Use camera');
  await status('Ready to experience', 120000);
  assert.equal(await disabled(), false);
  // The camera only opened because at least 80% of the picture's parts matched the saved picture.
  const cameraMatch = Number(await page.$eval('.lpv-scan-meter', (el) => el.dataset.match));
  console.log(`camera part-by-part match: ${(cameraMatch * 100).toFixed(0)}%`);
  assert(cameraMatch >= 0.8, 'A camera scan opens only at 80% match or more');
  assert.equal(await page.$('.lpv-scan-video'), null);
  await click('Close');
  assert(await page.evaluate(() => window.galleryCanvas === document.querySelector('.lpv-canvas-host canvas')));
  console.log('PASS: real fake-camera match, camera released after match, cancel and phone bounds');
  await click('Test saved picture'); await status('Use the camera');
  const noMatchInput = await page.$('input[aria-label="Picture to match"]');
  await noMatchInput.uploadFile(path.resolve('public/demo/photo/picture.jpg'));
  await status('No match found'); assert(await disabled());
  await click('Close');
  console.log('PASS: unrelated uploaded picture cannot enable Experience it');
  corruptVideo = true;
  await click('Test saved picture'); await status('Use the camera');
  const failedInput = await page.$('input[aria-label="Picture to match"]');
  await failedInput.uploadFile(path.resolve('public/content/ember-night/poster.png'));
  await status('could not be decoded'); assert(await disabled());
  await click('Close'); corruptVideo = false;
  console.log('PASS: corrupt video keeps Experience it disabled');
  giftManifest = true;
  for (const source of ['upload', 'camera']) {
    await page.goto(server.resolvedUrls.local[0], { waitUntil: 'networkidle0' });
    if (source === 'upload') {
      await (await page.$('input[aria-label="Upload image"]')).uploadFile(path.resolve('public/content/ember-night/poster.png'));
    } else {
      await click('Scan image');
    }
    await status('Ready to experience', 120000);
    await page.waitForSelector('[data-testid="matched-gift-intro"]');
    assert.equal(await page.$eval('#scan-title', (el) => el.textContent), 'A gift for you');
    assert(await page.$eval('.lpv-gift-intro', (el) => el.textContent.includes('From Kethan') && el.textContent.includes('A little joy, just for you.')));
    assert.equal(await page.$('button::-p-text(Experience it)'), null);
    assert.equal(await page.$eval('button::-p-text(Open gift)', (el) => el.disabled), false);
    assert.equal(await page.$('.lpv-scan-video'), null);
    await page.screenshot({ path: `.e2e/matched-gift-${source}.png` });
    await click('Open gift');
    await page.waitForSelector('.lpv-scan-backdrop', { hidden: true });
    await page.waitForSelector('.lpv-viewer-nav');
    await click('Home'); await page.waitForSelector('.lpv-start');
  }
  giftManifest = false;
  await click('Scan image'); await page.waitForSelector('.lpv-scan-card');
  assert.equal(await page.$('[data-testid="matched-gift-intro"]'), null, 'Gift intro must not leak into a new scan');
  await click('Close');
  console.log('PASS: camera and uploaded gift matches show message/sender before Open gift; Home resets the intro');
  // After a camera match the experience keeps tracking the real picture, so it stays fixed on it.
  await page.goto(server.resolvedUrls.local[0], { waitUntil: 'networkidle0' });
  await click('Scan image');
  await status('Ready to experience', 120000);
  await click('Experience it');
  await page.waitForSelector('.lpv-scan-backdrop', { hidden: true, timeout: 60000 });
  await page.waitForFunction(() => document.querySelector('.lpv-canvas-host')?.dataset.viewMode === 'camera', { timeout: 30000 });
  await page.waitForFunction(() => document.querySelector('.lpv-canvas-host')?.dataset.motionTracking === 'picture', { timeout: 60000 });
  await new Promise((resolve) => setTimeout(resolve, 800));
  await page.screenshot({ path: '.e2e/gallery-tracking-locked.png' });
  // The phone's motion sensor reads tilt like a level: upright 90°, flat 0°.
  const tilt = (beta) => page.evaluate((b) => { window.dispatchEvent(new DeviceOrientationEvent('deviceorientation', { alpha: 30, beta: b, gamma: 0 })); return document.querySelector('.lpv-canvas-host').dataset.phoneTilt; }, beta);
  assert.equal(await tilt(90), '90');
  assert.equal(await tilt(0), '0');
  // Motion events never lose the picture: it keeps tracking, or (once the lock has settled) stays anchored at
  // the picture's place for the rest of the animation and only turns with the phone.
  await new Promise((resolve) => setTimeout(resolve, 300));
  assert(['picture', 'anchored'].includes(await page.$eval('.lpv-canvas-host', (el) => el.dataset.motionTracking)), 'Motion events while the picture is in view keep it held');
  await click('Home'); await page.waitForSelector('.lpv-start');
  console.log('PASS: Camera view locks onto the real picture after the scan and follows it');
  // Fake-camera Chrome flags can override browser permission settings. Reject the
  // real API deterministically for this final denial-path check instead.
  await page.evaluate(() => {
    navigator.mediaDevices.getUserMedia = async () => { throw new DOMException('Camera denied for test', 'NotAllowedError'); };
  });
  await click('Scan image'); await status('Camera access was blocked');
  assert.equal(await page.$eval('.lpv-scan-card .lpv-btn-row', (el) => el.hidden), false, 'After a failure the camera/upload choice comes back');
  assert(await disabled());
  assert.equal(await page.$eval('button::-p-text(Upload picture)', (button) => button.disabled), false);
  await click('Close');
  console.log('PASS: camera denial retains the upload alternative');
  assert.deepEqual(errors, []);
} finally { await browser?.close(); await server.httpServer.close(); }
