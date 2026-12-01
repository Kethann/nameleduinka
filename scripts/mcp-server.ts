/**
 * MCP server for Poster AR: lets Claude Code (or any MCP client) read and edit
 * the published posters in public/content. Every edit passes the same checks
 * as the in-app assistant, and media files can never be changed through it.
 *
 * Connect from Claude Code (run in the project folder):
 *   claude mcp add poster-ar -- npx tsx scripts/mcp-server.ts
 * Optional: --content <folder> to edit a different content folder.
 *
 * Protocol: MCP over stdio (newline-delimited JSON-RPC 2.0).
 */
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';
import { applyChanges, LIBRARY_SPEC, posterForAi } from '../src/ai/changes';
import { parseManifest, type Manifest } from '../src/content/schema';
import { parseRecipe } from '../src/effects/recipe';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const argIndex = process.argv.indexOf('--content');
const contentDir = path.resolve(argIndex > 0 ? process.argv[argIndex + 1]! : path.join(root, 'public', 'content'));
const manifestPath = path.join(contentDir, 'manifest.json');
let backedUp = false;

function readManifest(): Manifest {
  if (!fs.existsSync(manifestPath)) throw new Error(`No manifest at ${manifestPath}. Run "npm run sample" or unzip a content pack first.`);
  const parsed = parseManifest(JSON.parse(fs.readFileSync(manifestPath, 'utf8')));
  if (!parsed.ok) throw new Error('manifest.json is invalid:\n' + parsed.errors.join('\n'));
  return parsed.value;
}

function writeManifest(m: Manifest) {
  const check = parseManifest(m);
  if (!check.ok) throw new Error('Refusing to save an invalid manifest:\n' + check.errors.join('\n'));
  if (!backedUp) {
    fs.copyFileSync(manifestPath, manifestPath + '.bak');
    backedUp = true;
  }
  const tmp = manifestPath + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(check.value, null, 2));
  fs.renameSync(tmp, manifestPath);
}

const posterIdSchema = { type: 'string', description: 'Poster id, from list_posters' };

const TOOLS = [
  {
    name: 'get_guide',
    description: 'How posters, layers, room items, motion and effect recipes work: units, ranges and the effect library. Read this first.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'list_posters',
    description: 'List the published posters with their layers, room items and effects.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'get_poster',
    description: 'Full editable state of one poster (placement, motion, effect recipe, room). Media files are referenced by id only.',
    inputSchema: { type: 'object', properties: { poster_id: posterIdSchema }, required: ['poster_id'], additionalProperties: false },
  },
  {
    name: 'validate_recipe',
    description: 'Check an effect recipe without saving it. Returns problems, if any.',
    inputSchema: { type: 'object', properties: { recipe: { type: 'object' } }, required: ['recipe'], additionalProperties: false },
  },
  {
    name: 'edit_poster',
    description:
      'Change a poster: replace its effect recipe, and/or move existing layers and room items (by id). Only listed fields change. ' +
      'Invalid parts are rejected with reasons; valid parts are saved to manifest.json (a .bak copy is kept).',
    inputSchema: {
      type: 'object',
      properties: {
        poster_id: posterIdSchema,
        recipe: { type: 'object', description: 'Full replacement recipe (see get_guide)' },
        layers: { type: 'array', items: { type: 'object' }, description: '[{id, x?, y?, z?, width?, rotation?, opacity?, motion?}]' },
        room: { type: 'array', items: { type: 'object' }, description: '[{id, azimuth?, elevation?, distance?, width?, opacity?, sound?, motion?}]' },
      },
      required: ['poster_id'],
      additionalProperties: false,
    },
  },
];

