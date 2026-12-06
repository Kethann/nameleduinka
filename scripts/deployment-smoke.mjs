// Read-only live-site checks. Uses an isolated browser profile and a fake camera.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import puppeteer from 'puppeteer-core';
import { findChrome } from './chrome.mjs';

const base = new URL(process.env.DEPLOY_URL || 'https://arx.kethanartzz.workers.dev/');
const accessProtected = process.env.EXPECT_ACCESS !== '0';
assert.equal(base.protocol, 'https:', 'Live smoke checks require HTTPS');
const get = async (pathname) => {
  const response = await fetch(new URL(pathname, base));
  assert.equal(response.status, 200, `HTTP status for ${pathname}`);
  return response;
};
const localIndex = fs.readFileSync('dist/index.html', 'utf8');
const assetPaths = [...localIndex.matchAll(/(?:src|href)="\.\/(assets\/[^" ]+)"/g)].map((match) => match[1]);
assert(assetPaths.length >= 2);
for (const route of accessProtected ? ['/'] : ['/', '/creator', '/creator/gallery', '/cretor']) {
  const response = await get(route);
  assert.equal(new URL(response.url).pathname, route === '/cretor' ? '/creator' : route, `${route} must retain its intended route`);
  const html = await response.text();
  for (const asset of assetPaths) assert(html.includes(asset), `${route} must serve the current build`);
}
if (accessProtected) {
  for (const route of ['/creator', '/creator/gallery', '/creator/api/projects']) {
    const response = await fetch(new URL(route, base), { redirect: 'manual' });
    assert.equal(response.status, 302, `Access sign-in required for ${route}`);
    assert.equal(new URL(response.headers.get('location')).hostname, 'misty-hat-c167.cloudflareaccess.com');
  }
  const library = await (await get('/api/library')).json();
  assert.equal(library.version, 1); assert(Array.isArray(library.projects));
  console.log('PASS: public library is readable; creator pages and publishing API require Cloudflare Access');
}
for (const asset of assetPaths) {
  const actual = Buffer.from(await (await get(`/${asset}`)).arrayBuffer());
  const hash = (buffer) => createHash('sha256').update(buffer).digest('hex');
  assert.equal(hash(actual), hash(fs.readFileSync(path.join('dist', asset))), `Exact deployed bytes: ${asset}`);
}
assert.deepEqual(await (await get('/content/manifest.json')).json(), JSON.parse(fs.readFileSync('public/content/manifest.json', 'utf8')));
console.log('PASS: live public/creator/alias routes, exact build asset hashes and unchanged content manifest');

fs.mkdirSync('.e2e', { recursive: true });
const browser = await puppeteer.launch({ executablePath: findChrome(), headless: true, args: [
  '--enable-unsafe-swiftshader', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream',
] });
let page;
const errors = [];
try {
  page = await browser.newPage();
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
  const click = async (text) => (await page.waitForSelector(`button::-p-text(${text})`)).click();
  await page.setViewport({ width: 390, height: 844 });
  await page.goto(base.href, { waitUntil: 'networkidle0' });
  assert.equal(await page.$('canvas'), null);
  assert.equal(await page.$('.lpv-director'), null);
  assert.equal(await page.$eval('.lpv-start-upload', (el) => el.textContent.trim()), '');
  assert(await page.$('[aria-label="Upload image"]'));
  await page.screenshot({ path: '.e2e/deployment-home-phone.png' });
  await click('Scan image');
  await page.waitForSelector('.lpv-scan-backdrop');
  assert(await page.$eval('button::-p-text(Experience it)', (el) => el.disabled));
  await click('Close');
  await page.waitForSelector('.lpv-start');
  await (await page.$('[aria-label="Upload image"]')).uploadFile(path.resolve('public/content/ember-night/poster.png'));
  await page.waitForFunction(() => document.querySelector('.lpv-scan-status')?.textContent.includes('Ready to experience'), { timeout: 120000 });
  assert.equal(await page.$eval('button::-p-text(Experience it)', (el) => el.disabled), false);
  await click('Experience it');
  await page.waitForSelector('.lpv-viewer-nav');
  assert.equal(await page.$('.lpv-director'), null);
  await click('Home');
  await page.waitForSelector('.lpv-start');
  assert.equal(await page.$('canvas'), null);
  console.log('PASS: live compact welcome, scan/cancel, actual uploaded-image match, readiness gate, experience entry and Home cleanup');
  await page.setViewport({ width: 1440, height: 900 });
  for (const route of accessProtected ? [] : ['/creator', '/creator/gallery']) {
    await page.goto(new URL(route, base).href, { waitUntil: 'networkidle0' });
    // /creator opens the projects page; /creator/gallery a new project.
    await page.waitForSelector(route === '/creator' ? '.lpv-creator-home' : '.lpv-empty-stage');
    await page.reload({ waitUntil: 'networkidle0' });
    await page.waitForSelector('.lpv-director');
    assert(await page.$eval('[aria-label="Undo edit"]', (el) => el.disabled));
    await page.select('[aria-label="Default view mode"]', 'hand');
    await page.click('[aria-label="Undo edit"]');
    assert.equal(await page.$eval('[aria-label="Default view mode"]', (el) => el.value), 'camera');
    assert(await page.$eval('button::-p-text(Delete project)', (el) => el.disabled));
  }
  if (!accessProtected) await page.screenshot({ path: '.e2e/deployment-creator-desktop.png' });
  assert.deepEqual(errors, []);
  console.log(accessProtected ? 'PASS: live public viewer has no browser console errors; creator protection verified separately' : 'PASS: both live creator routes/reloads, Undo, guarded project deletion and no browser console errors');
} catch (error) {
  console.error(JSON.stringify({ url: page?.url(), errors, text: await page?.evaluate(() => document.body.innerText.slice(0, 1500)).catch(() => '') }));
  await page?.screenshot({ path: '.e2e/deployment-failure.png' }).catch(() => {});
  throw error;
} finally { await browser.close(); }
