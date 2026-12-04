import assert from 'node:assert/strict';
import fs from 'node:fs';
import puppeteer from 'puppeteer-core';
import { preview } from 'vite';
import { findChrome } from './chrome.mjs';

const server = await preview({ logLevel: 'error', preview: { host: '127.0.0.1', port: 5198 } });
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
  await page.waitForSelector('#wall-message');
  await page.evaluate(async () => { await document.fonts.load('500 100px "Wall Handwriting"'); });
  assert(await page.evaluate(() => document.fonts.check('500 100px "Wall Handwriting"')));
  const click = async (text) => {
    const button = await page.waitForSelector(`button::-p-text(${text})`);
    await button.click();
  };
  // The message lives in the Look step, folded away until used.
  await page.click('.lpv-step-nav button::-p-text(Look)');
  await page.$eval('#wall-message', (el) => { el.closest('details').open = true; });
  await page.type('#wall-message', 'Every little moment\nis a memory worth keeping.');
  const rendered = () => page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  await click('View message');
  await rendered();
  fs.mkdirSync('.e2e', { recursive: true });
  await page.screenshot({ path: '.e2e/wall-message-desktop.png' });
  await click('Creator');
  await click('Right of picture');
  await click('Blue ink');
  assert(await page.$eval('button::-p-text(Right of picture)', (el) => el.getAttribute('aria-pressed') === 'true'));
  await page.setViewport({ width: 390, height: 844 });
  assert(await page.$eval('#wall-message', (el) => {
    const r = el.getBoundingClientRect();
    return r.left >= 0 && r.right <= innerWidth && el.scrollWidth <= el.clientWidth;
  }));
  await click('View message');
  await rendered();
  await page.screenshot({ path: '.e2e/wall-message-phone.png' });
  await click('Creator');
  await click('Clear message');
  assert.equal(await page.$eval('#wall-message', (el) => el.value), '');
  assert(await page.$eval('button::-p-text(Clear message)', (el) => el.disabled));
  // Unmount during the gallery's lifetime; no late message-font update may throw.
  await page.goto(`${server.resolvedUrls.local[0]}#/editor`, { waitUntil: 'networkidle0' });
  assert.deepEqual(errors, []);
  console.log('Wall message: font, typing, placement, ink, clear, mobile bounds and navigation passed.');
} finally {
  await browser?.close();
  await server.httpServer.close();
}
