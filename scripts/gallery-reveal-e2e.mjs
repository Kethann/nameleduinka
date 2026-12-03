import assert from 'node:assert/strict';
import fs from 'node:fs';
import puppeteer from 'puppeteer-core';
import { preview } from 'vite';
import { findChrome } from './chrome.mjs';

const server = await preview({ logLevel: 'error', preview: { host: '127.0.0.1', port: 5199 } });
let browser;
try {
  browser = await puppeteer.launch({ executablePath: findChrome(), headless: true,
    args: ['--enable-unsafe-swiftshader', '--no-first-run'] });
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.setViewport({ width: 1440, height: 1000 });
  await page.goto(server.resolvedUrls.local[0] + '#/editor/gallery', { waitUntil: 'networkidle0' });
  await page.waitForSelector('[aria-label="Pause timeline"]');
  await page.click('[aria-label="Pause timeline"]');
  await page.evaluate(() => {
    for (const label of document.querySelectorAll('label')) {
      if (/cinematic camera|dim room/i.test(label.textContent)) {
        const input = label.querySelector('input');
        if (input?.checked) input.click();
      }
    }
  });
  await page.click('.lpv-director-toggle');
  fs.mkdirSync('.e2e', { recursive: true });
  for (const progress of [290, 400, 650]) {
    await page.$eval('[aria-label="Timeline scrubber"]', (el, value) => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, String(value));
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
    }, progress);
    await page.waitForFunction((value) => document.querySelector('.lpv-pct')?.textContent === `${value / 10}%`, {}, progress);
    await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    await page.screenshot({ path: `.e2e/gallery-brush-${progress}.png` });
  }
  assert.deepEqual(errors, []);
  console.log('Gallery brush reveal: real Chrome shader compilation and three timeline stages passed.');
} finally {
  await browser?.close();
  await server.httpServer.close();
}
