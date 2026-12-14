// State sinkronisasi nobar per room (room = channelId dari SDK / bot).
// GET  ?room=xxx  -> { state: {videoUrl, fallbackUrl, writerId, playing, position, expectedPosition, updatedAt} | null }
// POST {room, videoUrl, fallbackUrl?, writerId?, playing, position} -> simpan state terakhir (last-writer-wins)
// fallbackUrl (opsional): URL playlist /play LK21 yang dipakai player
// Activity sebagai cadangan bila playlist utama (proxy_hls) gagal.
// Client lama yang tidak mengirimnya tidak mengosongkan nilai lama.
// writerId (opsional): id client pemposting — dipakai frontend untuk
// pemilihan leader (hanya leader yang memposting posisi berkala).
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

// Judul tontonan sesi (opsional, dari bot saat sesi LK21 dibuat/dihentikan).
// Hanya label tampilan — playback tetap memakai videoUrl seperti biasa.
function cleanWriterId(v) {
  if (typeof v !== 'string') return null;
  const t = v.trim();
  return /^[A-Za-z0-9_-]{1,64}$/.test(t) ? t : null;
}

function cleanTitle(v) {
  if (typeof v !== 'string') return null;
  const t = v.trim();
  return t ? t.slice(0, 120) : null;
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
    // Ekstrapolasi posisi dibatasi 20 detik: bila writer hilang, posisi
    // harapan tidak lari maju tanpa batas ("maju sendiri").
    const elapsedSec = s.playing ? Math.min((Date.now() - s.updatedAt) / 1000, 20) : 0;
    const expectedPosition = s.position + elapsedSec;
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
    // Title tidak dikirim semua client: pertahankan judul sesi terakhir.
    const title = body.title === undefined ? (rooms.get(room)?.title ?? null) : cleanTitle(body.title);
    // fallbackUrl mengikuti aturan yang sama: undefined = pertahankan,
    // '' = kosongkan eksplisit, selain itu wajib http(s) valid.
    let fallbackUrl;
    if (body.fallbackUrl === undefined) {
      fallbackUrl = rooms.get(room)?.fallbackUrl ?? '';
    } else if (body.fallbackUrl === '') {
      fallbackUrl = '';
    } else {
      fallbackUrl = cleanUrl(body.fallbackUrl);
      if (fallbackUrl === null) return res.status(400).json({ error: 'fallbackUrl invalid' });
    }
    // writerId mengikuti pola title: tidak dikirim/invalid = pertahankan.
    const writerId = body.writerId === undefined
      ? (rooms.get(room)?.writerId ?? null)
      : (cleanWriterId(body.writerId) ?? (rooms.get(room)?.writerId ?? null));
    rooms.set(room, {
      videoUrl,
      fallbackUrl,
      writerId,
      playing: stopped ? false : Boolean(body.playing),
      position,
      stopped,
      title,
      updatedAt: Date.now(),
    });
    return res.status(200).json({ ok: true });
  }

  return res.status(405).json({ error: 'method not allowed' });
}
