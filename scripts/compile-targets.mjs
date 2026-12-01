/**
 * Compile public/content/targets.mind from the posters in public/content/manifest.json.
 * Runs MindAR's browser compiler in headless Chrome via the Vite dev server.
 *   node scripts/compile-targets.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';
import { createServer } from 'vite';
import { findChrome } from './chrome.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const contentDir = path.join(root, 'public', 'content');
const manifest = JSON.parse(fs.readFileSync(path.join(contentDir, 'manifest.json'), 'utf8'));

const server = await createServer({ root, logLevel: 'error', server: { port: 5199, strictPort: false } });
await server.listen();
const base = server.resolvedUrls.local[0];
const browser = await puppeteer.launch({
  executablePath: findChrome(),
  headless: true,
  args: ['--enable-unsafe-swiftshader', '--no-first-run'],
});
try {
  const page = await browser.newPage();
  page.on('pageerror', (e) => console.error('page error:', e.message));
  await page.goto(new URL('scripts/compile.html', base).href);
  await page.waitForFunction('window.compileReady === true', { timeout: 60000 });
  const urls = manifest.posters.map((p) => new URL(`content/${p.image}`, base).href);
  console.log(`Compiling ${urls.length} poster(s)…`);
  const { base64, reports } = await page.evaluate((u) => window.compileAll(u), urls);
  manifest.posters.forEach((p, i) => {
    const r = reports[i];
    console.log(`  ${p.id}: ${r.level} (${r.matchPoints} match / ${r.trackPoints} track features)`);
  });
  const out = path.join(contentDir, manifest.targets);
  fs.writeFileSync(out, Buffer.from(base64, 'base64'));
  console.log(`Wrote ${path.relative(root, out)} (${(fs.statSync(out).size / 1024).toFixed(0)} KB)`);
} finally {
  await browser.close();
  await server.close();
}
