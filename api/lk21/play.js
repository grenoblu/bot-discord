// Proxy fallback /play LK21 lewat domain kita sendiri (lihat hls.js).
//
// GET ?url=<url-halaman>&server=<nama> -> teruskan ke upstream /play.
// Playlist yang dikembalikan berisi URL segmen relatif /api/lk21/hls?...
// yang resolve ke origin ini, jadi segmen ikut ter-proxy otomatis.

const UPSTREAM = 'https://restapi-base.vercel.app';

function cleanHttpsUrl(v) {
  if (typeof v !== 'string' || v.length === 0 || v.length > 2048) return null;
  try {
    const u = new URL(v);
    return u.protocol === 'https:' ? v : null;
  } catch {
    return null;
  }
}

function cleanServer(v) {
  return typeof v === 'string' && /^[A-Za-z0-9_-]{1,32}$/.test(v) ? v : null;
}

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method !== 'GET') return res.status(405).json({ error: 'method not allowed' });

  const params = new URL(req.url, 'http://localhost').searchParams;
  const url = cleanHttpsUrl(params.get('url'));
  if (!url) return res.status(400).json({ error: 'url (https url) required' });
  const server = cleanServer(params.get('server'));

  const target = `${UPSTREAM}/api/lk21/play?url=${encodeURIComponent(url)}${server ? `&server=${encodeURIComponent(server)}` : ''}`;
  let upstream;
  try {
    upstream = await fetch(target, {
      headers: { 'User-Agent': 'CxCorps-nobar-proxy', Accept: '*/*' },
      signal: AbortSignal.timeout(55000),
    });
  } catch {
    return res.status(502).json({ error: 'upstream unreachable' });
  }

  const contentType = upstream.headers.get('content-type') || 'application/vnd.apple.mpegurl';
  const body = Buffer.from(await upstream.arrayBuffer());
  res.status(upstream.status);
  res.setHeader('Content-Type', contentType);
  res.setHeader('Cache-Control', 'no-store');
  return res.send(body);
}
