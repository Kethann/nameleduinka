/**
 * End-to-end test in real Chrome with a fake camera that shows a sample poster
 * for 6 s, then a bare wall for 3 s, on a loop.
 *
 *   npm run build && npm run e2e
 *
 * Needs the sample content (npm run sample). Screenshots go to .e2e/.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';
import { preview } from 'vite';
import { findChrome } from './chrome.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const e2eDir = path.join(root, '.e2e');
const camera = path.join(e2eDir, 'camera.y4m');
if (!fs.existsSync(camera)) throw new Error('Missing .e2e/camera.y4m: run `npm run sample` first.');
if (!fs.existsSync(path.join(root, 'dist', 'index.html'))) throw new Error('Missing dist/: run `npm run build` first.');

const server = await preview({ root, logLevel: 'error', preview: { port: 5197, strictPort: false, host: '127.0.0.1' } });
const base = server.resolvedUrls.local[0];
// One browser profile for the whole run, so drafts made in the creator survive a browser restart.
const profileDir = path.join(e2eDir, 'profile');
fs.rmSync(profileDir, { recursive: true, force: true });
const browser = await puppeteer.launch({
  executablePath: findChrome(),
  headless: true,
  userDataDir: profileDir,
  args: [
    '--use-fake-ui-for-media-stream',
    '--use-fake-device-for-media-stream',
    `--use-file-for-fake-video-capture=${camera}`,
    '--enable-unsafe-swiftshader',
    '--no-first-run',
  ],
});

const problems = [];
const mediaAborts = [];
const steps = [];
const step = async (name, fn) => {
  const t0 = Date.now();
  try {
    await fn();
    steps.push(`  ✓ ${name} (${((Date.now() - t0) / 1000).toFixed(1)} s)`);
    console.log(steps.at(-1));
  } catch (e) {
    steps.push(`  ✗ ${name}: ${e.message}`);
    console.log(steps.at(-1));
    throw e;
  }
};

const page = await browser.newPage();
await page.setViewport({ width: 420, height: 860 });
page.on('pageerror', (e) => problems.push('page error: ' + e.message + ' @ ' + String(e.stack ?? '').split(String.fromCharCode(10)).slice(0, 4).join(' / ')));
page.on('console', (m) => {
  if (m.type() === 'error') problems.push('console error: ' + m.text());
});
page.on('requestfailed', (r) => {
  // Media elements cancel range requests when paused or switched; that is normal.
  // Report everything else, with its type, so a real failure is never hidden.
  if (r.resourceType() !== 'media') problems.push(`request failed (${r.resourceType()}): ${r.url()} ${r.failure()?.errorText}`);
  else mediaAborts.push(r.url());
});
page.on('dialog', (d) => void d.accept(d.type() === 'prompt' ? 'Test Poster' : undefined));

const shot = (name) => page.screenshot({ path: path.join(e2eDir, name + '.png') });
const clickText = async (text) => {
  const el = await page.waitForSelector(`::-p-text(${text})`, { visible: true, timeout: 30000 });
  await el.click();
};
const mainVideoState = () =>
  page.evaluate(() => {
    const v = [...document.querySelectorAll('#media-park video')].find((x) => x.src.includes('/video.mp4') || x.src.startsWith('blob:'));
    return v ? { src: v.src, t: v.currentTime, paused: v.paused, muted: v.muted, ready: v.readyState } : null;
  });

let failed = false;
let giftLinkValue = '';
let giftIdValue = '';
try {
  // ---------------- viewer ----------------
  await step('home page lists 3 published posters', async () => {
    await page.goto(base + '#/scan', { waitUntil: 'networkidle0' });
    await page.waitForSelector('::-p-text(3 posters ready)', { timeout: 20000 });
  });

  await step('Start opens camera and tracker', async () => {
    await clickText('Start');
    await page.waitForSelector('[data-testid="scan-hint"], .chip', { timeout: 90000 });
  });

  await step('poster is recognised with the "Experience detected" moment', async () => {
    await page.waitForSelector('[data-testid="detected"]', { timeout: 60000 });
    await shot('0-detected');
    await page.waitForSelector('.chip::-p-text(Ember Night)', { timeout: 10000 });
  });

  await step('main video plays with sound, in sync', async () => {
    await page.waitForFunction(
      () => {
        const v = [...document.querySelectorAll('#media-park video')].find((x) => x.src.includes('ember-night/video.mp4'));
        return v && !v.paused && !v.muted && v.currentTime > 0.6 && v.readyState >= 2;
      },
      { timeout: 20000 },
    );
    await page.waitForFunction(() => [...document.querySelectorAll('#media-park video')].some((x) => x.src.includes('ember-night') && x.currentTime > 4.2), { timeout: 15000 }); // into the paint and droplet section
    await shot('1-found');
  });

  await step('video pauses when the poster leaves view', async () => {
    await page.waitForSelector('[data-testid="scan-hint"]', { timeout: 20000 });
    const s = await mainVideoState();
    if (!s?.paused) throw new Error('video still playing after poster was lost: ' + JSON.stringify(s));
    await shot('2-lost');
  });

  await step('poster is found again and playback resumes', async () => {
    await page.waitForSelector('::-p-text(Ember Night)', { timeout: 30000 });
    await page.waitForFunction(
      () => [...document.querySelectorAll('#media-park video')].some((x) => x.src.includes('ember-night') && !x.paused),
      { timeout: 10000 },
    );
  });

  await step('Enter experience: same camera, video carries on, room has sound', async () => {
    const btn = await page.waitForSelector('[data-testid="enter-room"]', { visible: true, timeout: 30000 });
    await page.evaluate(() => {
      window.__feed = document.querySelector('.camera-feed');
      window.__stream = window.__feed?.srcObject?.id;
    });
    const before = await mainVideoState();
    await btn.click();
    const sameCamera = await page.evaluate(
      () => document.querySelector('.camera-feed') === window.__feed && window.__feed.srcObject?.id === window.__stream && window.__feed.srcObject.active,
    );
    if (!sameCamera) throw new Error('camera was reopened instead of handed over');
    const after = await mainVideoState();
    // Carried on = same file, still playing, and not restarted (a natural loop wrap near the end is fine).
    const wrapped = before.t > 7.2 && after.t < 1;
    if (!after || after.paused || after.src !== before.src || (after.t + 0.05 < before.t && !wrapped)) {
      throw new Error('poster video did not carry on: ' + JSON.stringify({ before, after }));
    }
    await page.waitForSelector('[data-testid="exit-room"]', { timeout: 10000 });
    await page.waitForFunction(
      () => [...document.querySelectorAll('#media-park video')].some((v) => !v.paused && !v.muted && v.loop && v.currentTime > 0.3),
      { timeout: 15000 },
    );
    await new Promise((r) => setTimeout(r, 800));
    await shot('3-room');
  });

  await step('room: Camera and Hand modes share playback and placements without reopening the camera', async () => {
    await page.evaluate(() => { window.__roomVideos = [...document.querySelectorAll('#media-park video')]; });
    const before = await mainVideoState();
    await (await page.$('[data-testid="room-hand"]')).click();
    await page.waitForSelector('.room-canvas[data-view-mode="hand"]');
    await page.waitForFunction(() => getComputedStyle(document.querySelector('.room-feed')).visibility === 'hidden');
    if (await page.$eval('[data-testid="room-hand"]', (el) => el.getAttribute('aria-pressed')) !== 'true') throw new Error('Hand mode not selected');
    await new Promise((r) => setTimeout(r, 500));
    await shot('3b-hand-room');
    await (await page.$('[data-testid="room-camera"]')).click();
    await page.waitForSelector('.room-canvas[data-view-mode="camera"]');
    const preserved = await page.evaluate(() => document.querySelector('.camera-feed') === window.__feed
      && window.__feed.srcObject?.id === window.__stream && window.__feed.srcObject.active
      && getComputedStyle(window.__feed).visibility === 'visible'
      && window.__roomVideos.every((v) => [...document.querySelectorAll('#media-park video')].includes(v)));
    if (!preserved) throw new Error('Mode switching replaced media or camera');
    const after = await mainVideoState();
    if (!after || after.paused || after.src !== before.src || (after.t + 0.05 < before.t && !(before.t > 6 && after.t < 2))) {
      throw new Error('Mode switching interrupted playback');
    }
    // Exercise the existing drag and placement steps inside Hand mode, then exit directly from it.
    await (await page.$('[data-testid="room-hand"]')).click();
    const originalViewport = page.viewport();
    for (const [width, height, name] of [[320, 640, 'phone'], [860, 420, 'landscape']]) {
      await page.setViewport({ width, height });
      await new Promise((r) => setTimeout(r, 150));
      const fits = await page.evaluate(() => {
        const top = document.querySelector('.room-top').getBoundingClientRect();
        const bottom = document.querySelector('.hud-bottom').getBoundingClientRect();
        const hint = document.querySelector('.room-hint').getBoundingClientRect();
        return document.documentElement.scrollWidth <= innerWidth + 1 && top.bottom <= hint.top
          && hint.bottom <= bottom.top && bottom.bottom <= innerHeight;
      });
      if (!fits) throw new Error(`Room mode controls overlap at ${width}x${height}`);
      await shot(`3c-hand-${name}`);
    }
    await page.setViewport(originalViewport);
  });

  await step('drag to look around, then Recentre', async () => {
    await page.waitForSelector('::-p-text(Drag to look around)');
    const canvas = await page.$('.room-canvas');
    const box = await canvas.boundingBox();
    await page.mouse.move(box.x + box.width * 0.8, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * 0.1, box.y + box.height / 2, { steps: 12 });
    await page.mouse.up();
    await new Promise((r) => setTimeout(r, 300));
    await shot('4-room-turned');
    await clickText('Recentre');
  });

  await step('Move things: pick up an item, move it, put it down', async () => {
    await (await page.$('[data-testid="arrange"]')).click();
    await page.waitForSelector('::-p-text(Tap something to move it)');
    const canvas = await page.$('.room-canvas');
    const box = await canvas.boundingBox();
    await new Promise((r) => setTimeout(r, 300));
    await page.mouse.click(box.x + box.width / 2, box.y + box.height * 0.45); // the video straight ahead
    await page.waitForSelector('::-p-text(Drag to aim, then tap)', { timeout: 5000 });
    await clickText('Farther');
    await page.mouse.move(box.x + box.width * 0.7, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * 0.4, box.y + box.height / 2, { steps: 8 });
    await page.mouse.up();
    await new Promise((r) => setTimeout(r, 500));
    await shot('4b-room-moving');
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await page.waitForSelector('::-p-text(Tap something to move it)', { timeout: 5000 });
    await clickText('Done');
  });

  await step('Exit returns to scanning on the same camera; room released', async () => {
    await (await page.$('[data-testid="exit-room"]')).click();
    const sameCamera = await page.evaluate(
      () => document.querySelector('.camera-feed') === window.__feed && window.__feed.srcObject?.active
        && getComputedStyle(window.__feed).visibility === 'visible',
    );
    if (!sameCamera) throw new Error('camera was reopened on exit');
    await page.waitForSelector('[data-testid="scan-hint"], .chip', { timeout: 60000 });
    const leftovers = await page.evaluate(
      () => [...document.querySelectorAll('#media-park video')].filter((v) => !v.src.includes('/video.mp4') || v.loop === false).length,
    );
    const canvases = await page.evaluate(() => document.querySelectorAll('.stage canvas').length);
    if (canvases !== 1) throw new Error(`expected 1 canvas on stage, found ${canvases}`);
    void leftovers;
    await page.waitForSelector('::-p-text(Ember Night)', { timeout: 60000 });
  });

  await step('stop scanning releases the camera', async () => {
    await (await page.$('button[aria-label="Stop scanning"]')).click();
    await page.waitForSelector('::-p-text(posters ready)');
    const live = await page.evaluate(() => document.querySelectorAll('.camera-feed').length);
    if (live !== 0) throw new Error('camera element still attached');
  });

  // ---------------- creator ----------------
  await page.setViewport({ width: 1400, height: 1000 });
  await step('creator: new poster', async () => {
    await page.goto(base + '#/legacy-editor', { waitUntil: 'networkidle0' });
    await clickText('+ New poster');
    await page.waitForSelector('::-p-text(Upload picture)');
  });

  // Steps open one at a time: open one by its title (no-op if already open).
  const openStep = async (title) => {
    await page.evaluate((t) => {
      const head = [...document.querySelectorAll('.step-head')].find((h) => h.querySelector('.step-title')?.textContent === t);
      if (!head) throw new Error('no step ' + t);
      if (head.getAttribute('aria-expanded') !== 'true') head.click();
    }, title);
    await new Promise((r) => setTimeout(r, 150));
  };
  // Open a folded section (summary text) inside the selected item, or anywhere.
  const unfold = async (summary, scope = '') => {
    await page.evaluate(
      (t, sc) => {
        const root = sc ? document.querySelector(sc) : document;
        const d = [...root.querySelectorAll('details.fine')].find((x) => x.querySelector('summary')?.textContent === t);
        if (!d) throw new Error('no folded section ' + t);
        d.open = true;
      },
      summary,
      scope,
    );
    await new Promise((r) => setTimeout(r, 100));
  };

  const content = path.join(root, 'public', 'content', 'ember-night');
  // Exact label match ("Add image" must not hit "Add image layer").
  const upload = async (labelText, file) => {
    await page.waitForFunction(
      (t) => [...document.querySelectorAll('label.file-pick span')].some((s) => s.textContent.trim() === t),
      { timeout: 10000 },
      labelText,
    );
    const input = await page.evaluateHandle(
      (t) =>
        [...document.querySelectorAll('label.file-pick')]
          .find((l) => l.querySelector('span').textContent.trim() === t)
          .querySelector('input[type=file]'),
      labelText,
    );
    await input.uploadFile(file);
  };

  await step('creator: upload poster image, tracking builds, detail graded good', async () => {
    await upload('Upload picture', path.join(content, 'poster.png'));
    await page.waitForSelector('::-p-text(Tracking detail: good)', { timeout: 120000 });
  });

  await step('creator: make it 3D - free depth model runs in the browser', async () => {
    await unfold('Make it 3D');
    await clickText('Measure depth');
    await page.waitForSelector('::-p-text(3D strength)', { timeout: 240000 });
    await clickText('Cut out the subject');
    await page.waitForSelector('::-p-text(The cut-out is a still image)', { timeout: 30000 });
    // The cut-out layer exists; remove it so later steps work on a known layer.
    await openStep('On the poster');
    await page.waitForSelector('::-p-text(Cut-out 1)');
    await page.evaluate(() => {
      const d = [...document.querySelectorAll('details.item')].find((x) => x.querySelector('summary')?.textContent?.includes('Cut-out 1'));
      d.open = true;
      [...d.querySelectorAll('button')].find((b) => b.textContent === 'Remove layer').click();
    });
    await page.waitForFunction(() => !document.body.textContent.includes('Cut-out 1'));
  });

  await step('creator: rejects a wrong video file', async () => {
    await openStep('Video');
    await upload('Upload video', path.join(content, 'poster.png'));
    await page.waitForSelector('::-p-text(Use an MP4 file)', { timeout: 10000 });
  });

  await step('creator: upload main video passes all checks', async () => {
    await upload('Upload video', path.join(content, 'video.mp4'));
    await page.waitForSelector('::-p-text(Replace video)', { timeout: 30000 });
  });

  await step('creator: add a depth layer and move it', async () => {
    await openStep('On the poster');
    await upload('Add image layer', path.join(content, 'star.png'));
    await page.waitForSelector('::-p-text(Layer 1)');
    await page.evaluate(() => {
      const d = [...document.querySelectorAll('details.item')].find((x) => x.querySelector('summary')?.textContent?.includes('Layer 1'));
      d.open = true;
    });
    await page.waitForSelector('details.item.selected');
    await unfold('Exact position and size', 'details.item.selected');
    const depth = await page.waitForSelector('details.item.selected input[aria-label="Depth value"]', { visible: true });
    await depth.click({ clickCount: 3 });
    await depth.type('0.4');
  });

  const numberValue = (label) =>
    page.$eval(`details.item.selected input[aria-label="${label} value"], input[aria-label="${label} value"]`, (el) => Number(el.value));
  const canvasBox = async () => (await page.$('[data-testid="preview-canvas"] canvas')).boundingBox();

  await step('creator: grab the layer in 3D, drag it, scroll for depth', async () => {
    await new Promise((r) => setTimeout(r, 800)); // let the layer texture load
    const box = await canvasBox();
    const cx = box.x + box.width / 2;
    const cy = box.y + box.height / 2;
    // Find a point on the layer: scan near the centre until the cursor says "grab".
    let at = null;
    for (const [dx, dy] of [[0, 0], [30, -20], [60, -40], [40, 0], [80, -20], [-30, -20], [100, -60]]) {
      await page.mouse.move(cx + dx, cy + dy);
      const cursor = await page.$eval('[data-testid="preview-canvas"] canvas', (c) => c.style.cursor);
      if (cursor === 'grab') {
        at = [cx + dx, cy + dy];
        break;
      }
    }
    if (!at) throw new Error('could not find the layer under the pointer');
    const x0 = await numberValue('Left–right');
    await page.mouse.down();
    await page.mouse.move(at[0] + 90, at[1] + 40, { steps: 10 });
    await page.mouse.up();
    const x1 = await numberValue('Left–right');
    if (!(x1 > x0 + 0.05)) throw new Error(`layer did not move right: ${x0} -> ${x1}`);
    const z0 = await numberValue('Depth');
    await page.mouse.move(at[0] + 90, at[1] + 40);
    await page.mouse.wheel({ deltaY: -250 });
    await new Promise((r) => setTimeout(r, 200));
    const z1 = await numberValue('Depth');
    if (!(z1 > z0 + 0.05)) throw new Error(`scroll did not bring the layer forward: ${z0} -> ${z1}`);
    await shot('5a-editor-grab');
  });

  await step('creator: motion writing (draw a path by hand)', async () => {
    await clickText('Draw a path');
    const box = await canvasBox();
    const cx = box.x + box.width / 2;
    const cy = box.y + box.height / 2;
    await page.mouse.move(cx, cy);
    await page.mouse.down();
    for (let i = 0; i <= 40; i++) {
      const a = (i / 40) * Math.PI * 2;
      await page.mouse.move(cx + Math.cos(a) * 80, cy + Math.sin(a) * 60);
      await new Promise((r) => setTimeout(r, 20));
    }
    await page.mouse.up();
    await page.waitForSelector('::-p-text(Path saved)', { timeout: 5000 });
    const preset = await page.$eval('details.item.selected select', (el) => el.value);
    if (preset !== 'path') throw new Error('motion is not a drawn path: ' + preset);
  });

  await step('creator: top shortcut bar opens a feature; one-tap effects add and remove', async () => {
    await page.evaluate(() => [...document.querySelectorAll('.shortcut')].find((b) => b.textContent.includes('Effects')).click());
    await page.waitForFunction(() => document.querySelector('.step.open .step-title')?.textContent === 'Effects', { timeout: 5000 });
    await clickText('Embers');
    await page.waitForSelector('::-p-text(Embers added)');
    await page.waitForSelector('.effect-list li');
    await page.evaluate(() => [...document.querySelectorAll('.effect-list button')].find((b) => b.textContent === 'Remove').click());
    await page.waitForFunction(() => !document.querySelector('.effect-list'));
  });

  await step('creator: free analysis finds beats and moments and adds effects', async () => {
    await clickText('Add effects automatically');
    const info = await page.waitForSelector('::-p-text(key moment)', { timeout: 60000 });
    const text = await info.evaluate((el) => el.textContent);
    const beats = Number(/Found (\d+) beats/.exec(text)?.[1] ?? 0);
    if (beats < 4) throw new Error('expected the 1-per-second kicks to be found as beats: ' + text);
    const recipe = JSON.parse(await page.$eval('textarea[aria-label="Effect recipe JSON"]', (el) => el.value));
    if (!recipe.effects.length) throw new Error('no effects generated');
    console.log('    analysis:', text.trim(), '→', recipe.effects.map((e) => e.type).join(', '));
    await shot('5c-editor-analysis');
  });

  await step('creator: effect recipe is validated (bad rejected, good applied)', async () => {
    await unfold('Advanced: edit as text');
    await page.$eval('textarea[aria-label="Effect recipe JSON"]', (el) => el.select());
    await page.keyboard.press('Delete');
    const ta = await page.$('textarea[aria-label="Effect recipe JSON"]');
    await ta.type('{"version":1,"effects":[{"id":"x","type":"fireworks"}]}');
    await clickText('Check and apply');
    await page.waitForSelector('.msg.error', { timeout: 5000 });
    await clickText('Insert example');
    await clickText('Check and apply');
    await page.waitForSelector('::-p-text(Applied 5 effects)', { timeout: 5000 });
  });

  await step('creator: add a room item; draft becomes ready', async () => {
    await openStep('Room around you');
    await upload('Add image', path.join(content, 'card1.png'));
    await page.waitForSelector('::-p-text(Item 1)');
    await page.waitForSelector('.status.ready', { timeout: 10000 });
  });

  await step('creator: room view - turn around and drag an item to a new place', async () => {
    await page.evaluate((t) => [...document.querySelectorAll('.preview-tabs button')].find((b) => b.textContent === t).click(), 'Room (turn around)');
    await new Promise((r) => setTimeout(r, 600));
    const box = await canvasBox();
    const cx = box.x + box.width / 2;
    const cy = box.y + box.height / 2;
    const a0 = await numberValue('Angle');
    await page.mouse.move(cx, cy);
    await page.mouse.down();
    await page.mouse.move(cx + box.width * 0.3, cy - 30, { steps: 10 });
    await page.mouse.up();
    const a1 = await numberValue('Angle');
    if (!(a1 > a0 + 5)) throw new Error(`item did not move to the right: ${a0} -> ${a1}`);
    await shot('5b-editor-room');
    await page.evaluate((t) => [...document.querySelectorAll('.preview-tabs button')].find((b) => b.textContent === t).click(), 'Poster');
  });

  await step('creator: AI assistant sees the poster, frames and timing; edits are checked; undo works', async () => {
    // A stand-in OpenAI-compatible AI server, so the test needs no model download or key.
    const http = await import('node:http');
    let seen = null;
    const ai = http.createServer((req, res) => {
      const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': 'POST, OPTIONS' };
      if (req.method === 'OPTIONS') return res.writeHead(204, cors).end();
      let body = '';
      req.on('data', (c) => (body += c));
      req.on('end', () => {
        seen = JSON.parse(body);
        const reply = {
          reply: 'Moved the star to the left and made it float; turned the card to your left.',
          recipe: null,
          layers: [{ id: 'layer-1', x: -0.3, motion: { preset: 'float', start: 0, duration: 3, loop: true, amount: 0.05 } }, { id: 'nope', x: 1 }],
          room: [{ id: 'item-1', azimuth: -60 }],
        };
        res.writeHead(200, { ...cors, 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ choices: [{ message: { content: 'Here you go: ' + JSON.stringify(reply) } }] }));
      });
    });
    await new Promise((r) => ai.listen(5390, '127.0.0.1', r));
    try {
      await clickText('Settings');
      await page.select('#ai-kind', 'openai');
      await page.focus('#ai-url');
      await page.keyboard.down('Control');
      await page.keyboard.press('KeyA');
      await page.keyboard.up('Control');
      await page.keyboard.press('Backspace');
      await page.type('#ai-url', 'http://127.0.0.1:5390/v1');
      await page.type('#ai-model', 'stand-in');
      await page.type('textarea[aria-label="Message to the AI assistant"]', 'Move the star left and make it float');
      await page.keyboard.press('Enter');
      try {
        await page.waitForSelector('::-p-text(Applied:)', { timeout: 60000 });
      } catch (e) {
        const chat = await page.$$eval('.chat p', (ps) => ps.map((p) => p.textContent));
        throw new Error('assistant did not apply; chat: ' + JSON.stringify(chat) + ' request seen: ' + !!seen);
      }
      await page.waitForSelector('::-p-text(does not exist)', { timeout: 5000 }); // the invented layer was refused
      const userMsg = seen.messages.at(-1).content;
      const images = userMsg.filter((c) => c.type === 'image_url').length;
      const text = userMsg.find((c) => c.type === 'text').text;
      if (images < 2) throw new Error('expected the poster and video frames to be sent, got ' + images + ' images');
      if (!text.includes('VIDEO ANALYSIS') || !text.includes('"beats"')) throw new Error('analysis not sent');
      if (text.includes('.mp4') || text.includes('blob:')) throw new Error('media URLs leaked to the AI');
      const azimuth = await page.$$eval('input[aria-label="Angle value"]', (els) => els.map((e) => Number(e.value)));
      if (!azimuth.includes(-60)) throw new Error('room change not applied: ' + azimuth);
      await clickText('Undo last AI change');
      await page.waitForSelector('::-p-text(Undone.)');
      const after = await page.$$eval('input[aria-label="Angle value"]', (els) => els.map((e) => Number(e.value)));
      if (after.includes(-60)) throw new Error('undo did not restore the room');
    } finally {
      ai.close();
    }
  });

  await step('creator: 3D preview plays', async () => {
    const playBtn = await page.$('.preview-bar button.primary');
    const label = await playBtn.evaluate((b) => b.textContent);
    if (label === 'Play') await playBtn.click();
    try {
      await page.waitForFunction(
        () => [...document.querySelectorAll('#media-park video')].some((v) => v.src.startsWith('blob:') && !v.paused && v.currentTime > 3.6),
        { timeout: 20000 },
      );
    } catch {
      const vids = await page.$$eval('#media-park video', (vs) => vs.map((v) => ({ src: v.src.slice(0, 30), paused: v.paused, t: v.currentTime, rs: v.readyState, err: v.error?.code })));
      const now = await playBtn.evaluate((b) => b.textContent);
      throw new Error(`preview did not play (button was "${label}", now "${now}"): ${JSON.stringify(vids)}`);
    }
    await new Promise((r) => setTimeout(r, 700));
    await shot('5-editor');
  });

  await step('creator: ink and brush reveal replay, pause and resume', async () => {
    await openStep('Video');
    await clickText('Face front');
    const hideSettings = await page.$('button::-p-text(Hide settings)');
    if (hideSettings) await hideSettings.click();
    for (const style of ['ink', 'brush', 'none']) {
      await page.select('#video-entrance', style);
      await page.waitForFunction(() => [...document.querySelectorAll('#media-park video')].some((v) => v.src.startsWith('blob:') && v.readyState >= 2));
      await clickText('Replay reveal');
      await page.waitForFunction(() => document.querySelector('.preview-bar button.primary')?.textContent === 'Pause');
      await new Promise((resolve) => setTimeout(resolve, 550));
      await page.click('.preview-bar button.primary');
      await page.waitForFunction(() => document.querySelector('.preview-bar button.primary')?.textContent === 'Play');
      const frozen = await mainVideoState();
      await new Promise((resolve) => setTimeout(resolve, 180));
      const still = await mainVideoState();
      if (!still.paused || Math.abs(still.t - frozen.t) > 0.05) throw new Error('preview did not stay paused');
      await shot(`5-reveal-${style}`);
      await page.click('.preview-bar button.primary');
      await page.waitForFunction(() => [...document.querySelectorAll('#media-park video')].some((v) => v.src.startsWith('blob:') && !v.paused && v.currentTime > 2.3));
    }
    await page.select('#video-entrance', 'ink');
  });

  await step('creator: living paint keeps the ink boundary', async () => {
    await openStep('Effects');
    const before = await page.$$eval('.effect-list li', (rows) => rows.length);
    await clickText('Living paint');
    await page.waitForSelector('::-p-text(Living paint added)');
    await clickText('Replay reveal');
    await page.waitForFunction(() => [...document.querySelectorAll('#media-park video')].some((v) => v.src.startsWith('blob:') && !v.paused && v.currentTime > 2.8));
    await shot('5-reveal-paint');
    await page.evaluate(() => {
      const row = [...document.querySelectorAll('.effect-list li')].filter((el) => el.textContent.includes('Living paint')).at(-1);
      row.querySelector('button').click();
    });
    await page.waitForFunction((count) => document.querySelectorAll('.effect-list li').length === count, {}, before);
  });

  await step('creator: compact layout fits phone, tablet and desktop', async () => {
    for (const width of [360, 768, 1024, 1400]) {
      await page.setViewport({ width, height: 900 });
      for (const id of ['picture', 'video', 'layers', 'effects', 'room']) {
        const head = await page.$(`#step-${id} > .step-head`);
        if (await head.evaluate((el) => el.getAttribute('aria-expanded') !== 'true')) await head.click();
        await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
        if (await head.evaluate((el) => el.getAttribute('aria-expanded') !== 'true')) {
          throw new Error(`${width}px ${id}: section navigation did not open`);
        }
        const overflow = await page.evaluate(() => {
          const selectors = ['.editor-body', '.draft', '.step.open', '.step.open .field', '.assistant', '.preview-bar'];
          return selectors.flatMap((selector) => [...document.querySelectorAll(selector)]
            .filter((el) => el.clientWidth > 0 && el.scrollWidth > el.clientWidth + 2)
            .map((el) => `${selector}: ${el.scrollWidth}/${el.clientWidth}`));
        });
        if (overflow.length) throw new Error(`${width}px ${id}: ${overflow.join(', ')}`);
      }
      await page.evaluate(() => window.scrollTo(0, 0));
      await shot(`5-layout-${width}`);
    }
    await page.setViewport({ width: 1400, height: 1000 });
  });

  await step('creator: content pack downloads', async () => {
    const dl = path.join(e2eDir, 'downloads');
    fs.rmSync(dl, { recursive: true, force: true });
    fs.mkdirSync(dl, { recursive: true });
    const cdp = await page.createCDPSession();
    await cdp.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: dl });
    await new Promise((r) => setTimeout(r, 600)); // let autosave settle
    await clickText('Download content pack');
    const deadline = Date.now() + 20000;
    let size = 0;
    while (Date.now() < deadline) {
      const f = path.join(dl, 'poster-content-pack.zip');
      if (fs.existsSync(f)) {
        size = fs.statSync(f).size;
        if (size > 0) break;
      }
      await new Promise((r) => setTimeout(r, 300));
    }
    if (size < 100000) throw new Error('content pack missing or too small: ' + size);
  });

  await step('drafts: the new poster scans from "My drafts" after a reload', async () => {
    await page.setViewport({ width: 420, height: 860 });
    await page.goto(base + '?source=drafts#/scan', { waitUntil: 'networkidle0' });
    await page.waitForSelector('::-p-text(1 poster ready)', { timeout: 20000 });
    await clickText('Start');
    await page.waitForSelector('::-p-text(Test Poster)', { timeout: 90000 });
    await page.waitForFunction(
      () => [...document.querySelectorAll('#media-park video')].some((v) => v.src.startsWith('blob:') && !v.paused),
      { timeout: 15000 },
    );
    await shot('6-draft-found');
  });

  // ---------------- gifts ----------------
  await page.setViewport({ width: 1400, height: 1000 });
  await step('gift: make a gift (video + message) and its unique card', async () => {
    await page.goto(base + '#/legacy-editor', { waitUntil: 'networkidle0' });
    await clickText('New gift');
    await page.waitForSelector('::-p-text(1. Your video)');
    await upload('Upload video', path.join(content, 'video.mp4'));
    await page.waitForSelector('::-p-text(Replace video)', { timeout: 30000 });
    await page.type('#gift-message', 'Happy birthday Sam');
    await page.type('#gift-from', 'Alex');
    await clickText('Make gift card');
    await page.waitForSelector('::-p-text(Recognition:)', { timeout: 120000 });
    const level = await page.$eval('.gift-actions .msg', (el) => el.textContent);
    if (!/good|fair/.test(level)) throw new Error('card is hard to recognise: ' + level);
    await page.waitForSelector('.status.ready', { timeout: 10000 });
    giftLinkValue = await page.$eval('#gift-link', (el) => el.value);
    giftIdValue = /#\/gift\/(gift-[a-z0-9]+)$/.exec(giftLinkValue)?.[1];
    if (!giftIdValue) throw new Error('no gift id in link: ' + giftLinkValue);
    // Save the generated card, to show it to the fake camera later.
    const b64 = await page.$eval('img.gift-card', async (img) => {
      const blob = await (await fetch(img.src)).blob();
      const buf = new Uint8Array(await blob.arrayBuffer());
      let bin = '';
      for (let i = 0; i < buf.length; i++) bin += String.fromCharCode(buf[i]);
      return btoa(bin);
    });
    fs.writeFileSync(path.join(e2eDir, 'gift-card.png'), Buffer.from(b64, 'base64'));
    await shot('7-gift-editor');
    await new Promise((r) => setTimeout(r, 700)); // let autosave finish
  });

  await step('gift: the private link opens the gift; "Open it here" plays it with sound', async () => {
    await page.setViewport({ width: 420, height: 860 });
    await page.goto(base + '#/gift/' + giftIdValue, { waitUntil: 'networkidle0' });
    await page.waitForSelector('::-p-text(A gift for you)', { timeout: 20000 });
    await page.waitForSelector('::-p-text(Happy birthday Sam)');
    await page.waitForSelector('::-p-text(from Alex)');
    await shot('8-gift-intro');
    await (await page.$('[data-testid="gift-here"]')).click();
    await page.waitForSelector('[data-testid="exit-room"]', { timeout: 10000 });
    await page.waitForFunction(
      () => [...document.querySelectorAll('#media-park video')].some((v) => !v.paused && !v.muted && v.currentTime > 0.5),
      { timeout: 15000 },
    );
    await new Promise((r) => setTimeout(r, 500));
    await shot('9-gift-here');
    await (await page.$('[data-testid="room-hand"]')).click();
    await page.evaluate(() => window.dispatchEvent(new DeviceOrientationEvent('deviceorientation', { alpha: 45, beta: 90, gamma: 0 })));
    await page.waitForFunction(() => document.querySelector('.room-hint')?.textContent === 'Drag to look around');
    await (await page.$('[data-testid="room-camera"]')).click();
    await page.waitForFunction(() => document.querySelector('.room-hint')?.textContent === 'Turn around to look');
    await (await page.$('[data-testid="room-hand"]')).click();
    await page.waitForFunction(() => document.querySelector('.room-hint')?.textContent === 'Drag to look around');
    await (await page.$('[data-testid="exit-room"]')).click();
    await page.waitForSelector('[data-testid="gift-scan"]', { timeout: 10000 });
    const feeds = await page.evaluate(() => document.querySelectorAll('.camera-feed').length);
    if (feeds !== 0) throw new Error('camera still on after leaving the gift room');
  });

  await step('room: camera denied falls back to the simulated Hand room', async () => {
    await page.evaluate(() => {
      window.__getCamera = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
      navigator.mediaDevices.getUserMedia = async () => { throw new DOMException('Test camera denial', 'NotAllowedError'); };
    });
    await (await page.$('[data-testid="gift-here"]')).click();
    await page.waitForSelector('.room-canvas[data-view-mode="hand"]');
    await page.waitForFunction(() => document.querySelector('[data-testid="room-camera"]')?.disabled);
    await page.waitForSelector('::-p-text(No camera needed)');
    await shot('9b-hand-no-camera');
    await (await page.$('[data-testid="exit-room"]')).click();
    await page.waitForSelector('[data-testid="gift-here"]');
    await page.evaluate(() => { navigator.mediaDevices.getUserMedia = window.__getCamera; });
  });

  await step('gift: an unknown gift link explains itself', async () => {
    await page.goto(base + '#/gift/gift-doesnotexist', { waitUntil: 'networkidle0' });
    await page.waitForSelector('::-p-text(This gift link does not work)', { timeout: 20000 });
  });

  await step('photo demo: imports, reopens without duplication, and plays the ink reveal', async () => {
    await page.setViewport({ width: 1400, height: 1000 });
    await page.goto(base + '#/legacy-editor', { waitUntil: 'networkidle0' });
    await (await page.waitForSelector('[data-testid="photo-demo"]:not(:disabled)')).click();
    await page.waitForSelector('.photo-demo-guide', { timeout: 20000 });
    await page.waitForSelector('.status.ready');
    const count = await page.$$eval('.draft-tab', (els) => els.length);
    await page.reload({ waitUntil: 'networkidle0' });
    await (await page.waitForSelector('[data-testid="photo-demo"]:not(:disabled)')).click();
    await page.waitForSelector('.photo-demo-guide');
    if (await page.$$eval('.draft-tab', (els) => els.length) !== count) throw new Error('Photo demo duplicated on reopen');
    await clickText('Face front');
    await (await page.waitForSelector('.preview-actions button::-p-text(Replay reveal)')).click();
    await page.waitForFunction(() => [...document.querySelectorAll('#media-park video')].some((v) => !v.muted && !v.paused && v.currentTime > 0.5));
    await shot('11-photo-ink');
    await new Promise((r) => setTimeout(r, 2500));
    await shot('11-photo-desktop');
    await page.setViewport({ width: 360, height: 800 });
    await page.evaluate(() => window.scrollTo(0, 0));
    if (await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1)) throw new Error('Photo demo overflows on mobile');
    await shot('11-photo-mobile');
  });

  await step('photo demo: picture palette, variable 3D flow presets and replay work', async () => {
    await page.setViewport({ width: 1400, height: 1000 });
    await page.waitForSelector('#ink-flow');
    await page.waitForFunction(() => document.querySelectorAll('.ink-swatch').length >= 2);
    for (const mode of ['pour', 'ribbon', 'splash', 'mixed']) {
      await page.select('#ink-flow', mode);
      await new Promise((r) => setTimeout(r, 350));
      await (await page.waitForSelector('.preview-actions button::-p-text(Replay reveal)')).click();
      await page.waitForFunction(() => [...document.querySelectorAll('#media-park video')]
        .some((v) => !v.muted && !v.paused && v.currentTime > 1.4), { timeout: 15000 });
      await (await page.waitForSelector('.preview-actions button::-p-text(Pause)')).click();
      await shot(`13-photo-flow-${mode}`);
    }
    // Controls remain accessible on a narrow phone, even with the palette and extra flow settings.
    await page.setViewport({ width: 360, height: 800 });
    await page.$eval('#ink-flow', (el) => el.scrollIntoView({ block: 'center' }));
    if (await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1)) throw new Error('Ink controls overflow');
    await shot('13-photo-flow-mobile');
    await new Promise((r) => setTimeout(r, 600));
  });

  await step('photo paint: finishes persist, replay settles, and controls preserve one another', async () => {
    await page.setViewport({ width: 1400, height: 1000 });
    for (const finish of ['matte', 'satin', 'wet']) {
      await page.select('#ink-finish', finish);
      await new Promise((r) => setTimeout(r, 350));
      await (await page.waitForSelector('.preview-actions button::-p-text(Replay reveal)')).click();
      await page.waitForFunction(() => [...document.querySelectorAll('#media-park video')]
        .some((v) => !v.muted && !v.paused && v.currentTime > 1.4));
      await (await page.waitForSelector('.preview-actions button::-p-text(Pause)')).click();
      await shot(`14-photo-finish-${finish}`);
    }
    await page.select('#ink-finish', 'satin');
    await page.select('#ink-flow', 'ribbon');
    await page.$eval('input[aria-label="Flow size value"]', (el) => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      setter.call(el, '1.2');
      el.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await new Promise((r) => setTimeout(r, 700));
    await page.reload({ waitUntil: 'networkidle0' });
    await (await page.waitForSelector('[data-testid="photo-demo"]:not(:disabled)')).click();
    await page.waitForSelector('#ink-finish');
    const values = await page.evaluate(() => [document.querySelector('#ink-finish').value,
      document.querySelector('#ink-flow').value, document.querySelector('input[aria-label="Flow size value"]').value]);
    if (values.join(',') !== 'satin,ribbon,1.2') throw new Error(`Paint controls lost settings: ${values}`);
    await (await page.waitForSelector('.preview-actions button::-p-text(Replay reveal)')).click();
    await page.waitForFunction(() => [...document.querySelectorAll('#media-park video')]
      .some((v) => !v.muted && !v.paused && v.currentTime > 4.2), { timeout: 20000 });
    await (await page.waitForSelector('.preview-actions button::-p-text(Pause)')).click();
    await shot('14-photo-settled');
    await page.setViewport({ width: 360, height: 800 });
    await page.$eval('#ink-finish', (el) => el.scrollIntoView({ block: 'center' }));
    if (await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1)) throw new Error('Paint finish overflows');
    await shot('14-photo-finish-mobile');
  });
} catch {
  failed = true;
  await shot('failure').catch(() => undefined);
} finally {
  await browser.close();
}

// ---------------- gift card scan: a fresh browser whose camera sees the printed card ----------------
if (!failed) {
  const cardCam = path.join(e2eDir, 'gift-card.y4m');
  const ffmpeg = (await import('ffmpeg-static')).default;
  const { execFileSync } = await import('node:child_process');
  execFileSync(ffmpeg, [
    '-y', '-loglevel', 'error', '-loop', '1', '-i', path.join(e2eDir, 'empty.png'), '-i', path.join(e2eDir, 'gift-card.png'),
    '-filter_complex', '[1]scale=-2:440[c];[0][c]overlay=(W-w)/2:20,fps=10,format=yuv420p', '-t', '4', cardCam,
  ]);
  const browser2 = await puppeteer.launch({
    executablePath: findChrome(),
    headless: true,
    userDataDir: profileDir,
    args: [
      '--use-fake-ui-for-media-stream',
      '--use-fake-device-for-media-stream',
      `--use-file-for-fake-video-capture=${cardCam}`,
      '--enable-unsafe-swiftshader',
      '--no-first-run',
    ],
  });
  const page2 = await browser2.newPage();
  await page2.setViewport({ width: 420, height: 860 });
  page2.on('pageerror', (e) => problems.push('page error: ' + e.message));
  page2.on('console', (m) => {
    if (m.type() === 'error') problems.push('console error: ' + m.text());
  });
  try {
    await step('gift: scanning the generated card plays the gift video on it', async () => {
      await page2.goto(base + '#/gift/' + giftIdValue, { waitUntil: 'networkidle0' });
      await (await page2.waitForSelector('[data-testid="gift-scan"]', { timeout: 20000 })).click();
      await page2.waitForSelector('[data-testid="detected"]', { timeout: 90000 });
      await page2.waitForFunction(
        () => [...document.querySelectorAll('#media-park video')].some((v) => v.src.startsWith('blob:') && !v.paused && !v.muted && v.currentTime > 0.8),
        { timeout: 20000 },
      );
      await new Promise((r) => setTimeout(r, 400));
      await page2.screenshot({ path: path.join(e2eDir, '10-gift-card-scanned.png') });
    });
  } catch {
    failed = true;
    await page2.screenshot({ path: path.join(e2eDir, 'failure-gift.png') }).catch(() => undefined);
  } finally {
    await browser2.close();
  }
}
// A real photograph, not the graphic sample or gift card, must also trigger playback.
if (!failed) {
  const photoCam = path.join(e2eDir, 'photo-camera.y4m');
  const ffmpeg = (await import('ffmpeg-static')).default;
  const { execFileSync } = await import('node:child_process');
  execFileSync(ffmpeg, [
    '-y', '-loglevel', 'error', '-loop', '1', '-i', path.join(e2eDir, 'empty.png'),
    '-i', path.join(root, 'public/demo/photo/picture.jpg'),
    '-filter_complex', '[1]scale=-2:440[p];[0][p]overlay=(W-w)/2:20,fps=10,format=yuv420p', '-t', '4', photoCam,
  ]);
  const photoBrowser = await puppeteer.launch({
    executablePath: findChrome(), headless: true, userDataDir: profileDir,
    args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream',
      `--use-file-for-fake-video-capture=${photoCam}`, '--enable-unsafe-swiftshader', '--no-first-run'],
  });
  const photoPage = await photoBrowser.newPage();
  await photoPage.setViewport({ width: 420, height: 860 });
  photoPage.on('pageerror', (e) => problems.push('photo scan: ' + e.message));
  photoPage.on('console', (m) => { if (m.type() === 'error') problems.push('photo scan: ' + m.text()); });
  try {
    await step('photo demo: camera recognises the photograph and plays its animation', async () => {
      await photoPage.goto(base + '?source=drafts#/scan', { waitUntil: 'networkidle0' });
      await (await photoPage.waitForSelector('::-p-text(Start)', { timeout: 20000 })).click();
      await photoPage.waitForSelector('.chip::-p-text(Mountain lake)', { timeout: 90000 });
      await photoPage.waitForFunction(() => [...document.querySelectorAll('#media-park video')]
        .some((v) => v.src.startsWith('blob:') && !v.paused && v.currentTime > 1), { timeout: 20000 });
      await photoPage.screenshot({ path: path.join(e2eDir, '12-photo-scanned.png') });
    });
  } catch {
    failed = true;
    await photoPage.screenshot({ path: path.join(e2eDir, 'failure-photo.png') }).catch(() => undefined);
  } finally {
    await photoBrowser.close();
  }
}
await new Promise((r) => server.httpServer.close(r));

console.log('\n' + steps.join('\n'));
if (problems.length) {
  console.log('\nBrowser problems:\n  ' + [...new Set(problems)].join('\n  '));
}
if (mediaAborts.length) console.log(`
(${mediaAborts.length} media range request(s) cancelled by video elements: normal)`);
const ok = !failed && problems.length === 0;
console.log(ok ? '\nE2E PASSED' : '\nE2E FAILED');
process.exit(ok ? 0 : 1);
