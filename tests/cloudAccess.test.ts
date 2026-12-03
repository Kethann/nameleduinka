import { beforeAll, afterEach, describe, expect, it, vi } from 'vitest';
import { creatorIdentity, accessConfigured } from '../worker/access';

const env = { ACCESS_TEAM_DOMAIN: 'unit-test.cloudflareaccess.com', ACCESS_AUD: 'f'.repeat(64), CREATOR_EMAIL: 'owner@example.com' };
let key: CryptoKey;
let jwk: JsonWebKey;
const b64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
const part = (value: unknown) => b64(new TextEncoder().encode(JSON.stringify(value)));
beforeAll(async () => {
  const pair = await crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify']);
  key = pair.privateKey; jwk = await crypto.subtle.exportKey('jwk', pair.publicKey);
});
afterEach(() => vi.unstubAllGlobals());
async function token(changes: Record<string, unknown> = {}, alg = 'RS256') {
  const now = Math.floor(Date.now() / 1000);
  const value = `${part({ alg, kid: 'test-key' })}.${part({ iss: `https://${env.ACCESS_TEAM_DOMAIN}`, aud: [env.ACCESS_AUD],
    email: env.CREATOR_EMAIL, type: 'app', exp: now + 600, iat: now, ...changes })}`;
  return `${value}.${b64(new Uint8Array(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(value))))}`;
}
function request(jwt?: string) { return new Request('https://arx.example/creator/api/projects', { headers: jwt ? { 'Cf-Access-Jwt-Assertion': jwt } : {} }); }
describe('Cloudflare Access JWT verification', () => {
  it('requires explicit team, audience and owner configuration', () => {
    expect(accessConfigured(env)).toBe(true);
    expect(accessConfigured({ ...env, ACCESS_TEAM_DOMAIN: 'attacker.example' })).toBe(false);
    expect(accessConfigured({ ...env, ACCESS_AUD: '' })).toBe(false);
  });
  it('verifies the actual signature using the trusted team certificate endpoint', async () => {
    const fetcher = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => Response.json({ keys: [{ ...jwk, kid: 'test-key' }] }));
    vi.stubGlobal('fetch', fetcher);
    expect(await creatorIdentity(request(await token()), env)).toBe(env.CREATOR_EMAIL);
    expect(fetcher.mock.calls[0]?.[0]).toBe(`https://${env.ACCESS_TEAM_DOMAIN}/cdn-cgi/access/certs`);
  });
  it('rejects missing, forged, wrong-algorithm, wrong-owner, wrong-issuer, expired and wrong-audience assertions', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ keys: [{ ...jwk, kid: 'test-key' }] })));
    expect(await creatorIdentity(request(), env)).toBeNull();
    expect(await creatorIdentity(request('bad.token.value'), env)).toBeNull();
    const good = await token();
    expect(await creatorIdentity(request(good.slice(0, good.lastIndexOf('.') + 1) + 'AAAA'), env)).toBeNull();
    expect(await creatorIdentity(request(await token({}, 'none')), env)).toBeNull();
    for (const bad of [{ email: 'other@example.com' }, { iss: 'https://evil.cloudflareaccess.com' }, { exp: 1 },
      { aud: ['other-app'] }, { iat: Date.now() / 1000 + 3600 }, { type: 'service' }, { nbf: Date.now() / 1000 + 3600 }]) {
      expect(await creatorIdentity(request(await token(bad)), env)).toBeNull();
    }
  });
});
