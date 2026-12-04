import assert from 'node:assert/strict';
import path from 'node:path';
import puppeteer from 'puppeteer-core';
import { preview } from 'vite';
import { findChrome } from './chrome.mjs';

// After a deploy, a tab from the old build asks for a code file that no longer
// exists and the server answers with the HTML page. The app must reload once
// and then work, without looping.
const picture = path.resolve('public/content/ember-night/poster.png');
const uploadPicture = async (page) => (await page.waitForSelector('input[aria-label="Upload image"]')).uploadFile(picture);
const server = await preview({ logLevel: 'error', preview: { host: '127.0.0.1', port: 5207 } });
let browser;
try {
  browser = await puppeteer.launch({ executablePath: findChrome(), headless: true, args: ['--enable-unsafe-swiftshader', '--no-first-run'] });
  const page = await browser.newPage();
  await page.setViewport({ width: 390, height: 844 });
  let broken = 1;
  let navigations = 0;
  page.on('load', () => { navigations += 1; }); // full page loads only, not hash changes
  await page.setRequestInterception(true);
  page.on('request', (request) => {
    if (broken > 0 && /\/assets\/mindar-image[^/]*\.js$/.test(request.url())) {
      broken -= 1;
      void request.respond({ status: 200, contentType: 'text/html', body: '<!doctype html><title>page</title>' });
    } else void request.continue();
  });
  await page.goto(server.resolvedUrls.local[0], { waitUntil: 'networkidle0' });
  const start = navigations;
  await uploadPicture(page);
  const deadline = Date.now() + 30000;
  while (navigations === start) { assert(Date.now() < deadline, 'Expected one automatic reload'); await new Promise((r) => setTimeout(r, 50)); }
  await page.waitForSelector('.lpv-start');
  assert.equal(broken, 0);
  await uploadPicture(page);
  await page.waitForFunction(() => document.querySelector('.lpv-scan-status')?.textContent.includes('Ready to experience'), { timeout: 120000 });
  assert.equal(navigations, start + 1, 'Exactly one reload');

  // A file that stays broken must not cause a reload loop.
  broken = 99;
  await page.goto(server.resolvedUrls.local[0], { waitUntil: 'networkidle0' });
  await page.evaluate(() => sessionStorage.removeItem('arx-chunk-reload-at'));
  const before = navigations;
  await uploadPicture(page);
  await new Promise((r) => setTimeout(r, 8000));
  await page.waitForSelector('.lpv-start');
  await uploadPicture(page);
  await new Promise((r) => setTimeout(r, 8000));
  assert(navigations - before <= 1, `At most one reload for a broken file, saw ${navigations - before}`);
  console.log('PASS: a missing code file after a deploy reloads once and then scans; a broken file never loops');
} finally {
  await browser?.close();
  await server.httpServer.close();
}
