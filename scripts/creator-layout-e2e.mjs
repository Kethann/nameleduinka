import assert from 'node:assert/strict';
import path from 'node:path';
import puppeteer from 'puppeteer-core';
import { preview } from 'vite';
import { findChrome } from './chrome.mjs';

const server = await preview({ logLevel: 'error', preview: { host: '127.0.0.1', port: 5207 } });
let browser;
try {
  browser = await puppeteer.launch({ executablePath: findChrome(), headless: true, args: ['--enable-unsafe-swiftshader'] });
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
  const base = server.resolvedUrls.local[0];
  await page.goto(base + 'creator/gallery', { waitUntil: 'networkidle0' });
  await page.waitForSelector('.lpv-empty-stage');
  assert(await page.evaluate(() => {
    const panel = document.querySelector('.lpv-director');
    const labels = [...panel.querySelectorAll('.lpv-slider-head span')].map((el) => el.textContent);
    const unwanted = [...panel.querySelectorAll('button, label')].some((el) => /Extract Paint|Return Paint|Demo Reel|Inspect 4-Layer Map/.test(el.textContent));
    return new Set(labels).size === labels.length && !unwanted && !document.querySelector('.lpv-hud-tl') &&
      panel.querySelectorAll('.lpv-slider-head output').length === 0 &&
      document.querySelectorAll('.lpv-playback-bar .lpv-btn-action').length === 1;
  }), 'Settings must be unique, without demo/debug controls or duplicate playback actions');
  const jump = async (label) => {
    await page.$eval('.lpv-director-body', (el) => { el.scrollTop = 0; });
    // Activate the tab directly: emulated touch adds a late synthetic tap that races any focus check.
    await page.$eval(`.lpv-step-nav button::-p-text(${label})`, (el) => el.click());
    // Each step is a tab: only its own section is on screen, and it receives focus.
    await page.waitForFunction((label) => document.querySelector('.lpv-step-nav [aria-selected="true"]')?.textContent.trim() === label
      && document.activeElement?.matches('.lpv-director-body [role="tabpanel"], .lpv-director-body .lpv-save-step'), {}, label);
    assert(await page.evaluate(() => {
      const active = document.activeElement.getBoundingClientRect();
      const body = document.querySelector('.lpv-director-body').getBoundingClientRect();
      return active.top >= body.top - 1 && active.top < body.bottom;
    }), `The ${label} shortcut must reveal and focus its section`);
  };
  const checkLayout = async () => {
    const problems = await page.evaluate(() => {
      const issues = [];
      const rect = (selector) => document.querySelector(selector).getBoundingClientRect();
      const overlap = (a, b) => a.left < b.right - 1 && a.right > b.left + 1 && a.top < b.bottom - 1 && a.bottom > b.top + 1;
      const director = rect('.lpv-director');
      const mode = rect('.lpv-mode-switch');
      const playback = rect('.lpv-playback-bar');
      const body = document.querySelector('.lpv-director-body');
      if (document.querySelector('.lpv-empty-stage') && body.scrollTop < 1) {
        const upload = rect('.lpv-target-step button');
        if (upload.bottom > body.getBoundingClientRect().bottom + 1) issues.push('initial target upload action is clipped');
      }
      if (overlap(director, mode) || overlap(director, playback) || overlap(mode, playback)) issues.push(`overlapping main controls: ${JSON.stringify({ director: director.toJSON(), mode: mode.toJSON(), playback: playback.toJSON() })}`);
      for (const selector of ['.lpv-director', '.lpv-mode-switch', '.lpv-playback-bar', '.lpv-director-head > *']) {
        for (const el of document.querySelectorAll(selector)) {
          if (!el.getClientRects().length) continue;
          const r = el.getBoundingClientRect();
          if (r.left < -1 || r.right > innerWidth + 1 || r.top < -1 || r.bottom > innerHeight + 1) issues.push(`offscreen: ${selector}`);
        }
      }
      for (const el of document.querySelectorAll('.lpv-director :is(button, small, h4, textarea, select, .lpv-note), .lpv-playback-bar > *')) {
        if (!el.getClientRects().length) continue;
        if (el.scrollWidth > el.clientWidth + 2) issues.push(`clipped text: ${el.textContent?.slice(0, 60)}`);
      }
      const sections = [...document.querySelectorAll('.lpv-director-body .lpv-sec')].filter((el) => el.getClientRects().length);
      if (sections.length !== 1 && !document.querySelector('.lpv-save-step:not([hidden])')) issues.push(`one step at a time expected, saw ${sections.length}`);
      const positions = sections.map((el) => el.getBoundingClientRect().top);
      if (positions.some((top, index) => index && top < positions[index - 1])) issues.push('visual order differs from keyboard order');
      return issues;
    });
    if (problems.length) await page.screenshot({ path: '.e2e/creator-layout-failure.png' });
    assert.deepEqual(problems, [], `Creator layout at ${JSON.stringify(page.viewport())}`);
  };
  for (const size of [{ width: 320, height: 568 }, { width: 390, height: 844 }, { width: 568, height: 320 }, { width: 740, height: 390 }, { width: 768, height: 1024 }, { width: 844, height: 390 }, { width: 1440, height: 900 }]) {
    await page.setViewport({ ...size, hasTouch: true, isMobile: true });
    await page.waitForFunction(() => document.querySelector('canvas')?.getBoundingClientRect().width > 0);
    await checkLayout();
    for (const label of ['Picture', 'Layers', 'Look', 'Save']) await jump(label);
    await page.$eval('.lpv-director-body', (el) => { el.scrollTop = 0; });
    if (size.width === 320 || size.width === 568 || size.width === 1440) await page.screenshot({ path: `.e2e/creator-layout-${size.width}.png` });
  }
  assert(await page.$$eval('.lpv-advanced', (items) => items.every((el) => !el.open)), 'Secondary tuning starts collapsed');
  await jump('Look');
  await page.$eval('.lpv-advanced summary', (el) => el.click());
  assert(await page.$eval('input[aria-label="Floating media size"]', (el) => el.getClientRects().length > 0));
  await page.$eval('.lpv-advanced summary', (el) => el.click());
  await page.setViewport({ width: 320, height: 568, hasTouch: true, isMobile: true });
  await jump('Picture');
  await page.keyboard.press('Tab');
  assert.equal(await page.evaluate(() => document.activeElement.textContent.trim()), 'Upload picture');
  await (await page.$('input[aria-label="Upload artwork"]')).uploadFile(path.resolve('public/content/ember-night/poster.png'));
  await page.waitForSelector('.lpv-empty-stage', { hidden: true });
  // A long filename must remain readable without widening the controls.
  await page.evaluate(async () => {
    const blob = await (await fetch('/content/ember-night/poster.png')).blob();
    const transfer = new DataTransfer();
    transfer.items.add(new File([blob], 'A-very-long-memory-title-'.repeat(8) + '.png', { type: 'image/png' }));
    const input = document.querySelector('input[aria-label="Upload photo layers"]');
    input.files = transfer.files; input.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await page.waitForSelector('.lpv-layer-row img');
  await checkLayout();
  await page.click('.lpv-director-toggle');
  await page.waitForSelector('.lpv-director.collapsed');
  assert.equal(await page.$('.lpv-director-body'), null);
  await page.click('.lpv-director-toggle');
  await page.waitForSelector('.lpv-director-body');
  await page.click('.lpv-director a[href="#/"]');
  await page.waitForSelector('.lpv-start');
  await page.goBack();
  await page.waitForSelector('.lpv-director');
  assert.equal(await page.$('.lpv-start'), null);
  await page.reload({ waitUntil: 'networkidle0' });
  await page.waitForSelector('.lpv-director');
  assert.deepEqual(errors, []);
  console.log('PASS: unique settings, secondary tuning, seven-size alignment, focus order, step shortcuts, long filenames, collapse, Viewer/back and refresh');
} finally { await browser?.close(); await server.httpServer.close(); }
