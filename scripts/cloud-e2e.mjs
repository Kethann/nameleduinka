// Isolated browser integration: production Worker logic + real signed test JWTs,
// in-memory R2 (never the owner's cloud bucket), and the built frontend.
import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import fs from 'node:fs';
import { preview } from 'vite';
import puppeteer from 'puppeteer-core';
import { handle } from '../worker/index.ts';
import { findChrome } from './chrome.mjs';
import { reveal } from './reveal.mjs';

const assets = await preview({ logLevel: 'error', preview: { host: '127.0.0.1', port: 5211 } });
const realFetch = globalThis.fetch;
const pair = await crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify']);
const jwk = { ...await crypto.subtle.exportKey('jwk', pair.publicKey), kid: 'browser-test' };
globalThis.fetch = (input, init) => String(input) === 'https://browser-test.cloudflareaccess.com/cdn-cgi/access/certs'
  ? Promise.resolve(Response.json({ keys: [jwk] })) : realFetch(input, init);
const b64 = (value) => Buffer.from(typeof value === 'string' ? value : value).toString('base64url');
const now = Math.floor(Date.now() / 1000);
const jwtBody = [b64(JSON.stringify({ alg: 'RS256', kid: jwk.kid })), b64(JSON.stringify({
  iss: 'https://browser-test.cloudflareaccess.com', aud: ['a'.repeat(64)], email: 'owner@example.com', type: 'app', iat: now, exp: now + 1800,
}))].join('.');
const jwt = `${jwtBody}.${b64(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', pair.privateKey, new TextEncoder().encode(jwtBody)))}`;
const objects = new Map(); let counter = 0;
const env = { ACCESS_TEAM_DOMAIN: 'browser-test.cloudflareaccess.com', ACCESS_AUD: 'a'.repeat(64), CREATOR_EMAIL: 'owner@example.com',
  ARX_MEDIA: {
    async get(key, options) {
      const obj = objects.get(key); if (!obj) return null;
      let bytes = obj.bytes, range;
      const match = /^bytes=(\d+)-(\d*)$/.exec(options?.range?.get('Range') ?? '');
      if (match) {
        const offset = Number(match[1]), end = Math.min(Number(match[2] || bytes.length - 1), bytes.length - 1);
        if (offset >= bytes.length) throw new Error('Invalid range (10039)');
        bytes = bytes.slice(offset, end + 1); range = { offset, length: bytes.length };
      }
      return { body: new Blob([bytes]).stream(), size: obj.bytes.length, etag: obj.etag, httpEtag: `"${obj.etag}"`, range,
        httpMetadata: obj.httpMetadata, json: async () => JSON.parse(new TextDecoder().decode(obj.bytes)) };
    },
    async put(key, value, options) {
      const old = objects.get(key);
      if (options?.onlyIf?.etagMatches && old?.etag !== options.onlyIf.etagMatches) return null;
      if (options?.onlyIf?.etagDoesNotMatch === '*' && old) return null;
      const etag = String(++counter);
      objects.set(key, { bytes: typeof value === 'string' ? new TextEncoder().encode(value) : new Uint8Array(value), etag, httpMetadata: options?.httpMetadata });
      return { etag };
    },
    async delete(keys) { for (const key of keys) objects.delete(key); },
    // Like R2: list keys with their sizes (one page is enough for this test).
    async list({ prefix }) {
      return { objects: [...objects.entries()].filter(([key]) => key.startsWith(prefix))
        .map(([key, obj]) => ({ key, size: obj.bytes.length, uploaded: new Date() })), truncated: false };
    },
  },
  ASSETS: { fetch: (request) => realFetch(new URL(new URL(request.url).pathname + new URL(request.url).search, assets.resolvedUrls.local[0])) },
};
const server = http.createServer(async (incoming, outgoing) => {
  try {
    const chunks = []; for await (const chunk of incoming) chunks.push(chunk);
    const response = await handle(new Request(`http://127.0.0.1:5212${incoming.url}`, { method: incoming.method,
      headers: incoming.headers, body: ['GET', 'HEAD'].includes(incoming.method) ? undefined : Buffer.concat(chunks) }), env);
    const headers = new Headers(response.headers);
    // Node fetch has already decoded Vite's compressed asset response.
    headers.delete('content-encoding'); headers.delete('content-length'); headers.delete('transfer-encoding');
    outgoing.writeHead(response.status, Object.fromEntries(headers));
    outgoing.end(Buffer.from(await response.arrayBuffer()));
  } catch (error) { outgoing.writeHead(500); outgoing.end(String(error)); }
});
await new Promise((resolve) => server.listen(5212, '127.0.0.1', resolve));
let browser;
let creatorPage;
const errors = [];
try {
  browser = await puppeteer.launch({ executablePath: findChrome(), headless: true, args: ['--enable-unsafe-swiftshader', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] });
  const creatorContext = await browser.createBrowserContext();
  const creator = await creatorContext.newPage();
  creatorPage = creator;
  await creator.setExtraHTTPHeaders({ 'Cf-Access-Jwt-Assertion': jwt });
  creator.on('pageerror', (error) => errors.push(error.message));
  creator.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
  creator.on('dialog', (dialog) => dialog.accept());
  const base = 'http://127.0.0.1:5212';
  await creator.setViewport({ width: 390, height: 844 });
  await creator.goto(base + '/creator/gallery', { waitUntil: 'networkidle0' });
  const click = async (page, text) => { const button = await page.waitForSelector(`button::-p-text(${text})`); await reveal(page, button); await button.evaluate((el) => el.scrollIntoView({ block: 'center' })); await button.click(); };
  await creator.waitForFunction(() => document.querySelector('.lpv-cloud-publishing')?.textContent.includes('Online library ready'));
  assert(await creator.$eval('button::-p-text(Publish finalized project)', (el) => el.disabled));
  await (await creator.$('input[aria-label="Upload artwork"]')).uploadFile(path.resolve('public/demo/photo/picture.jpg'));
  await creator.waitForFunction(() => document.querySelector('.lpv-toast')?.textContent.includes('Loaded artwork'));
  await (await creator.$('input[aria-label="Upload video clips"]')).uploadFile(path.resolve('public/demo/photo/motion.mp4'));
  await creator.waitForSelector('[role="dialog"][aria-label="Use this video"]');
  await creator.click('.lpv-video-sheet-actions .primary');
  await creator.waitForFunction(() => document.querySelector('.lpv-toast')?.textContent.includes('Added 1 video'));
  await creator.select('[aria-label="Default view mode"]', 'hand');
  await click(creator, 'Finalize experience');
  await creator.waitForFunction(() => document.querySelector('.lpv-finalize')?.textContent.includes('Finalized on this device'), { timeout: 180000 });
  await click(creator, 'Publish finalized project');
  await creator.waitForFunction(() => document.querySelector('.lpv-cloud-publishing')?.textContent.includes('Published online.'), { timeout: 120000 });
  let library = await (await realFetch(base + '/api/library')).json();
  assert.equal(library.projects.length, 1); const project = library.projects[0];
  fs.mkdirSync('.e2e', { recursive: true });
  // The storage meter measures the real stored files and shows the project.
  await creator.waitForFunction(() => /\b1 project\b/.test(document.querySelector('.lpv-storage')?.textContent ?? ''), { timeout: 30000 });
  assert(await creator.$eval('.lpv-storage', (el) => !/^0 MB/.test(el.querySelector('.lpv-storage-total strong').textContent) && el.querySelectorAll('.lpv-storage-bar span').length === 1));
  await creator.$eval('.lpv-storage', (el) => el.scrollIntoView({ block: 'center' }));
  await creator.screenshot({ path: '.e2e/cloud-storage-phone.png' });
  await creator.screenshot({ path: '.e2e/cloud-published-phone.png' });
  console.log('PASS: creator finalizes real media and publishes with a cryptographically verified Access identity');

  const viewerContext = await browser.createBrowserContext();
  const viewer = await viewerContext.newPage();
  viewer.on('pageerror', (error) => errors.push(error.message));
  viewer.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
  await viewer.setViewport({ width: 390, height: 844 });
  await viewer.goto(base, { waitUntil: 'networkidle0' });
  await (await viewer.$('[aria-label="Upload image"]')).uploadFile(path.resolve('public/demo/photo/picture.jpg'));
  await viewer.waitForFunction(() => document.querySelector('.lpv-scan-status')?.textContent.includes('Ready to experience'), { timeout: 120000 });
  await click(viewer, 'Experience it');
  await viewer.waitForFunction((id) => document.querySelector('.lpv-root')?.dataset.experienceId === id, { timeout: 60000 }, project.id);
  assert.equal(await viewer.$('.lpv-director'), null);
  await viewer.screenshot({ path: '.e2e/cloud-viewer-phone.png' });
  console.log('PASS: independent viewer with no local drafts/sign-in matches the cloud target and plays the saved experience');
  await click(viewer, 'Home');
  await click(creator, 'Update published project');
  await creator.waitForFunction(() => document.querySelector('.lpv-cloud-publishing')?.textContent.includes('Published online.'), { timeout: 120000 });
  library = await (await realFetch(base + '/api/library')).json();
  assert.equal(library.projects.length, 1); assert.notEqual(library.projects[0].revision, project.revision);
  await creator.select('[aria-label="Online projects"]', project.id);
  await click(creator, 'Remove online project');
  await creator.waitForFunction(() => document.querySelector('.lpv-cloud-publishing')?.textContent.includes('Removed from the public website'));
  assert.equal((await (await realFetch(base + '/api/library')).json()).projects.length, 0);
  assert.equal((await realFetch(project.poster.image)).status, 404);
  assert(await creator.$('[aria-label="Reopen saved gallery"]'));
  assert.deepEqual(errors, []);
  console.log('PASS: online update has no duplicates; confirmed online removal revokes media but preserves the local project; no browser errors');
} catch (error) {
  console.error({ errors, page: await creatorPage?.evaluate(() => document.body.innerText.slice(-5000)).catch(() => '') });
  throw error;
} finally {
  globalThis.fetch = realFetch;
  await browser?.close();
  await new Promise((resolve) => server.close(resolve));
  await new Promise((resolve) => assets.httpServer.close(resolve));
}
