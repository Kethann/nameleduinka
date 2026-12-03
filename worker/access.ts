export interface AccessConfig { ACCESS_TEAM_DOMAIN?: string; ACCESS_AUD?: string; CREATOR_EMAIL?: string }
type SigningKey = JsonWebKey & { kid?: string };
let cached: { domain: string; until: number; keys: SigningKey[] } | undefined;

export function accessConfigured(env: AccessConfig): boolean {
  return /^[a-z0-9-]+\.cloudflareaccess\.com$/.test(env.ACCESS_TEAM_DOMAIN ?? '') &&
    /^[a-f0-9]{64}$/.test(env.ACCESS_AUD ?? '') && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(env.CREATOR_EMAIL ?? '');
}
function bytes(s: string): Uint8Array<ArrayBuffer> {
  return Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
}
function jsonPart(s: string): Record<string, unknown> { return JSON.parse(new TextDecoder().decode(bytes(s))); }

/** Fail closed. Never trust the email header or an unsigned/merely decoded token. */
export async function creatorIdentity(request: Request, env: AccessConfig): Promise<string | null> {
  if (!accessConfigured(env)) return null;
  const jwt = request.headers.get('Cf-Access-Jwt-Assertion');
  if (!jwt || jwt.length > 16384) return null;
  try {
    const parts = jwt.split('.');
    if (parts.length !== 3) return null;
    const [header, payload] = [jsonPart(parts[0]!), jsonPart(parts[1]!)];
    const now = Date.now() / 1000;
    if (header.alg !== 'RS256' || typeof header.kid !== 'string' ||
      payload.iss !== `https://${env.ACCESS_TEAM_DOMAIN}` ||
      !Array.isArray(payload.aud) || !payload.aud.includes(env.ACCESS_AUD) ||
      typeof payload.exp !== 'number' || payload.exp <= now ||
      typeof payload.iat !== 'number' || payload.iat > now + 30 ||
      (payload.nbf !== undefined && (typeof payload.nbf !== 'number' || payload.nbf > now + 30)) ||
      payload.email !== env.CREATOR_EMAIL || payload.type !== 'app') return null;
    const domain = env.ACCESS_TEAM_DOMAIN!;
    if (!cached || cached.domain !== domain || cached.until < Date.now() || !cached.keys.some((k) => k.kid === header.kid)) {
      const res = await fetch(`https://${domain}/cdn-cgi/access/certs`, { signal: AbortSignal.timeout(8000) });
      if (!res.ok) return null;
      const data = await res.json() as { keys?: SigningKey[] };
      if (!Array.isArray(data.keys)) return null;
      cached = { domain, until: Date.now() + 300000, keys: data.keys };
    }
    const jwk = cached.keys.find((k) => k.kid === header.kid && k.kty === 'RSA');
    if (!jwk) return null;
    const key = await crypto.subtle.importKey('jwk', jwk, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
    const valid = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, bytes(parts[2]!), new TextEncoder().encode(`${parts[0]}.${parts[1]}`));
    return valid ? env.CREATOR_EMAIL! : null;
  } catch { return null; }
}
