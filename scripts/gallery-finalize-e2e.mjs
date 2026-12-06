import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import puppeteer from 'puppeteer-core';
import { preview } from 'vite';
import { findChrome } from './chrome.mjs';
import { reveal, revealClick } from './reveal.mjs';

const server = await preview({ logLevel: 'error', preview: { host: '127.0.0.1', port: 5202 } });
let browser;
try {
  browser = await puppeteer.launch({ executablePath: findChrome(), headless: true, args: [
    '--enable-unsafe-swiftshader', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream',
    `--use-file-for-fake-video-capture=${path.resolve('.e2e/camera.y4m')}`, '--no-first-run',
  ] });
  const page = await browser.newPage();
  const errors = [];
  await page.evaluateOnNewDocument(() => {
    window.testVideos = [];
    const create = document.createElement;
    document.createElement = function (...args) {
      const element = create.apply(this, args);
      if (args[0] === 'video') window.testVideos.push(element);
      return element;
    };
  });
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
  await page.setViewport({ width: 390, height: 844 });
  await page.goto(server.resolvedUrls.local[0] + '#/editor/gallery', { waitUntil: 'networkidle0' });
  const click = (text) => revealClick(page, `button::-p-text(${text})`);
  const selectLayer = (key) => revealClick(page, `[data-layer-key="${key}"]`);
  const selectedLayer = () => page.$eval('[data-layer-key][aria-pressed="true"]', (el) => el.dataset.layerKey);
  const input = async (label, file) => (await page.$(`input[aria-label="${label}"]`)).uploadFile(path.resolve(file));
  const saved = () => page.waitForFunction(() => document.querySelector('.lpv-finalize')?.textContent.includes('Finalized on this device'), { timeout: 180000 });
  const readDrafts = () => page.evaluate(async () => {
    const db = await new Promise((resolve, reject) => { const req = indexedDB.open('ar-poster', 1); req.onsuccess = () => resolve(req.result); req.onerror = () => reject(req.error); });
    try { return await new Promise((resolve, reject) => {
      const req = db.transaction('drafts').objectStore('drafts').getAll();
      req.onsuccess = () => resolve(req.result.map((draft) => ({ id: draft.id, poster: draft.poster, files: Object.keys(draft.files), sizes: Object.values(draft.files).map((file) => file?.size), target: draft.target?.length })));
      req.onerror = () => reject(req.error);
    }); } finally { db.close(); }
  });
  await page.waitForSelector('.lpv-finalize');
  assert(await page.$eval('[aria-label="Undo edit"]', (el) => el.disabled));
  await page.select('[aria-label="Default view mode"]', 'hand');
  assert.equal(await page.$eval('[aria-label="Undo edit"]', (el) => el.disabled), false);
  await page.click('[aria-label="Undo edit"]');
  assert.equal(await page.$eval('[aria-label="Default view mode"]', (el) => el.value), 'camera');
  await page.$eval('[aria-label="Experience title"]', (el) => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, 'Temporary title');
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await page.click('[aria-label="Undo edit"]');
  assert.equal(await page.$eval('[aria-label="Experience title"]', (el) => el.value), 'My gallery');
  await click('Finalize experience');
  await page.waitForFunction(() => document.querySelector('.lpv-finalize')?.textContent.includes('preview-only'));
  assert.equal((await readDrafts()).length, 0);
  await input('Upload artwork', 'public/content/ember-night/poster.png');
  await page.waitForFunction(() => document.querySelector('.lpv-toast')?.textContent.includes('Loaded artwork'));
  await input('Upload video clips', 'public/content/ember-night/video.mp4');
  // Choose the part of the video: the sheet shows its real length, then Add keeps it as a video layer.
  await page.waitForSelector('[role="dialog"][aria-label="Use this video"]');
  await page.waitForFunction(() => Number(document.querySelector('[aria-label="Video end"]')?.max) > 0.5);
  await page.screenshot({ path: '.e2e/video-part-sheet.png' });
  await page.click('.lpv-video-sheet-actions .primary');
  await page.waitForFunction(() => document.querySelector('.lpv-toast')?.textContent.includes('Added 1 video'));
  await page.waitForFunction(() => document.querySelector('.lpv-canvas-host')?.dataset.targetVideoActive === 'true');
  await page.waitForFunction(() => window.testVideos.filter((video) => video.getAttribute('src')).length === 1 &&
    !window.testVideos.find((video) => video.getAttribute('src')).paused);
  await page.evaluate(() => {
    window.mainClip = window.testVideos.find((video) => video.getAttribute('src'));
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => !!window.testHidden });
    window.testHidden = true; document.dispatchEvent(new Event('visibilitychange'));
  });
  assert(await page.evaluate(() => window.mainClip.paused));
  const hiddenProgress = await page.$eval('[aria-label="Timeline scrubber"]', (el) => el.value);
  await new Promise((resolve) => setTimeout(resolve, 300));
  assert.equal(await page.$eval('[aria-label="Timeline scrubber"]', (el) => el.value), hiddenProgress);
  await page.evaluate(() => { window.testHidden = false; document.dispatchEvent(new Event('visibilitychange')); });
  await page.waitForFunction(() => !window.mainClip.paused);
  await page.setOfflineMode(true);
  const videoTime = await page.evaluate(() => window.mainClip.currentTime);
  await page.waitForFunction((time) => window.mainClip.currentTime > time + 0.2, {}, videoTime);
  await page.setOfflineMode(false);
  assert(await page.evaluate(() => window.mainClip === window.testVideos.find((video) => video.getAttribute('src'))));
  console.log('PASS: one decoder for one clip, offline blob playback, hidden-tab pause and retained video resume');
  await page.click('[aria-label="Pause timeline"]');
  await page.$eval('[aria-label="Timeline scrubber"]', (el) => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, '500');
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await page.setViewport({ width: 1440, height: 900 });
  await page.waitForFunction(() => {
    const director = document.querySelector('.lpv-director').getBoundingClientRect();
    const stage = document.querySelector('.lpv-canvas-host').getBoundingClientRect();
    return stage.left >= director.right && stage.right <= innerWidth;
  });
  await page.screenshot({ path: '.e2e/creator-target-video-desktop.png' });
  await page.setViewport({ width: 390, height: 844 });
  await page.screenshot({ path: '.e2e/creator-target-video-phone.png' });
  await page.click('[aria-label="Play timeline"]');
  await input('Upload photo layers', 'public/demo/photo/picture.jpg');
  await page.waitForFunction(() => document.querySelector('.lpv-toast')?.textContent.includes('Added 1 photo'));
  // Regression: adding a picture must not stop or replace the video. Every layer kind plays together.
  await new Promise((resolve) => setTimeout(resolve, 300));
  assert(await page.evaluate(() => window.mainClip.getAttribute('src') && !window.mainClip.paused), 'The video keeps playing after a picture is added');
  assert.equal(await page.$eval('.lpv-canvas-host', (el) => el.dataset.targetVideoActive), 'true');
  assert.equal(await page.evaluate(() => window.testVideos.filter((video) => video.getAttribute('src')).length), 1);
  console.log('PASS: videos and pictures play together; adding a picture keeps the video and its single decoder');
  const setSlider = async (label, value) => page.evaluate((label, value) => {
    const row = [...document.querySelectorAll('.lpv-slider')].find((el) => el.querySelector('span')?.textContent === label);
    const input = row.querySelector('input[type="range"]');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, String(value));
    input.dispatchEvent(new Event('input', { bubbles: true }));
  }, label, value);
  await selectLayer('artwork');
  await setSlider('Layer size', 0.95);
  await page.click('[aria-label="Undo edit"]');
  assert.equal(await page.$eval('input[aria-label="Layer size"]', (el) => Number(el.value)), 1);
  assert.equal(await page.$eval('[aria-label="Undo edit"]', (el) => el.disabled), true, 'Media uploads reset earlier edit history');
  await setSlider('Layer size', 0.95);
  console.log('PASS: creator Undo restores default mode, title and layer size; uploads reset history safely');
  await selectLayer('video:0');
  assert.equal(await page.$('input[aria-label="Layer left / right"]'), null, 'On-frame video must not show ineffective floating transforms');
  await click('Edit target frame');
  assert.equal(await selectedLayer(), 'artwork');
  await selectLayer('video:0');
  await revealClick(page, 'input[aria-label="Reveal main video inside target frame"]');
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
  await revealClick(page, 'input[aria-label="Reveal main video inside target frame"]');
  await selectLayer('photo:0');
  await setSlider('Layer up / down', 0.25);
  await setSlider('Layer size', 0.8);
  await setSlider('Layer width', 1.2);
  await page.$eval('.lpv-stretch', (el) => { el.open = true; });
  await click('Restore proportions');
  assert.equal(await page.$eval('input[aria-label="Layer width"]', (el) => el.value), '1');
  assert.equal(await page.$eval('input[aria-label="Layer size"]', (el) => el.value), '0.8');
  await setSlider('Layer width', 1.2);
  await setSlider('Smoke left / right', -0.3);
  await page.$eval('.lpv-advanced summary', (el) => el.click());
  await setSlider('Floating media size', 1.12);
  await page.$eval('.lpv-advanced summary', (el) => el.click());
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
  // Text layer and drag order (keyboard on the drag handle moves one place).
  await revealClick(page, '.lpv-add-row button[aria-expanded]');
  await page.type('[aria-label="New text layer"]', 'Every story starts here');
  await click('Add text layer');
  await page.waitForFunction(() => document.querySelector('[data-layer-key="text:0"]'));
  const order = () => page.$$eval('[data-order-key]', (rows) => rows.map((row) => row.dataset.orderKey));
  assert.deepEqual(await order(), ['video:0', 'photo:0', 'text:0']);
  await page.focus('[data-order-key="text:0"] .lpv-layer-drag');
  await page.keyboard.press('ArrowUp'); await page.keyboard.press('ArrowUp');
  await page.waitForFunction(() => document.querySelector('[data-order-key]')?.dataset.orderKey === 'text:0');
  assert.deepEqual(await order(), ['text:0', 'video:0', 'photo:0']);
  // One drag moves a layer several places at once (it used to stop after one step).
  const dragRow = async (key, toKey, below) => {
    const handle = await page.$(`[data-order-key="${key}"] .lpv-layer-drag`);
    await handle.evaluate((el) => el.scrollIntoView({ block: 'center' }));
    const from = await handle.boundingBox();
    const to = await (await page.$(`[data-order-key="${toKey}"]`)).boundingBox();
    await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
    await page.mouse.down();
    await page.mouse.move(from.x + from.width / 2, to.y + to.height * (below ? 0.85 : 0.15), { steps: 14 });
    await page.mouse.up();
  };
  await dragRow('text:0', 'photo:0', true);
  await page.waitForFunction(() => [...document.querySelectorAll('[data-order-key]')].at(-1)?.dataset.orderKey === 'text:0');
  assert.deepEqual(await order(), ['video:0', 'photo:0', 'text:0']);
  await dragRow('text:0', 'video:0', false);
  await page.waitForFunction(() => document.querySelector('[data-order-key]')?.dataset.orderKey === 'text:0');
  assert.deepEqual(await order(), ['text:0', 'video:0', 'photo:0']);
  console.log('PASS: one drag moves a layer two places down and back up');
  // One picker adds any picture or video as the right kind of layer; one click on × removes it again.
  await (await page.$('input[aria-label="Add photos or videos"]')).uploadFile(path.resolve('public/demo/photo/picture.jpg'));
  await page.waitForFunction(() => document.querySelector('[data-layer-key="photo:1"]'));
  await page.$eval('[data-order-key="photo:1"] .lpv-layer-del', (el) => el.click());
  await page.waitForFunction(() => !document.querySelector('[data-layer-key="photo:1"]'));
  assert.deepEqual(await order(), ['text:0', 'video:0', 'photo:0']);
  console.log('PASS: text layers can be added and layers reordered from the handle');
  await click('Finalize experience'); await saved();
  const first = (await readDrafts())[0];
  assert.deepEqual(first.poster.gallery.texts, [{ text: 'Every story starts here', style: 'title', reveal: 'write', color: '#ffffff' }]);
  assert.deepEqual(first.poster.gallery.settings.layerOrder, ['text:0', 'video:0', 'photo:0']);
  assert.equal(first.poster.title, 'A finalized memory');
  assert.equal(first.poster.gallery.settings.targetVideo, true);
  assert(first.target > 0); assert.equal(first.poster.gallery.settings.wallMessage, 'Every moment matters');
  assert.equal(first.poster.gallery.mode, 'mixed'); assert.equal(first.poster.gallery.defaultMode, 'hand');
  assert.equal(first.files.length, 3);
  assert.equal(first.poster.gallery.settings.smokeEnabled, false);
  assert.equal(first.poster.gallery.settings.artworkPlacement.scale, 0.95);
  assert.equal(first.poster.gallery.settings.smokeX, -0.3);
  assert.equal(first.poster.gallery.settings.frameScale, 1.12);
  assert.equal(first.poster.gallery.settings.videoPlacements[0].x, 0.4);
  assert.equal(first.poster.gallery.settings.videoPlacements[0].rotation, 15);
  assert.equal(first.poster.gallery.settings.photoPlacements[0].y, 0.25);
  assert.equal(first.poster.gallery.settings.photoPlacements[0].scale, 0.8);
  assert.equal(first.poster.gallery.settings.photoPlacements[0].width, 1.2);
  console.log('PASS: finalization compiles a target and persists full settings, video and photo assets');

  // After saving, the page address is the project's own, so a refresh reopens it straight away.
  assert.equal(await page.evaluate(() => location.hash), `#/editor/project/${first.id}`);
  await page.reload({ waitUntil: 'networkidle0' });
  await page.waitForFunction(() => document.querySelector('#wall-message')?.value === 'Every moment matters');
  await page.waitForFunction(() => document.querySelector('.lpv-finalize')?.textContent.includes('Loaded finalized experience'));
  assert.equal(await page.$eval('[aria-label="Experience title"]', (el) => el.value), 'A finalized memory');
  await page.waitForSelector('.lpv-toast', { hidden: true });
  await selectLayer('photo:0');
  assert.equal(await page.evaluate(() => [...document.querySelectorAll('.lpv-layer-controls .lpv-slider')]
    .find((el) => el.querySelector('span')?.textContent === 'Layer up / down').querySelector('input').value), '0.25');
  await page.$eval('.lpv-layer-controls', (el) => el.scrollIntoView());
  await page.waitForSelector('.lpv-toast', { hidden: true });
  await page.screenshot({ path: '.e2e/gallery-layer-controls-phone.png' });
  await input('Upload photo layers', 'public/content/ember-night/poster.png');
  await page.waitForFunction(() => document.querySelectorAll('[data-layer-key]').length === 5);
  await selectLayer('photo:1');
  await setSlider('Layer rotation', 30);
  await click('Reset selected layer');
  assert.equal(await page.evaluate(() => [...document.querySelectorAll('.lpv-layer-controls .lpv-slider')]
    .find((el) => el.querySelector('span')?.textContent === 'Layer rotation').querySelector('input').value), '0');
  await setSlider('Layer left / right', 0.6);
  await revealClick(page, 'button[aria-label="Remove picture.jpg"]');
  await page.waitForFunction(() => document.querySelectorAll('[data-layer-key]').length === 4);
  await selectLayer('photo:0');
  assert.equal(await page.evaluate(() => [...document.querySelectorAll('.lpv-layer-controls .lpv-slider')]
    .find((el) => el.querySelector('span')?.textContent === 'Layer left / right').querySelector('input').value), '0.6');
  // Swap the picture file of a finalized layer: it keeps its place, order and settings.
  const orderBefore = await page.$$eval('[data-order-key]', (rows) => rows.map((row) => row.dataset.orderKey));
  const [chooser] = await Promise.all([page.waitForFileChooser(), revealClick(page, 'button[aria-label="Replace poster.png"]')]);
  await chooser.accept([path.resolve('public/demo/photo/picture.jpg')]);
  await page.waitForFunction(() => document.querySelector('[data-layer-key="photo:0"] b')?.textContent === 'picture.jpg');
  assert.deepEqual(await page.$$eval('[data-order-key]', (rows) => rows.map((row) => row.dataset.orderKey)), orderBefore);
  await selectLayer('photo:0');
  assert.equal(await page.evaluate(() => [...document.querySelectorAll('.lpv-layer-controls .lpv-slider')]
    .find((el) => el.querySelector('span')?.textContent === 'Layer left / right').querySelector('input').value), '0.6');
  await page.$eval('#wall-message', (el) => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(el, 'A corrected memory');
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
  // Decorate the room: a framed picture, a borderless PNG, wall text and objects; one click adds, × removes.
  await revealClick(page, '.lpv-step-nav button::-p-text(Look)');
  // Light leaks start on; the screen one can be switched off on its own and that choice is saved.
  const leakBox = (label) => page.evaluate((text) => [...document.querySelectorAll('.lpv-check')]
    .find((el) => el.textContent === text)?.querySelector('input')?.checked, label);
  assert.equal(await leakBox('Light leaks on layer edges'), true);
  assert.equal(await leakBox('Coloured light in the room'), true);
  await page.evaluate(() => [...document.querySelectorAll('.lpv-check')].find((el) => el.textContent === 'Coloured light in the room').querySelector('input').click());
  assert.equal(await leakBox('Coloured light in the room'), false);
  await page.$eval('.lpv-decor', (el) => { el.open = true; });
  const decorCount = () => page.$eval('[data-decor-count]', (el) => Number(el.dataset.decorCount));
  await input('Add a framed picture to the room', 'public/demo/photo/picture.jpg');
  await input('Add a picture straight on the wall', 'public/content/ember-night/star.png');
  for (const label of ['Text', 'Plant', 'Lamp', 'Neon']) await revealClick(page, `.lpv-decor-add button::-p-text(${label})`);
  await page.waitForFunction(() => document.querySelectorAll('[aria-label="Room decoration"] li').length === 6);
  await page.waitForFunction(() => document.querySelector('[data-decor-count]')?.dataset.decorCount === '6');
  // The newest item (Neon) opens for editing; move it to the left wall.
  await revealClick(page, '[aria-label="Which wall"] button::-p-text(Left wall)');
  await setSlider('Decor size', 1.4);
  await revealClick(page, 'button[aria-label="Remove Wall lamp from the room"]');
  await page.waitForFunction(() => document.querySelector('[data-decor-count]')?.dataset.decorCount === '5');
  assert.equal(await decorCount(), 5);
  // Frame design: finish, no mat, then a copy beside it (same picture, saved once).
  const pickDecor = (n) => page.$$eval('[aria-label="Room decoration"] .lpv-layer-pick', (els, i) => els[i].click(), n);
  await pickDecor(0);
  await revealClick(page, '.lpv-decor [aria-label="Finish"] button::-p-text(Walnut)');
  await revealClick(page, '.lpv-decor [aria-label="Mat"] button::-p-text(None)');
  await revealClick(page, '.lpv-decor-dup');
  await page.waitForFunction(() => document.querySelector('[data-decor-count]')?.dataset.decorCount === '6');
  // Wall text with real depth, and a brick wall.
  await pickDecor(2);
  await revealClick(page, '.lpv-decor [aria-label="Text look"] button::-p-text(3D letters)');
  await revealClick(page, '.lpv-chip::-p-text(Brick)');
  await page.$eval('.lpv-decor', (el) => el.scrollIntoView());
  await page.waitForSelector('.lpv-toast', { hidden: true });
  await page.screenshot({ path: '.e2e/room-decor-creator-phone.png' });
  await click('Finalize experience'); await saved();
  assert.equal((await readDrafts()).length, 1, 'Corrections must update the saved experience, not duplicate it');
  assert.equal((await readDrafts())[0].poster.gallery.settings.wallMessage, 'A corrected memory');
  assert.equal((await readDrafts())[0].poster.gallery.settings.screenLeak, false);
  assert.equal((await readDrafts())[0].poster.gallery.settings.lightLeaks, true);
  assert.equal((await readDrafts())[0].poster.gallery.settings.photoPlacements[0].x, 0.6);
  assert((await readDrafts())[0].sizes.includes(fs.statSync('public/demo/photo/picture.jpg').size), 'The replaced picture is what gets saved');
  const decorSaved = (await readDrafts())[0];
  assert.deepEqual(decorSaved.poster.gallery.settings.roomDecor.map((d) => [d.kind, d.image ?? null, d.wall]),
    [['frame', 0, 'back'], ['cutout', 1, 'back'], ['text', null, 'back'], ['plant', null, 'back'], ['neon', null, 'left'], ['frame', 0, 'back']]);
  const savedDecor = decorSaved.poster.gallery.settings.roomDecor;
  assert.deepEqual([savedDecor[0].frame, savedDecor[0].mat, savedDecor[5].frame, savedDecor[5].mat], ['walnut', 'none', 'walnut', 'none']);
  assert.notEqual(savedDecor[5].x, savedDecor[0].x, 'A copy sits beside the original, not on top of it');
  assert.equal(savedDecor[2].textStyle, 'raised');
  assert.equal(decorSaved.poster.gallery.settings.wallStyle, 'brick');
  assert.equal(decorSaved.poster.gallery.settings.roomDecor[4].size, 1.4);
  assert.equal(decorSaved.poster.gallery.decor.length, 2);
  for (const item of decorSaved.poster.gallery.decor) assert(decorSaved.files.includes(item.src), 'Every decor picture is saved with the project');
  console.log('PASS: room decoration (framed picture, PNG, text, objects) adds in one click, removes with ×, frame design, copies, 3D text and wall texture save with its pictures');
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
  await click('Scan image'); // the camera opens straight away
  await page.waitForFunction(() => document.querySelector('.lpv-scan-status')?.textContent.includes('Ready to experience'), { timeout: 120000 });
  assert.equal(await page.$eval('.lpv-scan-card strong', (el) => el.textContent), 'A finalized memory');
  await click('Experience it');
  await page.waitForSelector('.lpv-scan-backdrop', { hidden: true, timeout: 60000 });
  await page.waitForSelector('.lpv-toast', { hidden: true });
  assert.equal(await page.$eval('.lpv-root', (el) => el.dataset.experienceId), first.id);
  assert.equal(await page.$('.lpv-director'), null);
  // No creator uploads in the viewer; only the corner "upload another picture" button.
  assert.equal(await page.$('input[type="file"]:not([aria-label="Another picture to experience"])'), null);
  await page.screenshot({ path: '.e2e/gallery-finalized-viewer-hand.png' });
  // The bulb beside Play turns the room lights on at once (no dimming) and back off; Camera view has no bulb.
  await page.click('.lpv-light-toggle');
  await page.waitForFunction(() => document.querySelector('.lpv-canvas-host')?.dataset.lightsOn === 'true');
  assert.equal(await page.$eval('.lpv-light-toggle', (el) => el.getAttribute('aria-pressed')), 'true');
  await page.click('.lpv-light-toggle');
  await page.waitForFunction(() => document.querySelector('.lpv-canvas-host')?.dataset.lightsOn === 'false');
  await chooseMode('Camera');
  // (Camera view starts once the camera stream is live; the switch then goes away.)
  await page.waitForSelector('.lpv-light-toggle', { hidden: true, timeout: 10000 });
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
  // The creator opens on its projects page: the saved project is listed with its picture and contents.
  await page.goto(server.resolvedUrls.local[0] + 'creator', { waitUntil: 'networkidle0' });
  await page.waitForSelector('.lpv-creator-home .lpv-project-card');
  assert.equal(await page.$('.editor'), null, 'Creator opens the VFX workspace, not the older studio');
  const savedTitle = (await readDrafts())[0].poster.title;
  assert.equal(await page.$eval('.lpv-project-title', (el) => el.textContent), savedTitle);
  assert(await page.$eval('.lpv-project-thumb img', (el) => el.complete && el.naturalWidth > 0), 'The card shows the scan picture');
  await page.setViewport({ width: 390, height: 844 });
  await page.screenshot({ path: '.e2e/creator-home-phone.png' });
  await page.setViewport({ width: 1440, height: 900 });
  await page.screenshot({ path: '.e2e/creator-home-desktop.png' });
  // Duplicate, rename the copy, then delete it (with a confirmation) from the projects page.
  await page.click('.lpv-project-menu > .lpv-chip');
  await page.click('.lpv-project-menu-list button::-p-text(Duplicate)');
  await page.waitForFunction(() => document.querySelectorAll('.lpv-project-card').length === 2);
  assert.equal((await readDrafts()).length, 2);
  const copyCard = await page.waitForSelector(`.lpv-project-card:has(.lpv-project-title[title="${savedTitle} (copy)"])`);
  await (await copyCard.$('.lpv-project-menu > .lpv-chip')).click();
  await page.click('.lpv-project-menu-list button::-p-text(Rename)');
  await page.$eval('[aria-label="Project name"]', (el) => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, 'Second memory'); el.dispatchEvent(new Event('input', { bubbles: true })); });
  await page.click('.lpv-project-rename button[type="submit"]');
  await page.waitForSelector('.lpv-project-title[title="Second memory"]');
  const renamed = await page.waitForSelector('.lpv-project-card:has(.lpv-project-title[title="Second memory"])');
  page.once('dialog', (dialog) => dialog.accept());
  await (await renamed.$('.lpv-project-menu > .lpv-chip')).click();
  await page.click('.lpv-project-menu-list button::-p-text(Delete)');
  await page.waitForFunction(() => document.querySelectorAll('.lpv-project-card').length === 1);
  assert.equal((await readDrafts()).length, 1);
  // Open the project: it loads straight into the editor at its own address.
  await page.click('.lpv-project-actions > .lpv-chip');
  await page.waitForFunction(() => document.querySelector('.lpv-finalize')?.textContent.includes('Loaded finalized experience'));
  assert(await page.evaluate(() => location.hash.startsWith('#/editor/project/gallery-')));
  page.once('dialog', (dialog) => dialog.dismiss());
  await click('Delete project');
  assert.equal((await readDrafts()).length, 1, 'Cancel must preserve project and media');
  page.once('dialog', (dialog) => dialog.accept());
  await click('Delete project');
  // Deleting the open project returns to the projects page, now empty with its first-steps guide.
  await page.waitForSelector('.lpv-home-empty');
  assert.equal((await readDrafts()).length, 0, 'Confirmed deletion removes the IndexedDB project and media');
  await page.setViewport({ width: 390, height: 844 });
  await page.screenshot({ path: '.e2e/creator-empty-phone.png' });
  await page.setViewport({ width: 1440, height: 900 });
  await page.screenshot({ path: '.e2e/creator-empty-desktop.png' });
  await click('Start your first project');
  await page.waitForSelector('.lpv-empty-stage');
  console.log('PASS: creator projects page (list, picture, duplicate, rename, delete, open by address), empty target-first start and confirmed project deletion with cancellation');
  assert.deepEqual(errors, []);
} finally { await browser?.close(); await server.httpServer.close(); }