function callTool(name: string, args: Record<string, unknown>): string {
  switch (name) {
    case 'get_guide':
      return [
        LIBRARY_SPEC,
        '',
        'WORKFLOW: list_posters -> get_poster -> edit_poster. The video clock drives all timing; match effects to beats and moments.',
        'The scanner and editor read manifest.json, so changes show after a page reload.',
      ].join('\n');
    case 'list_posters': {
      const m = readManifest();
      return JSON.stringify(
        m.posters.map((p) => ({
          id: p.id,
          title: p.title,
          layers: p.layers.map((l) => l.id),
          room: p.room.items.map((i) => i.id),
          effects: p.recipe?.effects.map((e) => `${e.id} (${e.type})`) ?? [],
          depth3d: p.depth?.amount ?? 0,
        })),
        null,
        2,
      );
    }
    case 'get_poster': {
      const p = readManifest().posters.find((x) => x.id === args.poster_id);
      if (!p) throw new Error(`No poster "${String(args.poster_id)}". Use list_posters.`);
      return JSON.stringify(posterForAi(p), null, 2);
    }
    case 'validate_recipe': {
      const r = parseRecipe(args.recipe);
      return r.ok ? `Valid: ${r.value.effects.length} effect(s).` : 'Problems:\n' + r.errors.join('\n');
    }
    case 'edit_poster': {
      const m = readManifest();
      const i = m.posters.findIndex((x) => x.id === args.poster_id);
      if (i < 0) throw new Error(`No poster "${String(args.poster_id)}". Use list_posters.`);
      const result = applyChanges(m.posters[i]!, {
        recipe: args.recipe,
        layers: args.layers as unknown[] | undefined,
        room: args.room as unknown[] | undefined,
      });
      if (result.applied.length) {
        m.posters[i] = result.poster;
        writeManifest(m);
      }
      return [
        result.applied.length ? `Saved: ${result.applied.join(', ')}` : 'Nothing saved.',
        result.rejected.length ? `Rejected:\n- ${result.rejected.join('\n- ')}` : '',
      ]
        .filter(Boolean)
        .join('\n');
    }
    default:
      throw new Error(`Unknown tool "${name}"`);
  }
}

// ---- JSON-RPC over stdio -------------------------------------------------------

type Msg = { jsonrpc: '2.0'; id?: number | string | null; method?: string; params?: Record<string, unknown> };

function send(obj: unknown) {
  process.stdout.write(JSON.stringify(obj) + '\n');
}

function handle(msg: Msg) {
  const { id, method, params } = msg;
  const reply = (result: unknown) => id !== undefined && id !== null && send({ jsonrpc: '2.0', id, result });
  const fail = (code: number, message: string) => id !== undefined && id !== null && send({ jsonrpc: '2.0', id, error: { code, message } });
  switch (method) {
    case 'initialize':
      return reply({
        protocolVersion: typeof params?.protocolVersion === 'string' ? params.protocolVersion : '2025-06-18',
        capabilities: { tools: {} },
        serverInfo: { name: 'poster-ar', version: '0.1.0' },
        instructions: 'Edit Poster AR posters. Call get_guide first. All edits are validated; media cannot be changed.',
      });
    case 'notifications/initialized':
    case 'notifications/cancelled':
      return;
    case 'ping':
      return reply({});
    case 'tools/list':
      return reply({ tools: TOOLS });
    case 'tools/call': {
      const name = String(params?.name ?? '');
      const args = (params?.arguments ?? {}) as Record<string, unknown>;
      try {
        return reply({ content: [{ type: 'text', text: callTool(name, args) }] });
      } catch (e) {
        return reply({ content: [{ type: 'text', text: e instanceof Error ? e.message : String(e) }], isError: true });
      }
    }
    default:
      if (method?.startsWith('notifications/')) return;
      return fail(-32601, `Method not found: ${method}`);
  }
}

const rl = readline.createInterface({ input: process.stdin });
rl.on('line', (line) => {
  if (!line.trim()) return;
  let msg: Msg;
  try {
    msg = JSON.parse(line) as Msg;
  } catch {
    send({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } });
    return;
  }
  try {
    handle(msg);
  } catch (e) {
    send({ jsonrpc: '2.0', id: msg.id ?? null, error: { code: -32603, message: e instanceof Error ? e.message : String(e) } });
  }
});
process.stderr.write(`poster-ar MCP server ready (content: ${contentDir})\n`);
