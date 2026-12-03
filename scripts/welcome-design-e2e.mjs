import assert from 'node:assert/strict';
import puppeteer from 'puppeteer-core';
import { preview } from 'vite';
import { findChrome } from './chrome.mjs';

const server = await preview({ logLevel: 'error', preview: { host: '127.0.0.1', port: 5205 } });
let browser;
try {
  browser = await puppeteer.launch({ executablePath: findChrome(), headless: true });
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  for (const [name, width, height] of [['phone', 390, 844], ['small', 320, 740], ['desktop', 1280, 900], ['landscape', 844, 390]]) {
    await page.setViewport({ width, height });
    await page.goto(server.resolvedUrls.local[0], { waitUntil: 'networkidle0' });
    assert.equal(await page.$('canvas'), null);
    assert(await page.evaluate(() => {
      const main = document.querySelector('.lpv-start').getBoundingClientRect();
      const card = document.querySelector('.lpv-start-content').getBoundingClientRect();
      const scan = document.querySelector('.lpv-start-actions button');
      const upload = document.querySelector('.lpv-start-upload');
      const a = scan.getBoundingClientRect(); const b = upload.getBoundingClientRect();
      return document.documentElement.scrollWidth <= innerWidth && card.top >= 0 && card.bottom <= main.bottom
        && scan.scrollWidth <= scan.clientWidth && a.right < b.left && a.top === b.top
        && b.width >= 44 && b.height >= 44 && a.width > b.width;
    }));
    await page.screenshot({ path: `.e2e/welcome-dark-${name}.png`, fullPage: true });
  }
  assert.deepEqual(errors, []);
  console.log('PASS: welcome design screenshots, four viewport bounds and no WebGL renderer');
} finally { await browser?.close(); await server.httpServer.close(); }
