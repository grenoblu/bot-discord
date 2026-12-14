// Proxy playlist/segmen HLS LK21 lewat domain kita sendiri.
//
// Kenapa: sebagian perangkat peserta tidak bisa menjangkau host upstream
// (restapi-base.vercel.app) sama sekali dari jaringan mereka (DNS/WAF),
// terlihat sebagai networkError/manifestLoadError di hls.js — padahal
// domain ini sendiri terbukti bisa diakses (state room /.proxy/api jalan).
// Path sengaja sama persis dengan upstream (/api/lk21/hls) supaya URL
// segmen relatif di dalam playlist langsung resolve ke origin ini.
//
// GET ?u=<url-segmen-asli>&s=<signature> -> teruskan apa adanya ke upstream.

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

function cleanToken(v) {
  return typeof v === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(v) ? v : null;
}

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method !== 'GET') return res.status(405).json({ error: 'method not allowed' });

  const params = new URL(req.url, 'http://localhost').searchParams;
  const u = cleanHttpsUrl(params.get('u'));
  if (!u) return res.status(400).json({ error: 'u (https url) required' });
  const s = cleanToken(params.get('s'));

  const target = `${UPSTREAM}/api/lk21/hls?u=${encodeURIComponent(u)}${s ? `&s=${encodeURIComponent(s)}` : ''}`;
  let upstream;
  try {
    upstream = await fetch(target, {
      headers: { 'User-Agent': 'CxCorps-nobar-proxy', Accept: '*/*' },
      signal: AbortSignal.timeout(55000),
    });
  } catch {
    return res.status(502).json({ error: 'upstream unreachable' });
  }

  const contentType = upstream.headers.get('content-type') || 'application/octet-stream';
  const isPlaylist = /\.m3u8(\?|$)/i.test(u) || contentType.includes('mpegurl');
  const body = Buffer.from(await upstream.arrayBuffer());
  res.status(upstream.status);
  res.setHeader('Content-Type', contentType);
  // Playlist harus segar (signature segmen berubah); segmen boleh di-cache
  // CDN karena URL-nya sudah unik per signature.
  res.setHeader('Cache-Control', isPlaylist ? 'no-store' : 'public, max-age=3600');
  return res.send(body);
}
