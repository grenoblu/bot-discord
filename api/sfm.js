// Proxy pencarian SFM: client activity (terutama Android/WebView) sering gagal
// fetch langsung ke restapi-base.vercel.app karena batasan CSP/jaringan di
// frame Discord. Function ini fetch dari server Vercel lalu balikan JSON-nya,
// jadi client cukup memanggil /.proxy/api/sfm (same-origin).
const UPSTREAM = 'https://restapi-base.vercel.app/api/sfm';
const ALLOWED_PARAMS = ['q', 'page', 'limit', 'type', 'sort', 'tags', 'order', 'minimal_rating', 'maximal_rating'];
const CACHE_TTL_MS = 60 * 1000;
const cache = new Map();

function cached(key) {
  const hit = cache.get(key);
  if (!hit) return null;
  if (Date.now() - hit.at > CACHE_TTL_MS) { cache.delete(key); return null; }
  return hit.body;
}

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method !== 'GET') return res.status(405).json({ error: 'method not allowed' });

  const src = new URL(req.url, 'http://localhost').searchParams;
  const target = new URL(UPSTREAM);
  for (const name of ALLOWED_PARAMS) {
    const value = src.get(name);
    if (value) target.searchParams.set(name, value);
  }
  if (!target.searchParams.get('q')) return res.status(400).json({ error: 'q param required' });

  const key = target.toString();
  const hit = cached(key);
  if (hit) {
    res.setHeader('Cache-Control', 'public, max-age=60');
    res.setHeader('X-Cache', 'HIT');
    return res.status(200).json(hit);
  }

  let upstream;
  try {
    upstream = await fetch(target, {
      headers: { 'User-Agent': 'CxCorps/0.1.0', Accept: 'application/json' },
      signal: AbortSignal.timeout(25000),
    });
  } catch (error) {
    console.error('sfm proxy fetch gagal:', error.message);
    return res.status(502).json({ error: 'upstream fetch failed', result: [] });
  }
  const body = await upstream.json().catch(() => null);
  if (!upstream.ok || body === null) {
    return res.status(502).json({ error: `upstream HTTP ${upstream.status}`, result: [] });
  }

  cache.set(key, { at: Date.now(), body });
  if (cache.size > 200) cache.delete(cache.keys().next().value);
  res.setHeader('Cache-Control', 'public, max-age=60');
  res.setHeader('X-Cache', 'MISS');
  return res.status(200).json(body);
}
