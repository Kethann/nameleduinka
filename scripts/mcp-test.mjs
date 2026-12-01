/**
 * Talks to the MCP server like Claude Code would, on a throwaway copy of the
 * sample content:  node scripts/mcp-test.mjs
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'poster-ar-mcp-'));
fs.copyFileSync(path.join(root, 'public/content/manifest.json'), path.join(tmp, 'manifest.json'));

const child = spawn(process.execPath, [path.join(root, 'node_modules/tsx/dist/cli.mjs'), 'scripts/mcp-server.ts', '--content', tmp], {
  cwd: root,
  stdio: ['pipe', 'pipe', 'inherit'],
});
let buf = '';
const waiting = new Map();
child.stdout.on('data', (d) => {
  buf += d;
  let i;
  while ((i = buf.indexOf('\n')) >= 0) {
    const line = buf.slice(0, i);
    buf = buf.slice(i + 1);
    const msg = JSON.parse(line);
    waiting.get(msg.id)?.(msg);
  }
});
let next = 1;
const rpc = (method, params) =>
  new Promise((resolve, reject) => {
    const id = next++;
    const t = setTimeout(() => reject(new Error('timeout: ' + method)), 20000);
    waiting.set(id, (m) => {
      clearTimeout(t);
      resolve(m);
    });
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
  });
const call = async (name, args = {}) => (await rpc('tools/call', { name, arguments: args })).result;
const check = (cond, msg) => {
  if (!cond) throw new Error('FAILED: ' + msg);
  console.log('  ✓ ' + msg);
};

try {
  const init = await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } });
  check(init.result.serverInfo.name === 'poster-ar', 'initialize');
  child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');
  const tools = await rpc('tools/list', {});
  check(tools.result.tools.map((t) => t.name).join() === 'get_guide,list_posters,get_poster,validate_recipe,edit_poster', 'tools/list');
  check((await call('get_guide')).content[0].text.includes('EFFECT RECIPE'), 'get_guide');
  const list = JSON.parse((await call('list_posters')).content[0].text);
  check(list.length === 3 && list[0].id === 'ember-night', 'list_posters');
  const poster = JSON.parse((await call('get_poster', { poster_id: 'ember-night' })).content[0].text);
  check(poster.layers.length === 3 && !JSON.stringify(poster).includes('.png'), 'get_poster (no media paths)');
  const bad = await call('edit_poster', { poster_id: 'ember-night', layers: [{ id: 'star', src: 'x.png' }, { id: 'ghost', x: 1 }] });
  check(bad.content[0].text.startsWith('Nothing saved') && bad.content[0].text.includes('cannot change src'), 'edit_poster refuses media swaps and unknown layers');
  const good = await call('edit_poster', { poster_id: 'ember-night', layers: [{ id: 'star', x: -0.2, z: 0.5 }], room: [{ id: 'card1', azimuth: 100 }] });
  check(good.content[0].text.startsWith('Saved'), 'edit_poster saves valid edits');
  const saved = JSON.parse(fs.readFileSync(path.join(tmp, 'manifest.json'), 'utf8'));
  check(saved.posters[0].layers.find((l) => l.id === 'star').z === 0.5 && fs.existsSync(path.join(tmp, 'manifest.json.bak')), 'manifest updated, backup kept');
  const v = await call('validate_recipe', { recipe: { version: 1, effects: [{ id: 'a', type: 'nuke' }] } });
  check(v.content[0].text.startsWith('Problems'), 'validate_recipe');
  const unknown = await rpc('does/not/exist', {});
  check(unknown.error?.code === -32601, 'unknown method error');
  console.log('\nMCP TEST PASSED');
} catch (e) {
  console.error(e.message);
  process.exitCode = 1;
} finally {
  child.kill();
  fs.rmSync(tmp, { recursive: true, force: true });
}
