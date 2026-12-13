// Proxy video SFM: client di Indonesia sering gagal load langsung dari
// sfmcompile.club karena blokir/cert hijack ISP. Function ini fetch dari
// server Vercel (luar Indonesia) lalu stream ke client, dengan dukungan Range
// supaya <video> bisa seeking. Dibatasi ke host sfmcompile.club supaya bukan
// open proxy.
import { Readable } from 'node:stream';

function allowedHost(hostname) {
  return hostname === 'sfmcompile.club' || hostname.endsWith('.sfmcompile.club');
}

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Range, Content-Type');
  res.setHeader('Access-Control-Expose-Headers', 'Content-Length, Content-Range, Accept-Ranges');
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method !== 'GET' && req.method !== 'HEAD') return res.status(405).json({ error: 'method not allowed' });

  const raw = new URL(req.url, 'http://localhost').searchParams.get('url');
  let target;
  try {
    target = new URL(raw);
  } catch {
    return res.status(400).json({ error: 'url param required' });
  }
  if (target.protocol !== 'https:' || !allowedHost(target.hostname)) {
    return res.status(400).json({ error: 'host not allowed' });
  }

  const headers = { 'User-Agent': 'Mozilla/5.0' };
  if (req.headers.range) headers.Range = req.headers.range;
  if (req.headers['if-range']) headers['If-Range'] = req.headers['if-range'];

  let upstream;
  try {
    upstream = await fetch(target, { headers, redirect: 'follow' });
  } catch (error) {
    console.error('video proxy fetch gagal:', error.message);
    return res.status(502).json({ error: 'upstream fetch failed' });
  }
  if (upstream.status !== 200 && upstream.status !== 206) {
    return res.status(502).json({ error: `upstream HTTP ${upstream.status}` });
  }

  res.status(upstream.status);
  for (const name of ['content-type', 'content-length', 'content-range', 'accept-ranges', 'etag', 'last-modified']) {
    const v = upstream.headers.get(name);
    if (v) res.setHeader(name, v);
  }
  res.setHeader('Accept-Ranges', 'bytes');
  res.setHeader('Cache-Control', 'public, max-age=3600');

  if (req.method === 'HEAD' || !upstream.body) return res.end();
  Readable.fromWeb(upstream.body).pipe(res);
}
