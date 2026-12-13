// State sinkronisasi nobar per room (room = channelId dari SDK / bot).
// GET  ?room=xxx  -> { state: {videoUrl, playing, position, expectedPosition, updatedAt} | null }
// POST {room, videoUrl, playing, position} -> simpan state terakhir (last-writer-wins)
//
// CATATAN: state disimpan di memory module-scope. Di Vercel serverless ini
// bertahan selama instance function hangat; cold start bisa mengosongkan
// state (peserta cukup set ulang video). Cukup untuk nobar personal.

const rooms = new Map();
const TTL_MS = 6 * 60 * 60 * 1000;

function prune() {
  const now = Date.now();
  for (const [room, s] of rooms) {
    if (now - s.updatedAt > TTL_MS) rooms.delete(room);
  }
}

function cleanRoom(v) {
  return typeof v === 'string' && v.length > 0 && v.length <= 128 ? v : null;
}

function cleanUrl(v) {
  if (typeof v !== 'string' || v.length === 0 || v.length > 2048) return null;
  try {
    const u = new URL(v);
    return u.protocol === 'http:' || u.protocol === 'https:' ? v : null;
  } catch {
    return null;
  }
}

function jsonBody(req) {
  if (!req.body) return {};
  if (typeof req.body === 'string') {
    try { return JSON.parse(req.body); } catch { return {}; }
  }
  return req.body;
}

export default function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') return res.status(204).end();

  prune();

  if (req.method === 'GET') {
    const room = cleanRoom(new URL(req.url, 'http://localhost').searchParams.get('room'));
    if (!room) return res.status(400).json({ error: 'room required' });
    const s = rooms.get(room);
    if (!s) return res.status(200).json({ state: null });
    const expectedPosition = s.playing ? s.position + (Date.now() - s.updatedAt) / 1000 : s.position;
    return res.status(200).json({ state: { ...s, expectedPosition } });
  }

  if (req.method === 'POST') {
    const body = jsonBody(req);
    const room = cleanRoom(body.room);
    const stopped = body.stopped === true;
    let videoUrl = cleanUrl(body.videoUrl);
    if (videoUrl === null) {
      // videoUrl '' eksplisit = kosongkan sesi (dipakai /nobar tanpa hasil/query)
      if (body.videoUrl === '') videoUrl = '';
      else if (stopped) videoUrl = rooms.get(room)?.videoUrl ?? '';
    }
    if (!room || videoUrl === null) return res.status(400).json({ error: 'room & videoUrl valid required' });
    const position = Number.isFinite(Number(body.position)) ? Math.max(0, Number(body.position)) : 0;
    rooms.set(room, {
      videoUrl,
      playing: stopped ? false : Boolean(body.playing),
      position,
      stopped,
      updatedAt: Date.now(),
    });
    return res.status(200).json({ ok: true });
  }

  return res.status(405).json({ error: 'method not allowed' });
}
